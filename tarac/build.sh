#!/usr/bin/env sh
# Builds build/tarac. ARCH=native tunes for this CPU (the binary will not run on older ones);
# use ARCH=x86-64-v3 for a portable AVX2 build. CC and EXTRA override the compiler and add flags.
# The CUDA backend needs nothing at build time: it loads the NVIDIA driver when the program runs.
set -e
cd "$(dirname "$0")"
mkdir -p build
case "$(uname -s)" in Linux*) LIBS="-lm -ldl" ;; *) LIBS="-lm" ;; esac
${CC:-gcc} -std=c11 -O3 -march="${ARCH:-native}" -ffast-math -fopenmp -Wall -Wextra \
  -Iinclude src/*.c -o build/tarac $LIBS ${EXTRA:-}
echo "built build/tarac"
