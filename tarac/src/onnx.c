/* Writes ONNX by hand: protobuf wire format is just varints and length-prefixed
 * bytes, so no protobuf library is needed. Field numbers are from onnx.proto3. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "tarac.h"

typedef struct { unsigned char *p; size_t n, cap; int err; } buf;

static void bput(buf *b, const void *d, size_t n) {
    if (b->err) return;
    if (b->n + n > b->cap) {
        size_t c = b->cap ? b->cap : 256;
        while (c < b->n + n) c *= 2;
        unsigned char *q = realloc(b->p, c);
        if (!q) { b->err = 1; return; }
        b->p = q; b->cap = c;
    }
    if (n) memcpy(b->p + b->n, d, n);
    b->n += n;
}
static void varint(buf *b, uint64_t v) {
    while (v >= 0x80) { unsigned char c = (unsigned char)(v | 0x80); bput(b, &c, 1); v >>= 7; }
    unsigned char c = (unsigned char)v;
    bput(b, &c, 1);
}
static void tag(buf *b, int field, int wire) { varint(b, ((uint64_t)field << 3) | (uint64_t)wire); }
static void f_int(buf *b, int field, int64_t v) { tag(b, field, 0); varint(b, (uint64_t)v); }
static void f_bytes(buf *b, int field, const void *d, size_t n) { tag(b, field, 2); varint(b, n); bput(b, d, n); }
static void f_str(buf *b, int field, const char *s) { f_bytes(b, field, s, strlen(s)); }
/* Appends a finished sub-message and frees it. */
static void f_msg(buf *b, int field, buf *sub) {
    if (sub->err) b->err = 1;
    f_bytes(b, field, sub->p, sub->n);
    free(sub->p);
    memset(sub, 0, sizeof *sub);
}

/* ValueInfoProto: name, type { tensor_type { elem_type=FLOAT, shape [dim...] } }.
 * dim < 0 is a named free dimension ("batch"). */
static void value_info(buf *out, int field, const char *name, int d0, int d1) {
    buf dims0 = {0}, dims1 = {0}, shape = {0}, tensor = {0}, type = {0}, vi = {0};
    if (d0 < 0) f_str(&dims0, 2, "batch"); else f_int(&dims0, 1, d0);
    f_int(&dims1, 1, d1);
    f_msg(&shape, 1, &dims0);
    f_msg(&shape, 1, &dims1);
    f_int(&tensor, 1, 1);               /* FLOAT */
    f_msg(&tensor, 2, &shape);
    f_msg(&type, 1, &tensor);
    f_str(&vi, 1, name);
    f_msg(&vi, 2, &type);
    f_msg(out, field, &vi);
}

static void initializer(buf *graph, const char *name, const float *data, int d0, int d1) {
    buf t = {0};
    f_int(&t, 1, d0);
    if (d1 > 0) f_int(&t, 1, d1);
    f_int(&t, 2, 1);                    /* FLOAT */
    f_str(&t, 8, name);
    f_bytes(&t, 9, data, (size_t)d0 * (size_t)(d1 > 0 ? d1 : 1) * sizeof(float));   /* raw_data */
    f_msg(graph, 5, &t);
}

int tc_onnx_export(tc_mlp *m, const char *path) {
    tc_mlp_sync_host(m);
    const uint16_t probe = 1;
    if (*(const unsigned char *)&probe != 1) return -1;     /* raw_data is little endian */

    int layers = m->n_dims - 1;
    buf graph = {0};
    char in_name[32], out_name[32], w_name[32], b_name[32], node_name[32];

    for (int l = 0; l < layers; l++) {
        int act = l == layers - 1 ? m->out_act : m->hidden_act;
        char y_name[32];
        snprintf(in_name, sizeof in_name, l == 0 ? "input" : "h%d", l);
        snprintf(y_name, sizeof y_name, l == layers - 1 ? "output" : "h%d", l + 1);
        if (act) snprintf(out_name, sizeof out_name, "z%d", l + 1);
        else snprintf(out_name, sizeof out_name, "%s", y_name);
        snprintf(w_name, sizeof w_name, "W%d", l);
        snprintf(b_name, sizeof b_name, "b%d", l);

        buf gemm = {0}, attr = {0};
        f_str(&gemm, 1, in_name);
        f_str(&gemm, 1, w_name);
        f_str(&gemm, 1, b_name);
        f_str(&gemm, 2, out_name);
        snprintf(node_name, sizeof node_name, "gemm%d", l);
        f_str(&gemm, 3, node_name);
        f_str(&gemm, 4, "Gemm");
        f_str(&attr, 1, "transB");
        f_int(&attr, 3, 1);
        f_int(&attr, 20, 2);            /* AttributeType INT */
        f_msg(&gemm, 5, &attr);
        f_msg(&graph, 1, &gemm);

        if (act) {
            buf an = {0};
            f_str(&an, 1, out_name);
            f_str(&an, 2, y_name);
            snprintf(node_name, sizeof node_name, "act%d", l);
            f_str(&an, 3, node_name);
            f_str(&an, 4, act == TC_ACT_TANH ? "Tanh" : "Relu");
            f_msg(&graph, 1, &an);
        }
    }
    f_str(&graph, 2, "tarac_mlp");
    for (int l = 0; l < layers; l++) {
        snprintf(w_name, sizeof w_name, "W%d", l);
        snprintf(b_name, sizeof b_name, "b%d", l);
        initializer(&graph, w_name, m->W[l], m->dims[l + 1], m->dims[l]);
        initializer(&graph, b_name, m->b[l], m->dims[l + 1], 0);
    }
    value_info(&graph, 11, "input", -1, m->dims[0]);
    value_info(&graph, 12, "output", -1, m->dims[layers]);

    buf opset = {0}, model = {0};
    f_str(&opset, 1, "");               /* default domain */
    f_int(&opset, 2, 13);
    f_int(&model, 1, 8);                /* ir_version */
    f_str(&model, 2, "tarac");          /* producer_name */
    f_msg(&model, 7, &graph);
    f_msg(&model, 8, &opset);

    int rc = -1;
    if (!model.err) {
        FILE *f = fopen(path, "wb");
        if (f) {
            rc = fwrite(model.p, 1, model.n, f) == model.n ? 0 : -1;
            if (fclose(f) != 0) rc = -1;
        }
    }
    free(model.p);
    return rc;
}
