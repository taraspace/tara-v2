/* The trainer: shapes, init, the order of the steps. All arithmetic is in the backend. */
#include <math.h>
#include <stdlib.h>
#include <string.h>
#include "tarac.h"

static float *dalloc(const tc_backend *be, size_t floats) { return be->alloc(floats * sizeof(float)); }

tc_mlp *tc_mlp_new(const tc_backend *be, int n_dims, const int *dims, int max_batch, uint64_t seed) {
    if (!be || n_dims < 2 || n_dims > TC_MAX_DIMS || max_batch < 1) return NULL;
    for (int i = 0; i < n_dims; i++) if (dims[i] < 1) return NULL;
    tc_mlp *m = calloc(1, sizeof *m);
    if (!m) return NULL;
    m->be = be;
    m->hidden_act = TC_ACT_RELU;
    m->out_act = TC_ACT_NONE;
    m->n_dims = n_dims;
    m->max_batch = max_batch;
    memcpy(m->dims, dims, (size_t)n_dims * sizeof(int));

    int layers = n_dims - 1;
    size_t total = 0;
    for (int l = 0; l < layers; l++) total += (size_t)dims[l] * dims[l + 1] + dims[l + 1];
    m->n_params = total;
    m->params = calloc(total, sizeof(float));
    m->d_params = dalloc(be, total);
    m->d_grads = dalloc(be, total);
    m->d_m = dalloc(be, total);
    m->d_v = dalloc(be, total);
    m->d_x = be->unified ? NULL : dalloc(be, (size_t)max_batch * dims[0]);
    m->d_y = be->unified ? NULL : (int *)be->alloc((size_t)max_batch * sizeof(int));
    m->d_t = be->unified ? NULL : dalloc(be, (size_t)max_batch * dims[n_dims - 1]);
    if (!m->params || !m->d_params || !m->d_grads || !m->d_m || !m->d_v ||
        (!be->unified && (!m->d_x || !m->d_y || !m->d_t))) { tc_mlp_free(m); return NULL; }

    tc_rng rng;
    tc_rng_seed(&rng, seed);
    size_t off = 0;
    for (int l = 0; l < layers; l++) {
        size_t nw = (size_t)dims[l] * dims[l + 1];
        m->W[l] = m->params + off;   m->d_W[l] = m->d_params + off;  m->d_gW[l] = m->d_grads + off;  off += nw;
        m->b[l] = m->params + off;   m->d_b[l] = m->d_params + off;  m->d_gb[l] = m->d_grads + off;  off += dims[l + 1];
        float std = sqrtf(2.0f / (float)dims[l]);   /* He init, biases stay 0 */
        for (size_t i = 0; i < nw; i++) m->W[l][i] = std * tc_rng_normal(&rng);
        size_t n = (size_t)max_batch * dims[l + 1];
        m->d_act[l + 1] = dalloc(be, n);
        m->d_delta[l + 1] = dalloc(be, n);
        if (!m->d_act[l + 1] || !m->d_delta[l + 1]) { tc_mlp_free(m); return NULL; }
    }
    be->upload(m->d_params, m->params, total * sizeof(float));
    return m;
}

void tc_mlp_free(tc_mlp *m) {
    if (!m) return;
    const tc_backend *be = m->be;
    for (int l = 1; l < m->n_dims; l++) { if (m->d_act[l]) be->release(m->d_act[l]); if (m->d_delta[l]) be->release(m->d_delta[l]); }
    if (m->d_params) be->release(m->d_params);
    if (m->d_grads) be->release(m->d_grads);
    if (m->d_m) be->release(m->d_m);
    if (m->d_v) be->release(m->d_v);
    if (m->d_x) be->release(m->d_x);
    if (m->d_y) be->release(m->d_y);
    if (m->d_t) be->release(m->d_t);
    free(m->params);
    free(m);
}

void tc_mlp_sync_host(tc_mlp *m) {
    m->be->download(m->params, m->d_params, m->n_params * sizeof(float));
}

/* Forward over `batch` rows; d_act[l] for l >= 1 is filled. `x` is backend memory. */
static void forward(tc_mlp *m, const float *x, int batch) {
    int layers = m->n_dims - 1;
    for (int l = 0; l < layers; l++) {
        const float *in = l == 0 ? x : m->d_act[l];
        m->be->linear_fwd(in, m->d_W[l], m->d_b[l], m->d_act[l + 1], batch, m->dims[l], m->dims[l + 1], l < layers - 1 ? m->hidden_act : m->out_act);
    }
}

/* Puts a host batch where the backend can read it. */
static const float *stage(tc_mlp *m, const float *x, int rows) {
    if (m->be->unified) return x;
    m->be->upload(m->d_x, x, (size_t)rows * m->dims[0] * sizeof(float));
    return m->d_x;
}

/* Backward and Adam, once d_delta[layers] holds the gradient at the output. */
static void backward(tc_mlp *m, const float *dx, int batch, float lr) {
    const tc_backend *be = m->be;
    int layers = m->n_dims - 1;
    for (int l = layers - 1; l >= 0; l--) {
        int din = m->dims[l], dout = m->dims[l + 1];
        const float *in = l == 0 ? dx : m->d_act[l];
        float *d = m->d_delta[l + 1];
        be->act_grad(d, m->d_act[l + 1], (size_t)batch * dout, l == layers - 1 ? m->out_act : m->hidden_act);
        be->linear_bwd_w(in, d, m->d_gW[l], m->d_gb[l], batch, din, dout);
        if (l > 0) be->linear_bwd_x(d, m->d_W[l], m->d_delta[l], batch, din, dout);
    }
    m->step++;
    float c1 = 1.0f - powf(0.9f, (float)m->step), c2 = 1.0f - powf(0.999f, (float)m->step);
    be->adam(m->d_params, m->d_grads, m->d_m, m->d_v, m->n_params, lr, c1, c2);
}

float tc_mlp_step(tc_mlp *m, const float *x, const int *y, int batch, float lr) {
    if (batch < 1 || batch > m->max_batch) return NAN;
    const tc_backend *be = m->be;
    int layers = m->n_dims - 1, classes = m->dims[layers];
    const float *dx = stage(m, x, batch);
    const int *dy = y;
    if (!be->unified) { be->upload(m->d_y, y, (size_t)batch * sizeof(int)); dy = m->d_y; }
    forward(m, dx, batch);
    float loss = be->softmax_ce(m->d_act[layers], dy, m->d_delta[layers], batch, classes);
    backward(m, dx, batch, lr);
    return loss;
}

float tc_mlp_step_mse(tc_mlp *m, const float *x, const float *t, int batch, float lr) {
    if (batch < 1 || batch > m->max_batch) return NAN;
    const tc_backend *be = m->be;
    int layers = m->n_dims - 1, outs = m->dims[layers];
    const float *dx = stage(m, x, batch);
    const float *dt = t;
    if (!be->unified) { be->upload(m->d_t, t, (size_t)batch * outs * sizeof(float)); dt = m->d_t; }
    forward(m, dx, batch);
    float loss = be->mse(m->d_act[layers], dt, m->d_delta[layers], batch, outs);
    backward(m, dx, batch, lr);
    return loss;
}

void tc_mlp_forward(tc_mlp *m, const float *x, int n, float *out) {
    int classes = m->dims[m->n_dims - 1], in = m->dims[0];
    for (int s = 0; s < n; s += m->max_batch) {
        int b = n - s < m->max_batch ? n - s : m->max_batch;
        forward(m, stage(m, x + (size_t)s * in, b), b);
        m->be->download(out + (size_t)s * classes, m->d_act[m->n_dims - 1], (size_t)b * classes * sizeof(float));
    }
}

float tc_mlp_accuracy(tc_mlp *m, const float *x, const int *y, int n) {
    int classes = m->dims[m->n_dims - 1], ok = 0;
    float *lo = malloc((size_t)m->max_batch * classes * sizeof(float));
    if (!lo) return 0.0f;
    for (int s = 0; s < n; s += m->max_batch) {
        int b = n - s < m->max_batch ? n - s : m->max_batch;
        tc_mlp_forward(m, x + (size_t)s * m->dims[0], b, lo);
        for (int i = 0; i < b; i++) {
            int best = 0;
            for (int c = 1; c < classes; c++) if (lo[(size_t)i * classes + c] > lo[(size_t)i * classes + best]) best = c;
            ok += best == y[s + i];
        }
    }
    free(lo);
    return n ? (float)ok / (float)n : 0.0f;
}
