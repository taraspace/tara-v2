# Tara ML lab

Python is for making models, not for serving them. Models are trained here (PyTorch) and leave as
**ONNX** or as **one C header**, to run in Tarac, onnxruntime, an edge runtime or a microcontroller.
Nothing here is in the product's deploy path.

```sh
cd ml
uv sync --extra dev                  # numpy, onnx, onnxruntime  (add --extra train for PyTorch)
uv run --extra train tara-ml train --env cartpole --out cp.onnx     # imitation learning (DAgger) in a simulator
uv run tara-ml rollout cp.onnx --env cartpole                       # run any ONNX policy in the simulator
uv run tara-ml inspect cp.onnx                                      # operators, parameters, size, shapes
uv run tara-ml bench cp.onnx                                        # microseconds per decision, one CPU thread
uv run tara-ml to-c cp.onnx policy.h                                # dependency-free C: policy_run(in, out)
uv run --extra train --extra dev pytest
```

(`python -m tara_ml ...` from `ml/` works too if the packages are already installed.)

- `tara_ml/envs.py`: pendulum (same physics as `tarac pendulum`) and cart-pole, many copies at once in numpy, each with an expert controller (PD, and LQR for the cart-pole).
- `tara_ml/train.py`: DAgger in PyTorch; the ONNX file has the same layout Tarac writes (Gemm + Tanh), so Tarac's models and these are interchangeable.
- `tara_ml/onnx_tools.py`: inspect, bench, run a policy, read a dense net's layers.
- `tara_ml/to_c.py`: ONNX dense network (Gemm, ReLU, Tanh only; anything else is refused) to a C header with the weights inline.

## Where Python goes at Tara, and where it does not

Goes here: training and research (simulators, RL, PyTorch), model conversion and checks, evaluations and
benchmarks, data analysis (LSI, ARGUS, Crafts). Does not go here: the API, wallet, gateway, chat or anything a
screen calls; those are Rust. If a result is needed in the product it becomes an exported model file or a Rust crate.
