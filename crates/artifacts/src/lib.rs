//! Artifacts: small React projects a person or Tara builds, run by the app in a sandboxed frame. This crate owns
//! `core.artifact` and `core.artifact_version`. Every change is a new version. Archiving hides one
//! and keeps it; only the signed-in person can delete one, for good.
#![forbid(unsafe_code)]

pub mod data;
mod routes;
pub mod rules;
mod tools;

pub use data::{Artifact, Summary, Version, change, create, delete, list, read, rename, revert, set_archived};
pub use routes::router;
pub use tools::{Spec, call, specs};
