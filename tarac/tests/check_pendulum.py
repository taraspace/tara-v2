"""Closed-loop check: runs the exported pendulum.onnx in onnxruntime, in a Python copy of the
simulator, from 300 random starts, and compares it with the logits tarac wrote.
Run from tarac/ after `build/tarac pendulum`:  python tests/check_pendulum.py [pendulum.onnx]"""
import sys
import numpy as np
import onnx
import onnxruntime as ort

path = sys.argv[1] if len(sys.argv) > 1 else "pendulum.onnx"
onnx.checker.check_model(onnx.load(path))
sess = ort.InferenceSession(path, providers=["CPUExecutionProvider"])
x = np.fromfile("ref_in.bin", dtype=np.float32).reshape(-1, 2)
want = np.fromfile("ref_out.bin", dtype=np.float32).reshape(len(x), -1)
err = float(np.abs(sess.run(None, {"input": x})[0] - want).max())

rng = np.random.default_rng(5)
n, steps, dt = 300, 500, 0.02
th = rng.uniform(-1, 1, n).astype(np.float32); om = rng.uniform(-1, 1, n).astype(np.float32)
fell = np.zeros(n, bool)
for _ in range(steps):
    u = sess.run(None, {"input": np.stack([th, om], 1)})[0][:, 0]
    om = om + (15 * np.sin(th) + 30 * u - 0.1 * om) * dt
    th = th + om * dt
    fell |= np.abs(th) > 1.5
ok = float(np.mean(~fell & (np.abs(th) < 0.1)))
print(f"onnx ok, max |onnxruntime - tarac| = {err:.2e}, closed loop in onnxruntime: {100*ok:.1f}% balance")
sys.exit(0 if err < 1e-4 and ok > 0.9 else 1)
