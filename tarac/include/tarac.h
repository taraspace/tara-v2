/* tarac: Tara's C-native training stack. Plain C11, no dependencies (OpenMP optional).
 * Train small networks fast on the CPU, then export to ONNX for any runtime. */
#ifndef TARAC_H
#define TARAC_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define TC_MAX_DIMS 16

/* Activation after a layer. */
enum { TC_ACT_NONE = 0, TC_ACT_RELU = 1, TC_ACT_TANH = 2 };

/* ---- Backends ----------------------------------------------------------------
 * A backend owns where tensors live and runs the few kernels training needs. All
 * matrices are row-major float. `p` pointers are backend memory: plain host memory
 * for "cpu", device memory for "cuda". The trainer never touches them except through
 * these calls, so a new device (wgpu, Vulkan, Metal, an NPU) is one more struct in
 * its own file plus one line in src/backend.c. See tarac/README.md. */
typedef struct tc_backend {
    const char *name;
    int unified;    /* backend memory is host memory: the trainer skips copies */
    int (*init)(void);                      /* 0 if usable on this machine, else non-zero */
    void *(*alloc)(size_t bytes);           /* zero-filled; NULL on failure */
    void (*release)(void *p);
    void (*upload)(void *dst, const void *src, size_t bytes);       /* host to backend */
    void (*download)(void *dst, const void *src, size_t bytes);     /* backend to host */
    /* y[B][out] = act(x[B][in] . W[out][in]^T + b[out]) */
    void (*linear_fwd)(const float *x, const float *W, const float *b, float *y, int B, int in, int out, int act);
    /* gW[out][in] = d[B][out]^T . x[B][in];  gb[out] = column sums of d */
    void (*linear_bwd_w)(const float *x, const float *d, float *gW, float *gb, int B, int in, int out);
    /* dx[B][in] = d[B][out] . W[out][in] */
    void (*linear_bwd_x)(const float *d, const float *W, float *dx, int B, int in, int out);
    /* d[i] *= f'(.) for n values, where a holds the activation's output: ReLU a>0, tanh 1-a*a */
    void (*act_grad)(float *d, const float *a, size_t n, int act);
    /* grad = (softmax(logits) - onehot(y)) / B. Returns the mean loss. */
    float (*softmax_ce)(const float *logits, const int *y, float *grad, int B, int C);
    /* grad = 2 (out - t) / (B C). Returns the mean squared error. */
    float (*mse)(const float *out, const float *t, float *grad, int B, int C);
    /* one Adam step over n values; c1 and c2 are the bias corrections 1-b^t */
    void (*adam)(float *p, const float *g, float *m, float *v, size_t n, float lr, float c1, float c2);
} tc_backend;

const tc_backend *tc_backend_find(const char *name);    /* NULL if unknown or unusable here */
const char *tc_backend_names(void);                     /* "cpu cuda", the ones that work here */

/* A multi-layer perceptron: ReLU between layers, raw logits out, softmax
 * cross-entropy loss, Adam. Weights are row-major [out][in] (the ONNX Gemm
 * `transB=1` layout, so export is a straight copy). */
typedef struct tc_mlp {
    const tc_backend *be;
    int n_dims;                 /* layers + 1 */
    int dims[TC_MAX_DIMS];      /* dims[0] inputs ... dims[n_dims-1] classes */
    int max_batch;
    size_t n_params;
    float *params;              /* host copy, filled by tc_mlp_sync_host; W and b point into it */
    float *W[TC_MAX_DIMS], *b[TC_MAX_DIMS];
    float *d_params, *d_grads, *d_m, *d_v;      /* backend memory */
    float *d_W[TC_MAX_DIMS], *d_b[TC_MAX_DIMS], *d_gW[TC_MAX_DIMS], *d_gb[TC_MAX_DIMS];
    float *d_act[TC_MAX_DIMS];  /* d_act[l+1]: output of layer l, [max_batch][dims[l+1]] */
    float *d_delta[TC_MAX_DIMS];/* d_delta[l+1]: gradient at the output of layer l */
    int hidden_act, out_act;    /* TC_ACT_*; set after tc_mlp_new. Defaults: ReLU hidden, none out */
    float *d_x;                 /* staging for a batch, when the backend is not unified */
    int *d_y;
    float *d_t;                 /* staging for regression targets */
    long step;
} tc_mlp;

/* NULL if the shape is invalid (needs 2..TC_MAX_DIMS dims, all > 0) or memory runs out. */
tc_mlp *tc_mlp_new(const tc_backend *be, int n_dims, const int *dims, int max_batch, uint64_t seed);
void tc_mlp_free(tc_mlp *m);

/* One Adam step on a batch (batch <= max_batch). x is [batch][dims[0]], y holds
 * class ids in [0, classes). Both are host memory. Returns the mean loss. */
float tc_mlp_step(tc_mlp *m, const float *x, const int *y, int batch, float lr);

/* The same for regression: t is [batch][dims[last]] floats and the loss is mean squared error. */
float tc_mlp_step_mse(tc_mlp *m, const float *x, const float *t, int batch, float lr);

/* Logits (or outputs) for n rows into out ([n][classes]). Any n. */
void tc_mlp_forward(tc_mlp *m, const float *x, int n, float *out);

/* Fraction of rows whose largest logit is the label. */
float tc_mlp_accuracy(tc_mlp *m, const float *x, const int *y, int n);

/* Copies the weights from the backend into m->W and m->b. */
void tc_mlp_sync_host(tc_mlp *m);

/* Writes an ONNX model (IR 8, opset 13): input "input" [batch, dims[0]], output
 * "output" [batch, dims[last]], Gemm, Relu and Tanh nodes. Syncs the weights first.
 * 0 on success, -1 on failure. */
int tc_onnx_export(tc_mlp *m, const char *path);

/* Small deterministic generator (xorshift64*), for data and init. */
typedef struct { uint64_t s; } tc_rng;
void tc_rng_seed(tc_rng *r, uint64_t seed);
float tc_rng_uniform(tc_rng *r);    /* [0,1) */
float tc_rng_normal(tc_rng *r);     /* N(0,1) */

double tc_now(void);                /* seconds, monotonic enough for timing */

#ifdef __cplusplus
}
#endif
#endif
