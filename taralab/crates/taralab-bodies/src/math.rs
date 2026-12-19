//! Small vector and rotation maths (right-handed, z up).
use serde::{Deserialize, Serialize};
use std::ops::{Add, Mul, Neg, Sub};

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct V(pub f64, pub f64, pub f64);

impl V {
    pub const ZERO: V = V(0.0, 0.0, 0.0);
    pub fn dot(self, o: V) -> f64 {
        self.0 * o.0 + self.1 * o.1 + self.2 * o.2
    }
    pub fn cross(self, o: V) -> V {
        V(self.1 * o.2 - self.2 * o.1, self.2 * o.0 - self.0 * o.2, self.0 * o.1 - self.1 * o.0)
    }
    pub fn len(self) -> f64 {
        self.dot(self).sqrt()
    }
    pub fn get(self, k: usize) -> f64 {
        [self.0, self.1, self.2][k]
    }
    pub fn mul_each(self, o: V) -> V {
        V(self.0 * o.0, self.1 * o.1, self.2 * o.2)
    }
}
impl Add for V {
    type Output = V;
    fn add(self, o: V) -> V {
        V(self.0 + o.0, self.1 + o.1, self.2 + o.2)
    }
}
impl Sub for V {
    type Output = V;
    fn sub(self, o: V) -> V {
        V(self.0 - o.0, self.1 - o.1, self.2 - o.2)
    }
}
impl Mul<f64> for V {
    type Output = V;
    fn mul(self, k: f64) -> V {
        V(self.0 * k, self.1 * k, self.2 * k)
    }
}
impl Neg for V {
    type Output = V;
    fn neg(self) -> V {
        V(-self.0, -self.1, -self.2)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Q {
    pub w: f64,
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

impl Mul for Q {
    type Output = Q;
    fn mul(self, o: Q) -> Q {
        Q {
            w: self.w * o.w - self.x * o.x - self.y * o.y - self.z * o.z,
            x: self.w * o.x + self.x * o.w + self.y * o.z - self.z * o.y,
            y: self.w * o.y - self.x * o.z + self.y * o.w + self.z * o.x,
            z: self.w * o.z + self.x * o.y - self.y * o.x + self.z * o.w,
        }
    }
}

impl Q {
    pub const ID: Q = Q {
        w: 1.0,
        x: 0.0,
        y: 0.0,
        z: 0.0,
    };
    pub fn conj(self) -> Q {
        Q {
            w: self.w,
            x: -self.x,
            y: -self.y,
            z: -self.z,
        }
    }
    pub fn norm(self) -> Q {
        let n = (self.w * self.w + self.x * self.x + self.y * self.y + self.z * self.z).sqrt();
        if n < 1e-300 {
            Q::ID
        } else {
            Q {
                w: self.w / n,
                x: self.x / n,
                y: self.y / n,
                z: self.z / n,
            }
        }
    }
    pub fn rotate(self, v: V) -> V {
        // v + 2 w (u x v) + 2 u x (u x v)
        let u = V(self.x, self.y, self.z);
        let t = u.cross(v) * 2.0;
        v + t * self.w + u.cross(t)
    }
    pub fn inv_rotate(self, v: V) -> V {
        self.conj().rotate(v)
    }
    /// Turn by the small rotation vector `d` (radians, world frame).
    pub fn turned(self, d: V) -> Q {
        let dq = Q {
            w: 0.0,
            x: d.0,
            y: d.1,
            z: d.2,
        };
        let r = dq.mul(self);
        Q {
            w: self.w + 0.5 * r.w,
            x: self.x + 0.5 * r.x,
            y: self.y + 0.5 * r.y,
            z: self.z + 0.5 * r.z,
        }
        .norm()
    }
    fn axis(axis: V, deg: f64) -> Q {
        let h = deg.to_radians() / 2.0;
        Q {
            w: h.cos(),
            x: axis.0 * h.sin(),
            y: axis.1 * h.sin(),
            z: axis.2 * h.sin(),
        }
    }
    /// Roll about x, pitch about y, yaw about z (degrees); applied roll first.
    pub fn from_euler(roll: f64, pitch: f64, yaw: f64) -> Q {
        Q::axis(V(0.0, 0.0, 1.0), yaw)
            .mul(Q::axis(V(0.0, 1.0, 0.0), pitch))
            .mul(Q::axis(V(1.0, 0.0, 0.0), roll))
    }
    pub fn euler(self) -> (f64, f64, f64) {
        let Q { w, x, y, z } = self;
        let roll = (2.0 * (w * x + y * z)).atan2(1.0 - 2.0 * (x * x + y * y));
        let pitch = (2.0 * (w * y - z * x)).clamp(-1.0, 1.0).asin();
        let yaw = (2.0 * (w * z + x * y)).atan2(1.0 - 2.0 * (y * y + z * z));
        (roll.to_degrees(), pitch.to_degrees(), yaw.to_degrees())
    }
}
