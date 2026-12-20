"""Look at, time, and run ONNX models. Works on any model onnxruntime can load."""
from __future__ import annotations
import os
import time
import numpy as np
import onnx
import onnxruntime as ort
from onnx import numpy_helper


def session(path: str) -> ort.InferenceSession:
    so = ort.SessionOptions()
    so.intra_op_num_threads = 1          # tiny models are faster on one thread
    return ort.InferenceSession(path, so, providers=["CPUExecutionProvider"])


def inspect(path: str) -> dict:
    """Operators, parameter count, file size and input/output shapes."""
    m = onnx.load(path)
    onnx.checker.check_model(m)
    params = sum(int(np.prod(t.dims)) for t in m.graph.initializer)
    shape = lambda v: [d.dim_value or d.dim_param or "?" for d in v.type.tensor_type.shape.dim]
    return {
        "file": os.path.basename(path), "bytes": os.path.getsize(path), "params": params,
        "inputs": {v.name: shape(v) for v in m.graph.input if v.name not in {t.name for t in m.graph.initializer}},
        "outputs": {v.name: shape(v) for v in m.graph.output},
        "ops": [n.op_type for n in m.graph.node], "opset": m.opset_import[0].version,
    }


def bench(path: str, batch: int = 1, calls: int = 5000) -> dict:
    """Time per call in microseconds (median and 99th percentile) on one CPU thread."""
    s = session(path)
    name = s.get_inputs()[0].name
    width = int(s.get_inputs()[0].shape[-1])
    x = np.random.default_rng(0).normal(size=(batch, width)).astype(np.float32)
    for _ in range(200):
        s.run(None, {name: x})
    t = []
    for _ in range(calls):
        t0 = time.perf_counter(); s.run(None, {name: x}); t.append(time.perf_counter() - t0)
    t = np.array(t) * 1e6
    return {"batch": batch, "median_us": float(np.median(t)), "p99_us": float(np.percentile(t, 99))}


def policy_fn(path: str):
    """A policy for envs.rollout from an ONNX file: observations in, actions out."""
    s = session(path)
    name = s.get_inputs()[0].name
    return lambda obs: s.run(None, {name: np.asarray(obs, np.float32)})[0]


def mlp_layers(path: str):
    """For a plain dense network: [(W[out][in], b[out], activation)] with activation 'none', 'relu' or 'tanh'.
    Raises ValueError for anything else, so a converter never silently drops an operator."""
    m = onnx.load(path)
    init = {t.name: numpy_helper.to_array(t) for t in m.graph.initializer}
    layers = []
    for n in m.graph.node:
        if n.op_type == "Gemm":
            attrs = {a.name: onnx.helper.get_attribute_value(a) for a in n.attribute}
            if attrs.get("transA", 0) or attrs.get("alpha", 1.0) != 1.0 or attrs.get("beta", 1.0) != 1.0:
                raise ValueError("Gemm with transA, alpha or beta is not supported")
            W = init[n.input[1]]
            W = W if attrs.get("transB", 0) else W.T
            layers.append([np.ascontiguousarray(W, np.float32), init[n.input[2]].astype(np.float32), "none"])
        elif n.op_type in ("Relu", "Tanh") and layers and layers[-1][2] == "none":
            layers[-1][2] = n.op_type.lower()
        else:
            raise ValueError(f"operator {n.op_type} is not a plain dense network")
    return [tuple(l) for l in layers]
