//! Reconnect delays: exponential backoff with "equal jitter" (half fixed, half random), so a
//! dashboard restarted next to many engines does not reconnect to all of them in lockstep. The
//! schedule is a pure function of the attempt number and a random draw, which keeps it testable
//! without real time; the random source is a small xorshift generator (no `rand` dependency).

use std::time::Duration;

/// The delay before reconnect attempt `attempt` (0 for the first retry): `base * 2^attempt`
/// capped at `max`, then half of it fixed and half drawn from `random`.
pub fn delay(attempt: u32, base: Duration, max: Duration, random: u64) -> Duration {
    let exp = base
        .saturating_mul(1u32 << attempt.min(16))
        .min(max)
        .max(Duration::from_millis(1));
    let millis = exp.as_millis() as u64;
    let half = millis / 2;
    Duration::from_millis(millis - half + random % (half + 1))
}

/// xorshift64*: fast, tiny and plenty for jitter. Never cryptographic.
#[derive(Debug, Clone)]
pub struct Jitter(u64);

impl Jitter {
    /// A generator seeded from `seed`; zero is remapped because xorshift sticks at zero.
    pub fn new(seed: u64) -> Self {
        Self(if seed == 0 {
            0x9E37_79B9_7F4A_7C15
        } else {
            seed
        })
    }

    /// A generator seeded from the clock and `salt`, different per engine task.
    pub fn from_clock(salt: u64) -> Self {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos() as u64);
        Self::new(nanos ^ salt.wrapping_mul(0x9E37_79B9_7F4A_7C15))
    }

    pub fn draw(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.0 = x;
        x.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const BASE: Duration = Duration::from_millis(500);
    const MAX: Duration = Duration::from_secs(30);

    #[test]
    fn doubles_up_to_the_cap_with_bounded_jitter() {
        let mut jitter = Jitter::new(7);
        for attempt in 0..40 {
            let exp = (BASE * 2u32.pow(attempt.min(16))).min(MAX);
            for _ in 0..50 {
                let d = delay(attempt, BASE, MAX, jitter.draw());
                assert!(d >= exp / 2 && d <= exp, "attempt {attempt}: {d:?}");
            }
        }
        // The extremes of the draw.
        assert_eq!(delay(0, BASE, MAX, 0), Duration::from_millis(250));
        assert_eq!(delay(0, BASE, MAX, 250), Duration::from_millis(500));
        assert_eq!(delay(3, BASE, MAX, 0), Duration::from_secs(2));
        assert_eq!(delay(10, BASE, MAX, 0), Duration::from_secs(15));
        assert_eq!(delay(u32::MAX, BASE, MAX, 0), Duration::from_secs(15));
    }

    #[test]
    fn jitter_spreads_and_is_seeded() {
        let a: Vec<u64> = {
            let mut j = Jitter::new(1);
            (0..4).map(|_| j.draw()).collect()
        };
        let b: Vec<u64> = {
            let mut j = Jitter::new(1);
            (0..4).map(|_| j.draw()).collect()
        };
        assert_eq!(a, b);
        let mut j = Jitter::new(0);
        let draws: Vec<Duration> = (0..64).map(|_| delay(4, BASE, MAX, j.draw())).collect();
        let distinct: std::collections::HashSet<_> = draws.iter().collect();
        assert!(distinct.len() > 32, "{distinct:?}");
    }
}
