//! How long a job waits before its next try: exponential, with jitter so jobs that failed together do not all
//! come back in the same second. The jitter is taken from the job's id, so a test can know it and nothing needs a
//! random number source.
use std::{
    hash::{DefaultHasher, Hash, Hasher},
    time::Duration,
};

use uuid::Uuid;

/// The first wait, in seconds.
pub const BASE_SECS: u64 = 15;
/// No wait is longer than this.
pub const CAP_SECS: u64 = 900;

/// The wait after try number `attempt` (counted from 1) failed: between half and all of `BASE · 2^(attempt−1)`,
/// at most [`CAP_SECS`] ("equal jitter": never near zero, never more than the cap).
pub fn delay(attempt: u32, job: Uuid) -> Duration {
    let exponent = attempt.saturating_sub(1).min(16);
    let ceiling = BASE_SECS.saturating_mul(1 << exponent).min(CAP_SECS);
    let half = ceiling / 2;
    let mut hasher = DefaultHasher::new();
    (job, attempt).hash(&mut hasher);
    Duration::from_secs(half + hasher.finish() % (ceiling - half + 1))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn grows_then_stops_at_the_cap() {
        let job = Uuid::new_v4();
        let mut last_ceiling = 0;
        for attempt in 1..=20 {
            let wait = delay(attempt, job).as_secs();
            let ceiling = (BASE_SECS << (attempt - 1).min(16)).min(CAP_SECS);
            assert!(
                wait >= ceiling / 2 && wait <= ceiling,
                "try {attempt}: {wait}s outside {}..={ceiling}",
                ceiling / 2
            );
            assert!(ceiling >= last_ceiling);
            last_ceiling = ceiling;
        }
        assert_eq!(last_ceiling, CAP_SECS);
        assert!(delay(0, job).as_secs() <= BASE_SECS);
        assert!(delay(u32::MAX, job).as_secs() <= CAP_SECS);
    }

    #[test]
    fn same_job_same_wait_and_jobs_spread_out() {
        let job = Uuid::new_v4();
        assert_eq!(delay(4, job), delay(4, job));
        let waits: std::collections::HashSet<u64> = (0..50).map(|_| delay(6, Uuid::new_v4()).as_secs()).collect();
        assert!(waits.len() > 10, "jitter spreads jobs out: {waits:?}");
    }
}
