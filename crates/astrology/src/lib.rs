//! Astrology, worked out by code so that Tara only explains it: the Burmese calendar and birth signs (`burmese.rs`), and
//! Vedic and Western birth charts (`chart.rs`). Nothing is stored, logged or sent anywhere: a birth is read, answered and forgotten.
#![forbid(unsafe_code)]

pub mod burmese;
pub mod chart;
mod tools;

pub use tools::{Astrology, Spec};
