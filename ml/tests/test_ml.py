import shutil
import subprocess
import numpy as np
import pytest
from tara_ml.envs import CartPole, Pendulum, rollout
from tara_ml import onnx_tools


def test_experts_succeed():
    assert rollout(Pendulum(), Pendulum().expert, 100, 300) > 0.99
    assert rollout(CartPole(), CartPole().expert, 100, 500) > 0.99


def test_doing_nothing_fails():
    zero = lambda s: np.zeros((len(s), 1))
    assert rollout(Pendulum(), zero, 100, 300) < 0.1
    assert rollout(CartPole(), zero, 100, 500) < 0.5


torch = pytest.importorskip("torch")


@pytest.fixture(scope="module")
def model(tmp_path_factory):
    from tara_ml.train import dagger, export
    env = Pendulum()
    net = dagger(env, rounds=3, device="cpu", log=lambda *_: None)
    path = str(tmp_path_factory.mktemp("m") / "p.onnx")
    export(net, path, env.obs_dim)
    return path, net


def test_trained_model_balances_in_onnxruntime(model):
    path, _ = model
    assert rollout(Pendulum(), onnx_tools.policy_fn(path), 100, 500, seed=9) > 0.95
    info = onnx_tools.inspect(path)
    assert info["params"] == 2 * 32 + 32 + 32 * 32 + 32 + 32 + 1 and set(info["ops"]) == {"Gemm", "Tanh"}


@pytest.mark.skipif(shutil.which("gcc") is None, reason="needs gcc")
def test_c_header_matches_onnxruntime(model, tmp_path):
    from tara_ml.to_c import to_c
    path, _ = model
    (tmp_path / "policy.h").write_text(to_c(path))
    x = np.random.default_rng(1).uniform(-1, 1, (50, 2)).astype(np.float32)
    (tmp_path / "t.c").write_text('#include <stdio.h>\n#include "policy.h"\nint main(){float in[2],o[1];'
                                  'while(scanf("%f %f",&in[0],&in[1])==2){policy_run(in,o);printf("%.9g\\n",o[0]);}}')
    subprocess.run(["gcc", "-O2", str(tmp_path / "t.c"), "-o", str(tmp_path / "t"), "-lm"], check=True)
    got = subprocess.run([str(tmp_path / "t")], input="\n".join(f"{a} {b}" for a, b in x), capture_output=True, text=True, check=True).stdout.split()
    want = onnx_tools.session(path).run(None, {"input": x})[0][:, 0]
    assert np.abs(np.array(got, np.float32) - want).max() < 1e-5
