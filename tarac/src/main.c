#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "tarac.h"

/* Three interleaved spirals in 2D: not linearly separable, so it needs hidden layers. */
static void spirals(tc_rng *r, int n, float *x, int *y) {
    for (int i = 0; i < n; i++) {
        int c = i % 3;
        float t = (float)(i / 3) / (float)(n / 3), rad = t;
        float a = 4.0f * t + (float)c * 2.0943951f + 0.15f * tc_rng_normal(r);
        x[2 * i] = rad * cosf(a);
        x[2 * i + 1] = rad * sinf(a);
        y[i] = c;
    }
}

static void shuffle(tc_rng *r, float *x, int *y, int n) {
    for (int i = n - 1; i > 0; i--) {
        int j = (int)(tc_rng_uniform(r) * (float)(i + 1)), ty = y[i];
        float a = x[2 * i], b = x[2 * i + 1];
        x[2 * i] = x[2 * j]; x[2 * i + 1] = x[2 * j + 1]; y[i] = y[j];
        x[2 * j] = a; x[2 * j + 1] = b; y[j] = ty;
    }
}

static int demo(const tc_backend *be, const char *out) {
    enum { N = 3000, TEST = 600, BATCH = 100, EPOCHS = 150 };
    int dims[] = {2, 64, 64, 3};
    tc_rng rng; tc_rng_seed(&rng, 7);
    float *x = malloc(sizeof(float) * 2 * (N + TEST)); int *y = malloc(sizeof(int) * (N + TEST));
    spirals(&rng, N + TEST, x, y);
    shuffle(&rng, x, y, N + TEST);      /* the split must not follow the spiral's order */
    tc_mlp *m = tc_mlp_new(be, 4, dims, BATCH, 1);
    if (!x || !y || !m) { fprintf(stderr, "out of memory\n"); return 1; }

    double t0 = tc_now();
    for (int e = 0; e < EPOCHS; e++) {
        shuffle(&rng, x, y, N);
        float loss = 0; int steps = 0;
        for (int s = 0; s + BATCH <= N; s += BATCH, steps++) loss += tc_mlp_step(m, x + 2 * s, y + s, BATCH, 0.01f);
        if (e % 25 == 0 || e == EPOCHS - 1)
            printf("epoch %3d  loss %.4f  test acc %.3f\n", e, loss / (float)steps, tc_mlp_accuracy(m, x + 2 * N, y + N, TEST));
    }
    printf("trained in %.2fs on %s\n", tc_now() - t0, be->name);

    if (tc_onnx_export(m, out) != 0) { fprintf(stderr, "could not write %s\n", out); return 1; }
    printf("wrote %s\n", out);

    /* reference inputs and outputs, so tests/check_onnx.py can compare another runtime */
    float ref[8 * 3];
    tc_mlp_forward(m, x + 2 * N, 8, ref);
    FILE *f = fopen("ref_in.bin", "wb"); if (f) { fwrite(x + 2 * N, sizeof(float), 16, f); fclose(f); }
    f = fopen("ref_out.bin", "wb"); if (f) { fwrite(ref, sizeof(float), 24, f); fclose(f); }
    tc_mlp_free(m); free(x); free(y);
    return 0;
}

static int bench_one(const tc_backend *be) {
    int dims[] = {784, 512, 512, 10};
    enum { BATCH = 128, STEPS = 200 };
    tc_mlp *m = tc_mlp_new(be, 4, dims, BATCH, 1);
    float *x = malloc(sizeof(float) * BATCH * 784); int *y = malloc(sizeof(int) * BATCH);
    if (!m || !x || !y) { fprintf(stderr, "out of memory\n"); return 1; }
    tc_rng r; tc_rng_seed(&r, 3);
    for (int i = 0; i < BATCH * 784; i++) x[i] = tc_rng_normal(&r);
    for (int i = 0; i < BATCH; i++) y[i] = i % 10;
    for (int i = 0; i < 5; i++) tc_mlp_step(m, x, y, BATCH, 1e-3f);     /* warm up */
    double t0 = tc_now(); float loss = 0;
    for (int i = 0; i < STEPS; i++) loss = tc_mlp_step(m, x, y, BATCH, 1e-3f);
    double dt = tc_now() - t0;
    double flops = 6.0 * (double)m->n_params * BATCH * STEPS;   /* 2 forward + 4 backward per weight */
    printf("%-5s 784-512-512-10, batch %d, %d steps: %.3fs, %.0f samples/s, %.1f GFLOP/s (loss %.3f)\n",
           be->name, BATCH, STEPS, dt, BATCH * STEPS / dt, flops / dt / 1e9, loss);
    tc_mlp_free(m); free(x); free(y);
    return 0;
}

static int bench(const char *only) {
    if (only) { const tc_backend *be = tc_backend_find(only); return be ? bench_one(be) : (fprintf(stderr, "no backend %s here\n", only), 1); }
    int rc = 0;
    char names[128];
    snprintf(names, sizeof names, "%s", tc_backend_names());
    for (char *n = strtok(names, " "); n; n = strtok(NULL, " ")) rc |= bench_one(tc_backend_find(n));
    return rc;
}

int pendulum(const tc_backend *be, const char *out);

int main(int argc, char **argv) {
    const char *backend = NULL, *pos[2] = {NULL, NULL};
    int np = 0;
    for (int i = 2; i < argc; i++) {
        if (!strncmp(argv[i], "--backend=", 10)) backend = argv[i] + 10;
        else if (np < 2) pos[np++] = argv[i];
    }
    if (argc >= 2 && !strcmp(argv[1], "demo")) {
        const tc_backend *be = tc_backend_find(backend ? backend : "cpu");
        if (!be) { fprintf(stderr, "backend %s is not available here (have: %s)\n", backend ? backend : "cpu", tc_backend_names()); return 1; }
        return demo(be, pos[0] ? pos[0] : "model.onnx");
    }
    if (argc >= 2 && !strcmp(argv[1], "pendulum")) {
        const tc_backend *be = tc_backend_find(backend ? backend : "cpu");
        if (!be) { fprintf(stderr, "backend %s is not available here (have: %s)\n", backend ? backend : "cpu", tc_backend_names()); return 1; }
        return pendulum(be, pos[0] ? pos[0] : "pendulum.onnx");
    }
    if (argc >= 2 && !strcmp(argv[1], "bench")) return bench(backend);
    if (argc >= 2 && !strcmp(argv[1], "backends")) { printf("%s\n", tc_backend_names()); return 0; }
    fprintf(stderr, "tarac demo [out.onnx] [--backend=NAME]   train a classifier on spirals and export it\n"
                    "tarac pendulum [out.onnx] [--backend=NAME] learn to balance a pendulum by imitating a controller\n"
                    "tarac bench [--backend=NAME]              training speed, on every backend here by default\n"
                    "tarac backends                            list the backends that work on this machine\n");
    return 2;
}
