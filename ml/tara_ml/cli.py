import argparse
import json
import sys
from .envs import ENVS, rollout
from . import onnx_tools


def main(argv=None):
    p = argparse.ArgumentParser(prog="tara-ml", description="Tara ML lab")
    sub = p.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("inspect", help="operators, parameters, size and shapes of an ONNX model"); s.add_argument("model")
    s = sub.add_parser("bench", help="time per call on one CPU thread"); s.add_argument("model"); s.add_argument("--batch", type=int, default=1)
    s = sub.add_parser("to-c", help="turn a dense ONNX network into a dependency-free C header")
    s.add_argument("model"); s.add_argument("out"); s.add_argument("--prefix", default="policy")
    s = sub.add_parser("rollout", help="run an ONNX policy in a simulator"); s.add_argument("model"); s.add_argument("--env", choices=ENVS, default="pendulum")
    s.add_argument("--episodes", type=int, default=300); s.add_argument("--steps", type=int, default=500)
    s = sub.add_parser("train", help="imitation-learn an expert in a simulator (needs torch) and export ONNX")
    s.add_argument("--env", choices=ENVS, default="pendulum"); s.add_argument("--out", default="policy.onnx")
    s.add_argument("--rounds", type=int, default=8); s.add_argument("--hidden", type=int, default=32)
    a = p.parse_args(argv)

    if a.cmd == "inspect":
        print(json.dumps(onnx_tools.inspect(a.model), indent=2))
    elif a.cmd == "bench":
        print(json.dumps(onnx_tools.bench(a.model, a.batch)))
    elif a.cmd == "to-c":
        from .to_c import to_c
        open(a.out, "w").write(to_c(a.model, a.prefix)); print("wrote", a.out)
    elif a.cmd == "rollout":
        env = ENVS[a.env]()
        ok = rollout(env, onnx_tools.policy_fn(a.model), a.episodes, a.steps, seed=123)
        base = rollout(env, env.expert, a.episodes, a.steps, seed=123)
        print(f"{a.env}: model succeeds {100 * ok:.1f}%, expert {100 * base:.1f}% ({a.episodes} episodes x {a.steps} steps)")
        return 0 if ok > 0.9 else 1
    elif a.cmd == "train":
        from .train import dagger, export
        env = ENVS[a.env]()
        net = dagger(env, rounds=a.rounds, hidden=a.hidden)
        export(net, a.out, env.obs_dim); print("wrote", a.out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
