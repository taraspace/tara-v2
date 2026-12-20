/* The CUDA backend, written in plain C: no nvcc and no CUDA headers. It loads the NVIDIA driver
 * (nvcuda.dll / libcuda.so) and NVRTC at run time, compiles the kernels below from source on the
 * first use, and reports itself unavailable when either is missing, so the same binary runs on
 * machines with no NVIDIA GPU. Kernels are plain tiled loops; cuBLAS and tensor cores are the
 * next speed-up (docs: tarac/README.md). */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "tarac.h"

#ifdef _WIN32
#include <windows.h>
typedef HMODULE lib_t;
static lib_t lib_open(const char *name) { return LoadLibraryA(name); }
static void *lib_sym(lib_t l, const char *name) { return (void *)GetProcAddress(l, name); }
#else
#include <dlfcn.h>
typedef void *lib_t;
static lib_t lib_open(const char *name) { return dlopen(name, RTLD_NOW | RTLD_LOCAL); }
static void *lib_sym(lib_t l, const char *name) { return dlsym(l, name); }
#endif

typedef int CUresult;
typedef void *CUcontext, *CUmodule, *CUfunction;
typedef unsigned long long CUdeviceptr;
typedef void *nvrtcProgram;

static CUresult (*cuInit)(unsigned);
static CUresult (*cuDeviceGet)(int *, int);
static CUresult (*cuDeviceGetAttribute)(int *, int, int);
static CUresult (*cuDevicePrimaryCtxRetain)(CUcontext *, int);
static CUresult (*cuCtxSetCurrent)(CUcontext);
static CUresult (*cuCtxSynchronize)(void);
static CUresult (*cuMemAlloc)(CUdeviceptr *, size_t);
static CUresult (*cuMemFree)(CUdeviceptr);
static CUresult (*cuMemsetD8)(CUdeviceptr, unsigned char, size_t);
static CUresult (*cuMemcpyHtoD)(CUdeviceptr, const void *, size_t);
static CUresult (*cuMemcpyDtoH)(void *, CUdeviceptr, size_t);
static CUresult (*cuModuleLoadData)(CUmodule *, const void *);
static CUresult (*cuModuleGetFunction)(CUfunction *, CUmodule, const char *);
static CUresult (*cuLaunchKernel)(CUfunction, unsigned, unsigned, unsigned, unsigned, unsigned, unsigned, unsigned, void *, void **, void **);

static int (*nvrtcCreateProgram)(nvrtcProgram *, const char *, const char *, int, const char *const *, const char *const *);
static int (*nvrtcCompileProgram)(nvrtcProgram, int, const char *const *);
static int (*nvrtcGetPTXSize)(nvrtcProgram, size_t *);
static int (*nvrtcGetPTX)(nvrtcProgram, char *);
static int (*nvrtcGetProgramLogSize)(nvrtcProgram, size_t *);
static int (*nvrtcGetProgramLog)(nvrtcProgram, char *);
static int (*nvrtcDestroyProgram)(nvrtcProgram *);

static const char *SRC =
"#define T 32\n"
"extern \"C\" {\n"
/* C[M][N] = A(m,k) * B(k,n); A and B are read through strides so one kernel does all three products. */
"__global__ void gemm(int M,int N,int K,const float*A,long long sam,long long sak,const float*B,long long sbk,long long sbn,\n"
"  float*C,const float*bias,int act){\n"
"  __shared__ float As[T][T]; __shared__ float Bs[T][T];\n"
"  int tx=threadIdx.x, ty=threadIdx.y;\n"
"  int row=blockIdx.y*T+ty, col=blockIdx.x*T+tx; float acc=0.f;\n"
"  for(int k0=0;k0<K;k0+=T){\n"
"    int ka=k0+tx, kb=k0+ty;\n"
"    As[ty][tx]=(row<M&&ka<K)?A[row*sam+ka*sak]:0.f;\n"
"    Bs[ty][tx]=(kb<K&&col<N)?B[kb*sbk+col*sbn]:0.f;\n"
"    __syncthreads();\n"
"    #pragma unroll\n"
"    for(int k=0;k<T;k++) acc+=As[ty][k]*Bs[k][tx];\n"
"    __syncthreads();\n"
"  }\n"
"  if(row<M&&col<N){\n"
"    if(bias) acc+=bias[col];\n"
"    if(act==1&&acc<0.f) acc=0.f;\n"
"    if(act==2) acc=tanhf(acc);\n"
"    C[(long long)row*N+col]=acc;\n"
"  }\n"
"}\n"
"__global__ void colsum(const float*d,float*gb,int B,int out){\n"
"  int o=blockIdx.x*blockDim.x+threadIdx.x; if(o>=out) return;\n"
"  float s=0.f; for(int i=0;i<B;i++) s+=d[(long long)i*out+o]; gb[o]=s;\n"
"}\n"
"__global__ void softmax_ce(const float*lg,const int*y,float*g,float*loss,int B,int C){\n"
"  int i=blockIdx.x*blockDim.x+threadIdx.x; if(i>=B) return;\n"
"  const float*l=lg+(long long)i*C; float*gi=g+(long long)i*C; float mx=l[0]; for(int c=1;c<C;c++) mx=fmaxf(mx,l[c]);\n"
"  float s=0.f; for(int c=0;c<C;c++){ gi[c]=expf(l[c]-mx); s+=gi[c]; }\n"
"  float inv=1.f/s; for(int c=0;c<C;c++) gi[c]*=inv;\n"
"  float p=gi[y[i]]; atomicAdd(loss,-logf(fmaxf(p,1e-12f)));\n"
"  gi[y[i]]-=1.f; float ib=1.f/(float)B; for(int c=0;c<C;c++) gi[c]*=ib;\n"
"}\n"
"__global__ void mse(const float*o,const float*t,float*g,float*loss,long long n){\n"
"  long long i=(long long)blockIdx.x*blockDim.x+threadIdx.x; if(i>=n) return;\n"
"  float e=o[i]-t[i]; g[i]=2.f*e/(float)n; atomicAdd(loss,e*e);\n"
"}\n"
"__global__ void act_grad(float*d,const float*a,long long n,int act){\n"
"  long long i=(long long)blockIdx.x*blockDim.x+threadIdx.x; if(i>=n) return;\n"
"  if(act==1){ if(a[i]<=0.f) d[i]=0.f; } else if(act==2) d[i]*=1.f-a[i]*a[i];\n"
"}\n"
"__global__ void adam(float*p,const float*g,float*m,float*v,long long n,float lr,float c1,float c2){\n"
"  long long i=(long long)blockIdx.x*blockDim.x+threadIdx.x; if(i>=n) return;\n"
"  float gi=g[i]; float mi=0.9f*m[i]+0.1f*gi; float vi=0.999f*v[i]+0.001f*gi*gi;\n"
"  m[i]=mi; v[i]=vi; p[i]-=lr*(mi/c1)/(sqrtf(vi/c2)+1e-8f);\n"
"}\n"
"}\n";

static int state;           /* 0 untried, 1 ready, -1 unavailable */
static CUfunction k_gemm, k_colsum, k_softmax, k_mse, k_actgrad, k_adam;
static CUdeviceptr d_loss;

#define LOAD(lib, fn) do { *(void **)&fn = lib_sym(lib, #fn); if (!fn) return -1; } while (0)

static lib_t open_nvrtc(void) {
    lib_t l = NULL;
#ifdef _WIN32
    const char *root = getenv("CUDA_PATH");
    if (root) {
        static const char *sub[] = {"\\bin\\x64\\", "\\bin\\"};
        for (int s = 0; s < 2 && !l; s++) {
            char pat[512];
            snprintf(pat, sizeof pat, "%s%snvrtc64_*.dll", root, sub[s]);
            WIN32_FIND_DATAA fd;
            HANDLE h = FindFirstFileA(pat, &fd);
            while (h != INVALID_HANDLE_VALUE) {
                if (!strstr(fd.cFileName, "builtins")) {
                    char path[512];
                    snprintf(path, sizeof path, "%s%s%s", root, sub[s], fd.cFileName);
                    l = lib_open(path);
                    if (l) break;
                }
                if (!FindNextFileA(h, &fd)) break;
            }
            if (h != INVALID_HANDLE_VALUE) FindClose(h);
        }
    }
    static const char *names[] = {"nvrtc64_130_0.dll", "nvrtc64_120_0.dll", "nvrtc64_112_0.dll", NULL};
#else
    static const char *names[] = {"libnvrtc.so", "libnvrtc.so.13", "libnvrtc.so.12", "libnvrtc.so.11.2", NULL};
#endif
    for (int i = 0; !l && names[i]; i++) l = lib_open(names[i]);
    return l;
}

static int init(void) {
    if (state) return state > 0 ? 0 : -1;
    state = -1;
#ifdef _WIN32
    lib_t cu = lib_open("nvcuda.dll");
#else
    lib_t cu = lib_open("libcuda.so.1");
#endif
    lib_t rt = cu ? open_nvrtc() : NULL;
    if (!cu || !rt) return -1;
    LOAD(cu, cuInit); LOAD(cu, cuDeviceGet); LOAD(cu, cuDeviceGetAttribute);
    LOAD(cu, cuDevicePrimaryCtxRetain); LOAD(cu, cuCtxSetCurrent); LOAD(cu, cuCtxSynchronize);
    LOAD(cu, cuModuleLoadData); LOAD(cu, cuModuleGetFunction); LOAD(cu, cuLaunchKernel);
    *(void **)&cuMemAlloc = lib_sym(cu, "cuMemAlloc_v2");
    *(void **)&cuMemFree = lib_sym(cu, "cuMemFree_v2");
    *(void **)&cuMemsetD8 = lib_sym(cu, "cuMemsetD8_v2");
    *(void **)&cuMemcpyHtoD = lib_sym(cu, "cuMemcpyHtoD_v2");
    *(void **)&cuMemcpyDtoH = lib_sym(cu, "cuMemcpyDtoH_v2");
    if (!cuMemAlloc || !cuMemFree || !cuMemsetD8 || !cuMemcpyHtoD || !cuMemcpyDtoH) return -1;
    LOAD(rt, nvrtcCreateProgram); LOAD(rt, nvrtcCompileProgram); LOAD(rt, nvrtcGetPTXSize); LOAD(rt, nvrtcGetPTX);
    LOAD(rt, nvrtcGetProgramLogSize); LOAD(rt, nvrtcGetProgramLog); LOAD(rt, nvrtcDestroyProgram);

    int dev, major = 0, minor = 0;
    CUcontext ctx;
    if (cuInit(0) || cuDeviceGet(&dev, 0)) return -1;
    cuDeviceGetAttribute(&major, 75, dev);      /* COMPUTE_CAPABILITY_MAJOR */
    cuDeviceGetAttribute(&minor, 76, dev);      /* COMPUTE_CAPABILITY_MINOR */
    if (cuDevicePrimaryCtxRetain(&ctx, dev) || cuCtxSetCurrent(ctx)) return -1;

    char arch[48];
    snprintf(arch, sizeof arch, "--gpu-architecture=compute_%d%d", major, minor);
    const char *opts[] = {arch, "--use_fast_math"};
    nvrtcProgram prog;
    if (nvrtcCreateProgram(&prog, SRC, "tarac.cu", 0, NULL, NULL)) return -1;
    int rc = nvrtcCompileProgram(prog, 2, opts);
    if (rc) {
        size_t ln = 0;
        nvrtcGetProgramLogSize(prog, &ln);
        char *log = malloc(ln + 1);
        if (log) { nvrtcGetProgramLog(prog, log); fprintf(stderr, "tarac cuda: kernel build failed:\n%s\n", log); free(log); }
        nvrtcDestroyProgram(&prog);
        return -1;
    }
    size_t sz = 0;
    nvrtcGetPTXSize(prog, &sz);
    char *ptx = malloc(sz);
    if (!ptx) { nvrtcDestroyProgram(&prog); return -1; }
    nvrtcGetPTX(prog, ptx);
    nvrtcDestroyProgram(&prog);
    CUmodule mod;
    rc = cuModuleLoadData(&mod, ptx);
    free(ptx);
    if (rc) return -1;
    if (cuModuleGetFunction(&k_gemm, mod, "gemm") || cuModuleGetFunction(&k_colsum, mod, "colsum") ||
        cuModuleGetFunction(&k_softmax, mod, "softmax_ce") || cuModuleGetFunction(&k_mse, mod, "mse") ||
        cuModuleGetFunction(&k_actgrad, mod, "act_grad") || cuModuleGetFunction(&k_adam, mod, "adam")) return -1;
    if (cuMemAlloc(&d_loss, sizeof(float))) return -1;
    state = 1;
    return 0;
}

static void *alloc(size_t n) {
    CUdeviceptr p;
    if (cuMemAlloc(&p, n ? n : 1)) return NULL;
    cuMemsetD8(p, 0, n ? n : 1);
    return (void *)(uintptr_t)p;
}
static void release(void *p) { cuMemFree((CUdeviceptr)(uintptr_t)p); }
static void upload(void *dst, const void *src, size_t n) { cuMemcpyHtoD((CUdeviceptr)(uintptr_t)dst, src, n); }
static void download(void *dst, const void *src, size_t n) { cuMemcpyDtoH(dst, (CUdeviceptr)(uintptr_t)src, n); }

static unsigned cdiv(int a, int b) { return (unsigned)((a + b - 1) / b); }

static void gemm(int M, int N, int K, const float *A, long long sam, long long sak, const float *B, long long sbk, long long sbn,
                 float *C, const float *bias, int act) {
    void *args[] = {&M, &N, &K, &A, &sam, &sak, &B, &sbk, &sbn, &C, &bias, &act};
    cuLaunchKernel(k_gemm, cdiv(N, 32), cdiv(M, 32), 1, 32, 32, 1, 0, NULL, args, NULL);
}

static void linear_fwd(const float *x, const float *W, const float *b, float *y, int B, int in, int out, int act) {
    gemm(B, out, in, x, in, 1, W, 1, in, y, b, act);
}
static void linear_bwd_w(const float *x, const float *d, float *gW, float *gb, int B, int in, int out) {
    gemm(out, in, B, d, 1, out, x, in, 1, gW, NULL, 0);
    void *args[] = {&d, &gb, &B, &out};
    cuLaunchKernel(k_colsum, cdiv(out, 128), 1, 1, 128, 1, 1, 0, NULL, args, NULL);
}
static void linear_bwd_x(const float *d, const float *W, float *dx, int B, int in, int out) {
    gemm(B, in, out, d, out, 1, W, in, 1, dx, NULL, 0);
}
static void act_grad(float *d, const float *a, size_t n, int act) {
    if (act == TC_ACT_NONE) return;
    long long N = (long long)n;
    void *args[] = {&d, &a, &N, &act};
    cuLaunchKernel(k_actgrad, (unsigned)((n + 255) / 256), 1, 1, 256, 1, 1, 0, NULL, args, NULL);
}
static float loss_value(void) {
    float loss = 0.0f;
    cuMemcpyDtoH(&loss, d_loss, sizeof loss);   /* also waits for the work queued so far */
    return loss;
}
static float softmax_ce(const float *logits, const int *y, float *grad, int B, int C) {
    float zero = 0.0f;
    cuMemcpyHtoD(d_loss, &zero, sizeof zero);
    CUdeviceptr dl = d_loss;
    void *args[] = {&logits, &y, &grad, &dl, &B, &C};
    cuLaunchKernel(k_softmax, cdiv(B, 128), 1, 1, 128, 1, 1, 0, NULL, args, NULL);
    return loss_value() / (float)B;
}
static float mse(const float *out, const float *t, float *grad, int B, int C) {
    float zero = 0.0f;
    long long n = (long long)B * C;
    cuMemcpyHtoD(d_loss, &zero, sizeof zero);
    CUdeviceptr dl = d_loss;
    void *args[] = {&out, &t, &grad, &dl, &n};
    cuLaunchKernel(k_mse, (unsigned)((n + 255) / 256), 1, 1, 256, 1, 1, 0, NULL, args, NULL);
    return loss_value() / (float)n;
}
static void adam(float *p, const float *g, float *m, float *v, size_t n, float lr, float c1, float c2) {
    long long N = (long long)n;
    void *args[] = {&p, &g, &m, &v, &N, &lr, &c1, &c2};
    cuLaunchKernel(k_adam, cdiv((int)((n + 255) / 256), 1), 1, 1, 256, 1, 1, 0, NULL, args, NULL);
}

const tc_backend tc_backend_cuda = {
    "cuda", 0, init, alloc, release, upload, download,
    linear_fwd, linear_bwd_w, linear_bwd_x, act_grad, softmax_ce, mse, adam,
};
