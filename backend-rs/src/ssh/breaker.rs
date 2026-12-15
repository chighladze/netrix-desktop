//! Only transient direct SSH transport failures affect availability.
//! Saved jump routes are rejected before connecting. Include the route here
//! before supporting multiple paths to the same endpoint.
use std::collections::HashMap;
use std::time::{Duration, Instant};

const WINDOW: Duration = Duration::from_secs(300);
const THRESHOLD: usize = 3;

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub(super) struct Endpoint(String, u16);

impl Endpoint {
    pub(super) fn direct_ssh(host: &str, port: u16) -> Self {
        Self(host.to_ascii_lowercase(), port)
    }
}

#[derive(Default)]
pub(super) struct CircuitBreaker(HashMap<Endpoint, Vec<Instant>>);
impl CircuitBreaker {
    pub(super) fn remaining(&mut self, endpoint: &Endpoint, now: Instant) -> Option<u64> {
        self.0.retain(|_, failures| {
            // Once tripped, keep the cooldown until the latest failure expires.
            if failures.len() < THRESHOLD {
                failures.retain(|time| now.duration_since(*time) < WINDOW);
            }
            failures
                .last()
                .is_some_and(|t| now.duration_since(*t) < WINDOW)
        });
        let failures = self.0.get(endpoint)?;
        if failures.len() < THRESHOLD {
            return None;
        }
        let wait = WINDOW.saturating_sub(now.duration_since(*failures.last()?));
        Some(wait.as_secs() + u64::from(wait.subsec_nanos() > 0))
    }

    pub(super) fn report_failure(&mut self, endpoint: Endpoint, now: Instant) {
        if self.remaining(&endpoint, now).is_none() {
            self.0.entry(endpoint).or_default().push(now);
        }
    }

    pub(super) fn report_success(&mut self, endpoint: &Endpoint) {
        self.0.remove(endpoint);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn different_ports_and_expired_failures_are_independent() {
        let mut cb = CircuitBreaker::default();
        let now = Instant::now();
        let target = Endpoint::direct_ssh("Router", 22);
        for _ in 0..2 {
            cb.report_failure(target.clone(), now);
        }
        let later = now + WINDOW;
        cb.report_failure(target.clone(), later);
        assert_eq!(cb.remaining(&target, later), None);
        for _ in 0..2 {
            cb.report_failure(target.clone(), later);
        }
        assert_eq!(
            cb.remaining(&Endpoint::direct_ssh("router", 22), later),
            Some(300)
        );
        assert_eq!(
            cb.remaining(&Endpoint::direct_ssh("router", 23), later),
            None
        );
        assert_eq!(cb.remaining(&target, later + WINDOW), None);
    }
}
