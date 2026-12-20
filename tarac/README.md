# Tarac

Tara's C-native training stack. Plain C11, no dependencies (OpenMP optional). Train fast on the CPU or a GPU, export to ONNX.

```sh
sh build.sh                              # build/tarac
build/tarac backends                     # which devices work on this machine: cpu, cuda
build/tarac demo model.onnx --backend=cuda
python tests/check_onnx.py model.onnx    # onnxruntime must give the same logits
build/tarac pendulum p.onnx              # robot demo: learn to balance a pendulum by imitation
python tests/check_pendulum.py p.onnx    # run the exported model in onnxruntime, in the simulator
build/tarac bench                        # training speed on every backend here
```

Layout: `include/tarac.h` (the whole API and the backend interface), `src/mlp.c` (the training step),
`src/backend.c` (the list of backends), `src/backend_cpu.c`, `src/backend_cuda.c`, `src/onnx.c` (ONNX writer),
`src/pendulum.c` (the robot demo), `src/rng.c`, `src/main.c` (demo and bench). What is built and what is not: the Tarac section of `../AGENTS.md`.

## Adding a backend (wgpu, Vulkan, Metal, an NPU)

The trainer never does arithmetic itself; it calls a `tc_backend` (see `tarac.h`). To add a device:

1. Write `src/backend_NAME.c` that defines `const tc_backend tc_backend_NAME`:
   - `init` returns 0 only if the device and its libraries are present (load them with `dlopen` or
     `LoadLibrary` like `backend_cuda.c`, so the binary still runs on machines without them);
   - `alloc` (zero-filled), `release`, `upload`, `download` for the device's memory (`unified = 1` if it is host memory);
   - the kernels: `linear_fwd` (with activation), `linear_bwd_w`, `linear_bwd_x`, `act_grad`, `softmax_ce`, `mse`, `adam`. All matrices are
     row-major float; the exact formulas are in the comments in `tarac.h`. `softmax_ce` must return the mean loss
     (that is the step's sync point); `mse` likewise.
2. In `src/backend.c`, add `extern const tc_backend tc_backend_NAME;` and put it in `table`.
3. Run `build/tarac demo x.onnx --backend=NAME`, then `python tests/check_onnx.py x.onnx`, and `build/tarac bench`.

`backend_cpu.c` is the reference: a new backend is right when it trains the demo to the same accuracy.
The CUDA backend shows the shape of a device one: it compiles its kernels from source at run time (NVRTC),
and one tiled `gemm` kernel serves all three matrix products through strides.
Next speed steps: cuBLAS (also loaded at run time) or tensor cores for the products, fp16/bf16, several streams.
