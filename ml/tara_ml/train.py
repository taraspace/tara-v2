"""PyTorch imitation learning (DAgger) for the small control envs, exported to ONNX.
Needs the `train` extra (torch)."""
from __future__ import annotations
import numpy as np
from .envs import Env, rollout


def make_net(obs_dim: int, act_dim: int, hidden: int = 32):
    import torch.nn as nn
    return nn.Sequential(nn.Linear(obs_dim, hidden), nn.Tanh(), nn.Linear(hidden, hidden), nn.Tanh(),
                         nn.Linear(hidden, act_dim), nn.Tanh())


def export(net, path: str, obs_dim: int):
    """Same layout as Tarac's writer: input "input" [batch, obs], output "output", Gemm and Tanh nodes."""
    import torch
    net = net.eval().cpu()
    torch.onnx.export(net, torch.zeros(1, obs_dim), path, input_names=["input"], output_names=["output"],
                      dynamic_axes={"input": {0: "batch"}, "output": {0: "batch"}}, opset_version=13, dynamo=False)


def dagger(env: Env, rounds: int = 8, eps: int = 64, steps: int = 200, hidden: int = 32, seed: int = 0,
           device: str | None = None, log=print):
    """The learner drives, the expert labels where it ended up, the labels pile up. Returns the network."""
    import torch
    torch.manual_seed(seed)
    dev = torch.device(device or ("cuda" if torch.cuda.is_available() else "cpu"))
    net = make_net(env.obs_dim, env.act_dim, hidden).to(dev)
    opt = torch.optim.Adam(net.parameters(), 3e-3)
    infer = lambda s: net(torch.from_numpy(np.asarray(s, np.float32)).to(dev)).detach().cpu().numpy()
    _, X, T = rollout(env, env.expert, eps, steps, seed, record=True)
    for r in range(rounds + 1):
        x, t = torch.from_numpy(X).to(dev), torch.from_numpy(T.astype(np.float32)).to(dev)
        for _ in range(1500 if r == 0 else 400):
            i = torch.randint(0, len(x), (256,), device=dev)
            loss = torch.mean((net(x[i]) - t[i]) ** 2)
            opt.zero_grad(); loss.backward(); opt.step()
        ok, nx, nt = rollout(env, infer, eps, steps, seed + 1 + r, record=True)
        X, T = np.concatenate([X, nx]), np.concatenate([T, nt])
        log(f"round {r}  rows {len(X):6d}  loss {loss.item():.5f}  learner succeeds {100 * ok:.0f}%")
    return net
