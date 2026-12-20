/* The CPU backend: vectorised loops, OpenMP over the outer one. Every inner loop runs over
 * contiguous memory (dot or axpy), and OpenMP only starts when there is enough work. */
#include <math.h>
#include <stdlib.h>
#include <string.h>
#include "tarac.h"

#define PAR(work) if ((work) > 32768)

static float dot(const float *a, const float *b, int n) {
    float s = 0.0f;
#pragma omp simd reduction(+ : s)
    for (int i = 0; i < n; i++) s += a[i] * b[i];
    return s;
}

static int init(void) { return 0; }
static void *alloc(size_t n) { return calloc(1, n ? n : 1); }
static void release(void *p) { free(p); }
static void copy(void *dst, const void *src, size_t n) { memcpy(dst, src, n); }

static void linear_fwd(const float *x, const float *W, const float *b, float *y, int B, int in, int out, int act) {
#pragma omp parallel for schedule(static) PAR((long)B * in * out)
    for (int i = 0; i < B; i++) {
        const float *xi = x + (size_t)i * in;
        float *yi = y + (size_t)i * out;
        for (int o = 0; o < out; o++) {
            float s = b[o] + dot(xi, W + (size_t)o * in, in);
            yi[o] = act == TC_ACT_RELU ? (s < 0.0f ? 0.0f : s) : act == TC_ACT_TANH ? tanhf(s) : s;
        }
    }
}

static void linear_bwd_w(const float *x, const float *d, float *gW, float *gb, int B, int in, int out) {
    /* each thread owns whole rows of gW */
#pragma omp parallel for schedule(static) PAR((long)B * in * out)
    for (int o = 0; o < out; o++) {
        float *gw = gW + (size_t)o * in;
        memset(gw, 0, (size_t)in * sizeof(float));
        float s = 0.0f;
        for (int i = 0; i < B; i++) {
            float g = d[(size_t)i * out + o];
            s += g;
            const float *xi = x + (size_t)i * in;
#pragma omp simd
            for (int k = 0; k < in; k++) gw[k] += g * xi[k];
        }
        gb[o] = s;
    }
}

static void linear_bwd_x(const float *d, const float *W, float *dx, int B, int in, int out) {
#pragma omp parallel for schedule(static) PAR((long)B * in * out)
    for (int i = 0; i < B; i++) {
        float *di = dx + (size_t)i * in;
        memset(di, 0, (size_t)in * sizeof(float));
        for (int o = 0; o < out; o++) {
            float g = d[(size_t)i * out + o];
            const float *w = W + (size_t)o * in;
#pragma omp simd
            for (int k = 0; k < in; k++) di[k] += g * w[k];
        }
    }
}

static void act_grad(float *d, const float *a, size_t n, int act) {
    long N = (long)n;
    if (act == TC_ACT_RELU) {
#pragma omp parallel for simd schedule(static) PAR(N)
        for (long i = 0; i < N; i++) if (a[i] <= 0.0f) d[i] = 0.0f;
    } else if (act == TC_ACT_TANH) {
#pragma omp parallel for simd schedule(static) PAR(N)
        for (long i = 0; i < N; i++) d[i] *= 1.0f - a[i] * a[i];
    }
}

static float softmax_ce(const float *logits, const int *y, float *grad, int B, int C) {
    float loss = 0.0f, inv = 1.0f / (float)B;
#pragma omp parallel for schedule(static) reduction(+ : loss) PAR((long)B * C)
    for (int i = 0; i < B; i++) {
        const float *li = logits + (size_t)i * C;
        float *gi = grad + (size_t)i * C;
        float mx = li[0];
        for (int c = 1; c < C; c++) if (li[c] > mx) mx = li[c];
        float sum = 0.0f;
        for (int c = 0; c < C; c++) { gi[c] = expf(li[c] - mx); sum += gi[c]; }
        float isum = 1.0f / sum;
        for (int c = 0; c < C; c++) gi[c] *= isum;
        float p = gi[y[i]];
        loss -= logf(p > 1e-12f ? p : 1e-12f);
        gi[y[i]] -= 1.0f;
        for (int c = 0; c < C; c++) gi[c] *= inv;
    }
    return loss * inv;
}

static float mse(const float *out, const float *t, float *grad, int B, int C) {
    long n = (long)B * C;
    float sum = 0.0f, k = 2.0f / (float)n;
#pragma omp parallel for simd schedule(static) reduction(+ : sum) PAR(n)
    for (long i = 0; i < n; i++) { float e = out[i] - t[i]; sum += e * e; grad[i] = k * e; }
    return sum / (float)n;
}

static void adam(float *p, const float *g, float *m, float *v, size_t n, float lr, float c1, float c2) {
    const float b1 = 0.9f, b2 = 0.999f, eps = 1e-8f;
    long N = (long)n;
#pragma omp parallel for simd schedule(static) PAR(N)
    for (long i = 0; i < N; i++) {
        m[i] = b1 * m[i] + (1.0f - b1) * g[i];
        v[i] = b2 * v[i] + (1.0f - b2) * g[i] * g[i];
        p[i] -= lr * (m[i] / c1) / (sqrtf(v[i] / c2) + eps);
    }
}

const tc_backend tc_backend_cpu = {
    "cpu", 1, init, alloc, release, copy, copy,
    linear_fwd, linear_bwd_w, linear_bwd_x, act_grad, softmax_ce, mse, adam,
};
