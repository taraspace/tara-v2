"""Small control simulators in plain numpy, many copies at once.

An env holds no state itself: `reset` makes a (n, state_dim) array, `step` moves it one tick.
Actions are in [-1, 1]. `expert` is a hand-made controller to imitate or to beat.
The pendulum matches `tarac pendulum` (same constants), so models move between the two."""
from __future__ import annotations
import numpy as np


class Env:
    name = ""
    obs_dim = 0
    act_dim = 1
    dt = 0.02

    def reset(self, n: int, rng: np.random.Generator) -> np.ndarray: ...
    def step(self, s: np.ndarray, u: np.ndarray) -> np.ndarray: ...
    def failed(self, s: np.ndarray) -> np.ndarray: ...      # True once the episode is lost
    def balanced(self, s: np.ndarray) -> np.ndarray: ...    # True when the final state counts as success
    def expert(self, s: np.ndarray) -> np.ndarray: ...


class Pendulum(Env):
    """Inverted pendulum, angle 0 is upright. theta'' = 15 sin(theta) + 30 u - 0.1 omega."""
    name = "pendulum"
    obs_dim = 2

    def reset(self, n, rng):
        return rng.uniform(-1, 1, (n, 2)).astype(np.float32)

    def step(self, s, u):
        th, om = s[:, 0], s[:, 1]
        om = om + (15 * np.sin(th) + 30 * u[:, 0] - 0.1 * om) * self.dt
        th = th + om * self.dt
        return np.stack([th, om], 1).astype(np.float32)

    def failed(self, s):
        return np.abs(s[:, 0]) > 1.5

    def balanced(self, s):
        return np.abs(s[:, 0]) < 0.1

    def expert(self, s):
        return np.clip(-(1.0 * s[:, :1] + 0.3 * s[:, 1:2]), -1, 1)


class CartPole(Env):
    """Cart and pole (the classic one, force up to 10 N). State: x, x', theta, theta'. Fails when the
    cart leaves +-2.4 m or the pole passes 0.5 rad. Success is still standing after the last step."""
    name = "cartpole"
    obs_dim = 4
    _g, _mc, _mp, _l, _fmax = 9.8, 1.0, 0.1, 0.5, 10.0

    def reset(self, n, rng):
        return rng.uniform(-0.1, 0.1, (n, 4)).astype(np.float32)

    def step(self, s, u):
        x, xd, th, thd = (s[:, i].astype(np.float64) for i in range(4))
        f = self._fmax * np.clip(u[:, 0], -1, 1)
        mt, pl = self._mc + self._mp, self._mp * self._l
        c, sn = np.cos(th), np.sin(th)
        tmp = (f + pl * thd**2 * sn) / mt
        thacc = (self._g * sn - c * tmp) / (self._l * (4 / 3 - self._mp * c**2 / mt))
        xacc = tmp - pl * thacc * c / mt
        xd = xd + xacc * self.dt
        x = x + xd * self.dt
        thd = thd + thacc * self.dt
        th = th + thd * self.dt
        return np.stack([x, xd, th, thd], 1).astype(np.float32)

    def failed(self, s):
        return (np.abs(s[:, 0]) > 2.4) | (np.abs(s[:, 2]) > 0.5)

    def balanced(self, s):
        return np.ones(len(s), bool)

    def expert(self, s):
        return np.clip(s @ self._lqr().T, -1, 1)

    _K = None

    @classmethod
    def _lqr(cls):
        """Feedback gain from a discrete LQR on the linearised cart-pole (Riccati iteration)."""
        if cls._K is None:
            e, h = cls(), 1e-4
            z, u0 = np.zeros((1, 4), np.float32), np.zeros((1, 1), np.float32)
            A = np.zeros((4, 4)); B = np.zeros((4, 1))
            for i in range(4):
                d = z.copy(); d[0, i] = h
                A[:, i] = (e.step(d.astype(np.float32), u0)[0] - e.step(-d.astype(np.float32), u0)[0]) / (2 * h)
            B[:, 0] = (e.step(z, u0 + h)[0] - e.step(z, u0 - h)[0]) / (2 * h)
            Q, R, P = np.diag([1.0, 0.1, 10.0, 0.1]), np.array([[0.1]]), np.eye(4)
            for _ in range(2000):
                K = np.linalg.solve(R + B.T @ P @ B, B.T @ P @ A)
                P = Q + A.T @ P @ (A - B @ K)
            cls._K = -K.astype(np.float32)
        return cls._K


ENVS = {"pendulum": Pendulum, "cartpole": CartPole}


def rollout(env: Env, policy, n: int, steps: int, seed: int = 0, record: bool = False):
    """Runs n episodes together. policy(obs) -> (n, act_dim) actions. Returns the share that never
    failed and ended balanced, and (if record) the states visited with the expert's action for each."""
    rng = np.random.default_rng(seed)
    s = env.reset(n, rng)
    dead = np.zeros(n, bool)
    xs, ts = [], []
    for _ in range(steps):
        if record:
            xs.append(s[~dead]); ts.append(env.expert(s[~dead]))
        s = env.step(s, np.asarray(policy(s), np.float32).reshape(n, env.act_dim))
        dead |= env.failed(s)
    ok = float(np.mean(~dead & env.balanced(s)))
    return (ok, np.concatenate(xs), np.concatenate(ts)) if record else ok
