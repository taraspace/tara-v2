/* Robot-control demo: balance an inverted pendulum by imitating an expert controller.
 * The expert is a PD law. The learner is a tiny tanh network (2 -> 32 -> 32 -> 1) trained with
 * mean squared error and DAgger: the learner drives, the expert labels what it should have done,
 * and the labels pile up. The learner is then exported to ONNX. */
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "tarac.h"

#define DT 0.02f
#define GL 15.0f        /* gravity over length: theta'' = GL sin(theta) + GAIN u - DAMP omega */
#define GAIN 30.0f
#define DAMP 0.1f
#define FALL 1.5f       /* radians from upright */

static float expert(float th, float om) {
    float u = -(1.0f * th + 0.3f * om);
    return u > 1.0f ? 1.0f : u < -1.0f ? -1.0f : u;
}

static void sim(float *th, float *om, float u) {
    *om += (GL * sinf(*th) + GAIN * u - DAMP * *om) * DT;
    *th += *om * DT;
}

static void start(tc_rng *r, float *th, float *om) {
    *th = 2.0f * tc_rng_uniform(r) - 1.0f;
    *om = 2.0f * tc_rng_uniform(r) - 1.0f;
}

/* Runs `eps` episodes of `steps` at once. policy == NULL uses the expert. Records visited states with
 * expert labels into X/T (count in *n, capped at cap) when X is not NULL. Returns the success rate:
 * never fell and ended within 0.1 rad of upright. */
static float rollout(tc_mlp *policy, tc_rng *r, int eps, int steps, float *X, float *T, int *n, int cap) {
    float *th = malloc(sizeof(float) * eps), *om = malloc(sizeof(float) * eps), *in = malloc(sizeof(float) * 2 * eps);
    float *u = malloc(sizeof(float) * eps);
    char *fell = calloc((size_t)eps, 1);
    for (int e = 0; e < eps; e++) start(r, &th[e], &om[e]);
    for (int s = 0; s < steps; s++) {
        for (int e = 0; e < eps; e++) { in[2 * e] = th[e]; in[2 * e + 1] = om[e]; }
        if (policy) tc_mlp_forward(policy, in, eps, u);
        for (int e = 0; e < eps; e++) {
            float want = expert(th[e], om[e]);
            if (X && *n < cap && !fell[e]) { X[2 * *n] = th[e]; X[2 * *n + 1] = om[e]; T[*n] = want; (*n)++; }
            sim(&th[e], &om[e], policy ? u[e] : want);
            if (fabsf(th[e]) > FALL) fell[e] = 1;
        }
    }
    int ok = 0;
    for (int e = 0; e < eps; e++) ok += !fell[e] && fabsf(th[e]) < 0.1f;
    free(th); free(om); free(in); free(u); free(fell);
    return (float)ok / (float)eps;
}

int pendulum(const tc_backend *be, const char *out) {
    enum { EPS = 64, STEPS = 150, ITERS = 8, CAP = EPS * STEPS * (ITERS + 1), BATCH = 256 };
    int dims[] = {2, 32, 32, 1};
    tc_mlp *m = tc_mlp_new(be, 4, dims, EPS > BATCH ? EPS : BATCH, 1);
    float *X = malloc(sizeof(float) * 2 * CAP), *T = malloc(sizeof(float) * CAP);
    float *bx = malloc(sizeof(float) * 2 * BATCH), *bt = malloc(sizeof(float) * BATCH);
    if (!m || !X || !T || !bx || !bt) { fprintf(stderr, "out of memory\n"); return 1; }
    m->hidden_act = TC_ACT_TANH;
    m->out_act = TC_ACT_TANH;
    tc_rng r; tc_rng_seed(&r, 7);
    int n = 0;
    double t0 = tc_now();

    rollout(NULL, &r, EPS, STEPS, X, T, &n, CAP);                 /* the expert's own states */
    for (int it = 0; it <= ITERS; it++) {
        float loss = 0;
        for (int k = 0; k < (it == 0 ? 1500 : 400); k++) {
            for (int i = 0; i < BATCH; i++) {
                int j = (int)(tc_rng_uniform(&r) * (float)n); if (j >= n) j = n - 1;
                bx[2 * i] = X[2 * j]; bx[2 * i + 1] = X[2 * j + 1]; bt[i] = T[j];
            }
            loss = tc_mlp_step_mse(m, bx, bt, BATCH, 3e-3f);
        }
        float ok = rollout(m, &r, EPS, STEPS, X, T, &n, CAP);     /* learner drives, expert labels */
        printf("round %d  rows %6d  loss %.5f  learner balances %.0f%%\n", it, n, loss, 100.0f * ok);
    }
    tc_rng ev; tc_rng_seed(&ev, 99);
    float e_ok = rollout(NULL, &ev, 500, 500, NULL, NULL, NULL, 0);
    tc_rng_seed(&ev, 99);
    float l_ok = rollout(m, &ev, 500, 500, NULL, NULL, NULL, 0);
    printf("500 new starts, 10 s each: expert %.1f%%, learner %.1f%%  (%.2fs on %s)\n", 100 * e_ok, 100 * l_ok, tc_now() - t0, be->name);

    /* policy speed: one decision at a time, as a robot would ask */
    float obs[2] = {0.3f, -0.2f}, a; double p0 = tc_now(); int calls = 20000;
    for (int i = 0; i < calls; i++) { obs[0] = 0.3f + 1e-6f * i; tc_mlp_forward(m, obs, 1, &a); }
    printf("one decision: %.1f us (%s, batch 1)\n", (tc_now() - p0) / calls * 1e6, be->name);

    if (tc_onnx_export(m, out) != 0) { fprintf(stderr, "could not write %s\n", out); return 1; }
    float ri[32], ro[16];
    for (int i = 0; i < 16; i++) { ri[2 * i] = 2 * tc_rng_uniform(&r) - 1; ri[2 * i + 1] = 2 * tc_rng_uniform(&r) - 1; }
    tc_mlp_forward(m, ri, 16, ro);
    FILE *f = fopen("ref_in.bin", "wb"); fwrite(ri, 4, 32, f); fclose(f);
    f = fopen("ref_out.bin", "wb"); fwrite(ro, 4, 16, f); fclose(f);
    printf("wrote %s (%llu parameters)\n", out, (unsigned long long)m->n_params);
    tc_mlp_free(m); free(X); free(T); free(bx); free(bt);
    return l_ok > 0.9f ? 0 : 3;
}
