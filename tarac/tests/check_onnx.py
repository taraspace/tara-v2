"""Loads model.onnx in onnxruntime and compares it with the logits tarac computed itself.
Run from tarac/ after `build/tarac demo`:  python tests/check_onnx.py"""
import sys
import numpy as np
import onnx
import onnxruntime as ort

model = onnx.load(sys.argv[1] if len(sys.argv) > 1 else "model.onnx")
onnx.checker.check_model(model)
x = np.fromfile("ref_in.bin", dtype=np.float32).reshape(-1, 2)
want = np.fromfile("ref_out.bin", dtype=np.float32).reshape(len(x), -1)
sess = ort.InferenceSession(sys.argv[1] if len(sys.argv) > 1 else "model.onnx", providers=["CPUExecutionProvider"])
got = sess.run(None, {"input": x})[0]
err = float(np.abs(got - want).max())
print(f"onnx checker ok, {len(x)} rows, max |onnxruntime - tarac| = {err:.2e}")
# a different batch size proves the batch dimension is free
print("batch of 1:", sess.run(None, {"input": x[:1]})[0].shape)
sys.exit(0 if err < 1e-4 else 1)
