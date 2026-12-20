//! Rigid bodies by small-step position-based dynamics (Muller et al. 2020, "Detailed Rigid Body Simulation
//! with Extended Position Based Dynamics"): many small substeps, one positional contact solve each, then a
//! velocity pass for bounce and sliding friction. Static friction is applied as a position correction, so
//! things at rest stay at rest and stacks stand.
use crate::math::{Q, V};
use serde::{Deserialize, Serialize};
use std::ops::Mul;

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
pub enum Shape {
    Sphere {
        r: f64,
    },
    /// Half sizes along the body's own x, y, z.
    Box {
        h: V,
    },
}

impl Shape {
    fn bound(&self) -> f64 {
        match self {
            Shape::Sphere { r } => *r,
            Shape::Box { h } => h.len(),
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Body {
    /// The Thing that shows this body (its x, y, z, vx.. are kept up to date).
    pub thing: u64,
    pub shape: Shape,
    pub x: V,
    pub q: Q,
    pub v: V,
    pub w: V,
    pub mass: f64,
    pub invm: f64,
    /// Inverse principal moments of inertia (body frame).
    pub iinv: V,
    pub fixed: bool,
    pub alive: bool,
    pub friction: f64,
    pub restitution: f64,
    /// Velocity last written to the Thing; a different value there means a rule changed it.
    pub last_v: V,
}

impl Body {
    pub fn new(thing: u64, shape: Shape, mass: f64, fixed: bool) -> Body {
        let (invm, iinv) = if fixed {
            (0.0, V::ZERO)
        } else {
            let i = match shape {
                Shape::Sphere { r } => {
                    let k = 0.4 * mass * r * r;
                    V(k, k, k)
                }
                Shape::Box { h } => V(
                    mass / 3.0 * (h.1 * h.1 + h.2 * h.2),
                    mass / 3.0 * (h.0 * h.0 + h.2 * h.2),
                    mass / 3.0 * (h.0 * h.0 + h.1 * h.1),
                ),
            };
            (1.0 / mass, V(1.0 / i.0, 1.0 / i.1, 1.0 / i.2))
        };
        Body {
            thing,
            shape,
            x: V::ZERO,
            q: Q::ID,
            v: V::ZERO,
            w: V::ZERO,
            mass,
            invm,
            iinv,
            fixed,
            alive: true,
            friction: 0.5,
            restitution: 0.3,
            last_v: V::ZERO,
        }
    }
    /// I^-1 times a world-frame vector.
    pub fn iinv_apply(&self, u: V) -> V {
        self.q.rotate(self.iinv.mul_each(self.q.inv_rotate(u)))
    }
    pub fn kinetic(&self) -> f64 {
        let wl = self.q.inv_rotate(self.w);
        let i = V(1.0 / self.iinv.0.max(1e-300), 1.0 / self.iinv.1.max(1e-300), 1.0 / self.iinv.2.max(1e-300));
        let rot = if self.fixed {
            0.0
        } else {
            0.5 * (i.0 * wl.0 * wl.0 + i.1 * wl.1 * wl.1 + i.2 * wl.2 * wl.2)
        };
        if self.fixed {
            0.0
        } else {
            0.5 * self.mass * self.v.dot(self.v) + rot
        }
    }
    fn gen_w(&self, r: V, u: V) -> f64 {
        let rc = r.cross(u);
        self.invm + rc.dot(self.iinv_apply(rc))
    }
    fn on(&self) -> bool {
        self.alive && !self.fixed
    }
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
pub enum JointKind {
    /// The two anchor points are held together.
    Ball,
    /// A rod of fixed length.
    Distance,
    /// A cord: only pulls when stretched past its length.
    Rope,
    /// A spring with the given stiffness (N/m) about its length.
    Spring,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Joint {
    pub kind: JointKind,
    pub a: usize,
    pub b: Option<usize>,
    /// Anchor on `a`, in a's own frame.
    pub la: V,
    /// Anchor on `b` in b's frame, or the world point when `b` is None.
    pub lb: V,
    pub length: f64,
    pub stiffness: f64,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub struct Floor {
    pub height: f64,
    pub friction: f64,
    pub restitution: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Bodies {
    pub bodies: Vec<Body>,
    pub joints: Vec<Joint>,
    pub floor: Option<Floor>,
    pub gravity: V,
    pub substeps: usize,
    /// Contact passes per substep (more spreads the load over a box's corners).
    #[serde(default = "four")]
    pub iterations: usize,
}

fn four() -> usize {
    4
}

impl Default for Bodies {
    fn default() -> Self {
        Bodies {
            bodies: Vec::new(),
            joints: Vec::new(),
            floor: None,
            gravity: V(0.0, 0.0, -9.81),
            substeps: 20,
            iterations: 4,
        }
    }
}

struct Contact {
    i: usize,
    j: Option<usize>,
    /// Points from j to i.
    n: V,
    la: V,
    lb: V,
    vn_pre: f64,
    mu: f64,
    e: f64,
}

impl Bodies {
    fn pt(&self, i: usize, l: V) -> V {
        self.bodies[i].x + self.bodies[i].q.rotate(l)
    }

    pub fn find(&self, thing: u64) -> Option<usize> {
        self.bodies.iter().position(|b| b.thing == thing)
    }

    pub fn kinetic(&self) -> f64 {
        self.bodies.iter().filter(|b| b.alive).map(Body::kinetic).sum()
    }
    pub fn potential(&self) -> f64 {
        // height measured against gravity: U = -m g . x
        self.bodies
            .iter()
            .filter(|b| b.alive && !b.fixed)
            .map(|b| -b.mass * self.gravity.dot(b.x))
            .sum()
    }
    pub fn momentum(&self) -> V {
        self.bodies.iter().filter(|b| b.on()).fold(V::ZERO, |m, b| m + b.v * b.mass)
    }

    /// Advance by `dt` with the external `force` and `torque` on each body (world frame).
    pub fn step(&mut self, dt: f64, force: &[V], torque: &[V]) {
        let n = self.substeps.max(1);
        let h = dt / n as f64;
        for _ in 0..n {
            self.substep(h, force, torque);
        }
    }

    fn substep(&mut self, h: f64, force: &[V], torque: &[V]) {
        let nb = self.bodies.len();
        let g = self.gravity;
        let mut prev_x = Vec::with_capacity(nb);
        let mut prev_q = Vec::with_capacity(nb);
        for i in 0..nb {
            let b = &mut self.bodies[i];
            prev_x.push(b.x);
            prev_q.push(b.q);
            if !b.on() {
                continue;
            }
            b.v = b.v + (g + force[i] * b.invm) * h;
            let tq = b.iinv_apply(torque[i]);
            b.w = b.w + tq * h;
            b.x = b.x + b.v * h;
            b.q = b.q.turned(b.w * h);
        }

        let mut contacts = self.detect();
        // approach speed before the solve, for bounce
        for c in &mut contacts {
            c.vn_pre = self.rel_vel(c).dot(c.n);
        }

        self.solve_joints(h);

        let mut lambda = vec![0.0; contacts.len()];
        let mut depth = vec![0.0; contacts.len()];
        for _ in 0..self.iterations.max(1) {
            for (k, c) in contacts.iter().enumerate() {
                let pa = self.pt(c.i, c.la);
                let pb = match c.j {
                    Some(j) => self.pt(j, c.lb),
                    None => c.lb,
                };
                let d = (pa - pb).dot(c.n);
                if d >= 0.0 && lambda[k] == 0.0 {
                    continue;
                }
                let ra = self.bodies[c.i].q.rotate(c.la);
                let rb = c.j.map_or(V::ZERO, |j| self.bodies[j].q.rotate(c.lb));
                let w = self.gen(c, ra, rb, c.n);
                if w <= 0.0 {
                    continue;
                }
                // The total push is kept and may be eased back when another contact overshot,
                // never below zero: so it measures the load the contact really carried.
                let total = (lambda[k] - d / w).max(0.0);
                let lam = total - lambda[k];
                if lambda[k] == 0.0 {
                    depth[k] = -d;
                }
                lambda[k] = total;
                if lam == 0.0 {
                    continue;
                }
                self.apply_pos(c.i, c.n * lam, ra);
                if let Some(j) = c.j {
                    self.apply_pos(j, c.n * (-lam), rb);
                }
            }
        }
        // static friction: undo sideways slip of each contact point, when the contact can hold it
        for (k, c) in contacts.iter().enumerate() {
            if lambda[k] <= 0.0 {
                continue;
            }
            let pa2 = self.pt(c.i, c.la);
            let pa_prev = prev_x[c.i] + prev_q[c.i].rotate(c.la);
            let (pb2, pb_prev) = match c.j {
                Some(j) => (self.pt(j, c.lb), prev_x[j] + prev_q[j].rotate(c.lb)),
                None => (c.lb, c.lb),
            };
            let dp = (pa2 - pa_prev) - (pb2 - pb_prev);
            let dt_ = dp - c.n * dp.dot(c.n);
            let lt = dt_.len();
            if lt > 1e-14 && lt <= c.mu * depth[k] {
                let u = dt_ * (1.0 / lt);
                let ra = self.bodies[c.i].q.rotate(c.la);
                let rb = c.j.map_or(V::ZERO, |j| self.bodies[j].q.rotate(c.lb));
                let wt = self.gen(c, ra, rb, u);
                if wt > 0.0 {
                    let l = lt / wt;
                    self.apply_pos(c.i, u * (-l), ra);
                    if let Some(j) = c.j {
                        self.apply_pos(j, u * l, rb);
                    }
                }
            }
        }

        // velocities from the position change
        for i in 0..nb {
            let b = &mut self.bodies[i];
            if !b.on() {
                continue;
            }
            b.v = (b.x - prev_x[i]) * (1.0 / h);
            let dq = b.q.mul(prev_q[i].conj());
            let s = if dq.w < 0.0 { -2.0 } else { 2.0 };
            b.w = V(dq.x, dq.y, dq.z) * (s / h);
        }

        // sliding friction and bounce: a few passes, friction first and the push last so that
        // nothing sinks in; each contact keeps the impulse it has given so far (a contact never
        // pulls beyond the support it already gave, and friction is capped by mu times its load)
        let gmag = g.len();
        let mut acc_n = vec![0.0; contacts.len()];
        let mut acc_t = vec![V::ZERO; contacts.len()];
        for _ in 0..self.iterations.max(1) * 2 {
            for (k, c) in contacts.iter().enumerate() {
                if lambda[k] <= 0.0 {
                    continue;
                }
                let ra = self.bodies[c.i].q.rotate(c.la);
                let rb = c.j.map_or(V::ZERO, |j| self.bodies[j].q.rotate(c.lb));
                let vrel = self.rel_vel_at(c, ra, rb);
                let vt = vrel - c.n * vrel.dot(c.n);
                let vtl = vt.len();
                if vtl <= 1e-12 && acc_t[k].len() == 0.0 {
                    continue;
                }
                let ut = if vtl > 1e-12 { vt * (1.0 / vtl) } else { V::ZERO };
                let wt = if vtl > 1e-12 { self.gen(c, ra, rb, ut) } else { 1.0 };
                if wt <= 0.0 {
                    continue;
                }
                let want = acc_t[k] + ut * (-vtl / wt);
                let cap = c.mu * (lambda[k] / h + acc_n[k]).max(0.0);
                let l = want.len();
                let next = if l > cap { want * (cap / l) } else { want };
                let p = next - acc_t[k];
                acc_t[k] = next;
                self.apply_vel(c.i, p, ra);
                if let Some(j) = c.j {
                    self.apply_vel(j, -p, rb);
                }
            }
            for (k, c) in contacts.iter().enumerate() {
                if lambda[k] <= 0.0 {
                    continue;
                }
                let ra = self.bodies[c.i].q.rotate(c.la);
                let rb = c.j.map_or(V::ZERO, |j| self.bodies[j].q.rotate(c.lb));
                let vn = self.rel_vel_at(c, ra, rb).dot(c.n);
                let e = if c.vn_pre < -2.0 * gmag * h { c.e } else { 0.0 };
                let target = -e * c.vn_pre.min(0.0);
                let w = self.gen(c, ra, rb, c.n);
                if w > 0.0 {
                    let next = (acc_n[k] + (target - vn) / w).max(-lambda[k] / h);
                    let p = c.n * (next - acc_n[k]);
                    acc_n[k] = next;
                    self.apply_vel(c.i, p, ra);
                    if let Some(j) = c.j {
                        self.apply_vel(j, -p, rb);
                    }
                }
            }
        }
    }

    fn rel_vel(&self, c: &Contact) -> V {
        let ra = self.bodies[c.i].q.rotate(c.la);
        let rb = c.j.map_or(V::ZERO, |j| self.bodies[j].q.rotate(c.lb));
        self.rel_vel_at(c, ra, rb)
    }
    fn rel_vel_at(&self, c: &Contact, ra: V, rb: V) -> V {
        let a = &self.bodies[c.i];
        let va = a.v + a.w.cross(ra);
        let vb = c.j.map_or(V::ZERO, |j| self.bodies[j].v + self.bodies[j].w.cross(rb));
        va - vb
    }
    fn gen(&self, c: &Contact, ra: V, rb: V, u: V) -> f64 {
        self.bodies[c.i].gen_w(ra, u) + c.j.map_or(0.0, |j| self.bodies[j].gen_w(rb, u))
    }
    fn apply_pos(&mut self, i: usize, p: V, r: V) {
        let b = &mut self.bodies[i];
        if !b.on() {
            return;
        }
        b.x = b.x + p * b.invm;
        let dth = b.iinv_apply(r.cross(p));
        b.q = b.q.turned(dth);
    }
    fn apply_vel(&mut self, i: usize, p: V, r: V) {
        let b = &mut self.bodies[i];
        if !b.on() {
            return;
        }
        b.v = b.v + p * b.invm;
        let dw = b.iinv_apply(r.cross(p));
        b.w = b.w + dw;
    }

    fn solve_joints(&mut self, h: f64) {
        for k in 0..self.joints.len() {
            let jn = self.joints[k].clone();
            let pa = self.pt(jn.a, jn.la);
            let pb = match jn.b {
                Some(b) => self.pt(b, jn.lb),
                None => jn.lb,
            };
            let delta = pa - pb;
            let len = delta.len();
            if len < 1e-12 {
                continue;
            }
            let dir = delta * (1.0 / len);
            let (c, alpha) = match jn.kind {
                JointKind::Ball => (len, 0.0),
                JointKind::Distance => (len - jn.length, 0.0),
                JointKind::Rope => ((len - jn.length).max(0.0), 0.0),
                JointKind::Spring => (len - jn.length, 1.0 / jn.stiffness.max(1e-9)),
            };
            if c == 0.0 {
                continue;
            }
            let ra = self.bodies[jn.a].q.rotate(jn.la);
            let rb = jn.b.map_or(V::ZERO, |b| self.bodies[b].q.rotate(jn.lb));
            let w = self.bodies[jn.a].gen_w(ra, dir) + jn.b.map_or(0.0, |b| self.bodies[b].gen_w(rb, dir));
            let denom = w + alpha / (h * h);
            if denom <= 0.0 {
                continue;
            }
            let lam = -c / denom;
            self.apply_pos(jn.a, dir * lam, ra);
            if let Some(b) = jn.b {
                self.apply_pos(b, dir * (-lam), rb);
            }
        }
    }

    // ---- collision detection (on the predicted poses) ----

    fn detect(&self) -> Vec<Contact> {
        let mut out = Vec::new();
        let nb = self.bodies.len();
        if let Some(f) = self.floor {
            for i in 0..nb {
                if self.bodies[i].on() {
                    self.floor_contacts(i, &f, &mut out);
                }
            }
        }
        // sweep along x over bounding spheres
        let mut order: Vec<usize> = (0..nb).filter(|&i| self.bodies[i].alive).collect();
        order.sort_by(|&a, &b| {
            (self.bodies[a].x.0 - self.bodies[a].shape.bound())
                .total_cmp(&(self.bodies[b].x.0 - self.bodies[b].shape.bound()))
                .then(a.cmp(&b))
        });
        for (pos, &i) in order.iter().enumerate() {
            let bi = &self.bodies[i];
            let reach = bi.x.0 + bi.shape.bound();
            for &j in &order[pos + 1..] {
                let bj = &self.bodies[j];
                if bj.x.0 - bj.shape.bound() > reach {
                    break;
                }
                if bi.fixed && bj.fixed {
                    continue;
                }
                let (dx, dy, dz) = (bi.x.0 - bj.x.0, bi.x.1 - bj.x.1, bi.x.2 - bj.x.2);
                let rr = bi.shape.bound() + bj.shape.bound();
                if dx * dx + dy * dy + dz * dz > rr * rr {
                    continue;
                }
                self.pair(i, j, &mut out);
            }
        }
        out
    }

    fn mat(&self, i: usize, j: Option<usize>) -> (f64, f64) {
        let a = &self.bodies[i];
        match j {
            Some(j) => {
                let b = &self.bodies[j];
                ((a.friction * b.friction).sqrt(), a.restitution.min(b.restitution))
            }
            None => {
                let f = self.floor.unwrap();
                ((a.friction * f.friction).sqrt(), a.restitution.min(f.restitution))
            }
        }
    }

    fn corners(b: &Body) -> [V; 8] {
        let Shape::Box { h } = b.shape else { return [V::ZERO; 8] };
        let mut out = [V::ZERO; 8];
        for (k, o) in out.iter_mut().enumerate() {
            *o = V(
                if k & 1 == 0 { -h.0 } else { h.0 },
                if k & 2 == 0 { -h.1 } else { h.1 },
                if k & 4 == 0 { -h.2 } else { h.2 },
            );
        }
        out
    }

    fn floor_contacts(&self, i: usize, f: &Floor, out: &mut Vec<Contact>) {
        let b = &self.bodies[i];
        let (mu, e) = self.mat(i, None);
        let up = V(0.0, 0.0, 1.0);
        match b.shape {
            Shape::Sphere { r } => {
                if b.x.2 - r < f.height {
                    out.push(Contact {
                        i,
                        j: None,
                        n: up,
                        la: b.q.inv_rotate(V(0.0, 0.0, -r)),
                        lb: V(b.x.0, b.x.1, f.height),
                        vn_pre: 0.0,
                        mu,
                        e,
                    });
                }
            }
            Shape::Box { .. } => {
                for c in Self::corners(b) {
                    let p = b.x + b.q.rotate(c);
                    if p.2 < f.height {
                        out.push(Contact {
                            i,
                            j: None,
                            n: up,
                            la: c,
                            lb: V(p.0, p.1, f.height),
                            vn_pre: 0.0,
                            mu,
                            e,
                        });
                    }
                }
            }
        }
    }

    fn pair(&self, i: usize, j: usize, out: &mut Vec<Contact>) {
        let (a, b) = (&self.bodies[i], &self.bodies[j]);
        let (mu, e) = self.mat(i, Some(j));
        match (a.shape, b.shape) {
            (Shape::Sphere { r: ra }, Shape::Sphere { r: rb }) => {
                let d = a.x - b.x;
                let dist = d.len();
                if dist >= ra + rb {
                    return;
                }
                let n = if dist > 1e-12 { d * (1.0 / dist) } else { V(0.0, 0.0, 1.0) };
                out.push(Contact {
                    i,
                    j: Some(j),
                    n,
                    la: a.q.inv_rotate(n * (-ra)),
                    lb: b.q.inv_rotate(n * rb),
                    vn_pre: 0.0,
                    mu,
                    e,
                });
            }
            (Shape::Sphere { r }, Shape::Box { h }) => self.sphere_box(i, r, j, h, mu, e, out),
            (Shape::Box { h }, Shape::Sphere { r }) => self.sphere_box(j, r, i, h, mu, e, out),
            (Shape::Box { .. }, Shape::Box { .. }) => self.box_box(i, j, mu, e, out),
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn sphere_box(&self, si: usize, r: f64, bj: usize, h: V, mu: f64, e: f64, out: &mut Vec<Contact>) {
        let s = &self.bodies[si];
        let bx = &self.bodies[bj];
        let l = bx.q.inv_rotate(s.x - bx.x);
        let cl = V(l.0.clamp(-h.0, h.0), l.1.clamp(-h.1, h.1), l.2.clamp(-h.2, h.2));
        let diff = l - cl;
        let dist = diff.len();
        let (n_local, lb) = if dist > 1e-12 {
            if dist >= r {
                return;
            }
            (diff * (1.0 / dist), cl)
        } else {
            // centre inside the box: leave through the nearest face
            let pen = [h.0 - l.0.abs(), h.1 - l.1.abs(), h.2 - l.2.abs()];
            let k = (0..3).min_by(|&a, &b| pen[a].total_cmp(&pen[b])).unwrap();
            let mut n = [0.0; 3];
            n[k] = if l.get(k) >= 0.0 { 1.0 } else { -1.0 };
            let nl = V(n[0], n[1], n[2]);
            (nl, l + nl * pen[k])
        };
        let n = bx.q.rotate(n_local);
        out.push(Contact {
            i: si,
            j: Some(bj),
            n,
            la: s.q.inv_rotate(n * (-r)),
            lb,
            vn_pre: 0.0,
            mu,
            e,
        });
    }

    /// Two boxes: find the face direction they overlap least along (separating axis over the
    /// six face directions), then clip the other box's facing side to the reference face. The
    /// points left are the contacts, so a box lying flat on another has four, however it is turned.
    fn box_box(&self, i: usize, j: usize, mu: f64, e: f64, out: &mut Vec<Contact>) {
        let (a, b) = (&self.bodies[i], &self.bodies[j]);
        let (Shape::Box { h: ha }, Shape::Box { h: hb }) = (a.shape, b.shape) else {
            return;
        };
        let unit = |k: usize| V((k == 0) as u8 as f64, (k == 1) as u8 as f64, (k == 2) as u8 as f64);
        let axes_a = [a.q.rotate(unit(0)), a.q.rotate(unit(1)), a.q.rotate(unit(2))];
        let axes_b = [b.q.rotate(unit(0)), b.q.rotate(unit(1)), b.q.rotate(unit(2))];
        let t = b.x - a.x;
        let reach = |axes: &[V; 3], h: V, n: V| h.0 * axes[0].dot(n).abs() + h.1 * axes[1].dot(n).abs() + h.2 * axes[2].dot(n).abs();
        // (overlap, whose axis (0 = a, 1 = b), which)
        let mut best = (f64::MAX, 0usize, 0usize);
        for (who, axes) in [(0usize, &axes_a), (1usize, &axes_b)] {
            for (k, &n) in axes.iter().enumerate() {
                let ov = reach(&axes_a, ha, n) + reach(&axes_b, hb, n) - t.dot(n).abs();
                if ov <= 0.0 {
                    return;
                }
                // prefer a's axes unless b's is clearly shallower, so a pair never flickers
                let bias = if who == 1 { 1e-4 } else { 0.0 };
                if ov + bias < best.0 {
                    best = (ov + bias, who, k);
                }
            }
        }
        let (ri, ii) = if best.1 == 0 { (i, j) } else { (j, i) };
        let (r, inc) = (&self.bodies[ri], &self.bodies[ii]);
        let (Shape::Box { h: hr }, Shape::Box { h: hi }) = (r.shape, inc.shape) else {
            return;
        };
        let k = best.2;
        let toward = r.q.inv_rotate(inc.x - r.x).get(k);
        let sign = if toward >= 0.0 { 1.0 } else { -1.0 };
        let n_world = r.q.rotate(unit(k)) * sign;
        // the incident face looking most nearly back along the normal
        let m = (0..3)
            .max_by(|&x, &y| inc.q.rotate(unit(x)).dot(n_world).abs().total_cmp(&inc.q.rotate(unit(y)).dot(n_world).abs()))
            .unwrap();
        let face_sign = if inc.q.rotate(unit(m)).dot(n_world) > 0.0 { -1.0 } else { 1.0 };
        let (u, v) = ((m + 1) % 3, (m + 2) % 3);
        let mut poly: Vec<V> = Vec::with_capacity(8);
        for (su, sv) in [(1.0, 1.0), (-1.0, 1.0), (-1.0, -1.0), (1.0, -1.0)] {
            let mut c = [0.0; 3];
            c[m] = face_sign * hi.get(m);
            c[u] = su * hi.get(u);
            c[v] = sv * hi.get(v);
            let w = inc.x + inc.q.rotate(V(c[0], c[1], c[2]));
            poly.push(r.q.inv_rotate(w - r.x));
        }
        for ax in (0..3).filter(|&x| x != k) {
            for s in [1.0, -1.0] {
                let side = |p: V| hr.get(ax) - s * p.get(ax);
                let mut next = Vec::with_capacity(poly.len() + 2);
                for q in 0..poly.len() {
                    let (p0, p1) = (poly[q], poly[(q + 1) % poly.len()]);
                    let (d0, d1) = (side(p0), side(p1));
                    if d0 >= 0.0 {
                        next.push(p0);
                    }
                    if (d0 >= 0.0) != (d1 >= 0.0) {
                        next.push(p0 + (p1 - p0) * (d0 / (d0 - d1)));
                    }
                }
                poly = next;
            }
        }
        for p in poly {
            if hr.get(k) - sign * p.get(k) <= 0.0 {
                continue;
            }
            let mut surface = [p.0, p.1, p.2];
            surface[k] = sign * hr.get(k);
            let pw = r.x + r.q.rotate(p);
            out.push(Contact {
                i: ii,
                j: Some(ri),
                n: n_world,
                la: inc.q.inv_rotate(pw - inc.x),
                lb: V(surface[0], surface[1], surface[2]),
                vn_pre: 0.0,
                mu,
                e,
            });
        }
    }
}
