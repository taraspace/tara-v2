#include <string.h>
#include "tarac.h"

/* To add a backend: write src/backend_NAME.c exporting `const tc_backend tc_backend_NAME`,
 * declare it here, add it to the table, and add the file to build.sh (guarded if it needs
 * a toolkit). `init` must return non-zero when the machine cannot run it. */
extern const tc_backend tc_backend_cpu;
extern const tc_backend tc_backend_cuda;

static const tc_backend *const table[] = { &tc_backend_cpu, &tc_backend_cuda };

const tc_backend *tc_backend_find(const char *name) {
    for (size_t i = 0; i < sizeof table / sizeof *table; i++)
        if (!strcmp(table[i]->name, name)) return table[i]->init() == 0 ? table[i] : NULL;
    return NULL;
}

const char *tc_backend_names(void) {
    static char out[128];
    out[0] = 0;
    for (size_t i = 0; i < sizeof table / sizeof *table; i++) {
        if (table[i]->init() != 0) continue;
        if (out[0]) strcat(out, " ");
        strcat(out, table[i]->name);
    }
    return out;
}
