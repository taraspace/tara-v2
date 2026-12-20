#include <math.h>
#include <time.h>
#include "tarac.h"

void tc_rng_seed(tc_rng *r, uint64_t seed) { r->s = seed ? seed : 0x9E3779B97F4A7C15ull; }

static uint64_t next(tc_rng *r) {
    uint64_t x = r->s;
    x ^= x >> 12; x ^= x << 25; x ^= x >> 27;
    r->s = x;
    return x * 0x2545F4914F6CDD1Dull;
}

float tc_rng_uniform(tc_rng *r) { return (float)(next(r) >> 40) * (1.0f / 16777216.0f); }

float tc_rng_normal(tc_rng *r) {
    float u1 = tc_rng_uniform(r), u2 = tc_rng_uniform(r);
    if (u1 < 1e-7f) u1 = 1e-7f;
    return sqrtf(-2.0f * logf(u1)) * cosf(6.2831853f * u2);
}

double tc_now(void) {
    struct timespec ts;
    timespec_get(&ts, TIME_UTC);
    return (double)ts.tv_sec + (double)ts.tv_nsec * 1e-9;
}
