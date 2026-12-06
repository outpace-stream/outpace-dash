//! Connection slots: a global cap on proxied requests in flight, and a per-client cap so one
//! client (for example a page opening streams it never reads) cannot hold every global slot.

use std::collections::HashMap;
use std::net::IpAddr;
use std::sync::{Arc, Mutex, MutexGuard};

use tokio::sync::{OwnedSemaphorePermit, Semaphore};

/// Which cap refused a request.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refused {
    Global,
    Client,
}

type Counts = Arc<Mutex<HashMap<IpAddr, usize>>>;

/// The proxy's slot accounting. The per-client map holds only clients with requests in flight,
/// so it never has more entries than the global cap.
pub struct Slots {
    global: Arc<Semaphore>,
    per_client: usize,
    clients: Counts,
}

/// One proxied request's slots, released on drop (when the response body ends or the browser
/// leaves).
pub struct Slot {
    _global: OwnedSemaphorePermit,
    _client: Option<ClientSlot>,
}

struct ClientSlot {
    key: IpAddr,
    clients: Counts,
}

impl Drop for ClientSlot {
    fn drop(&mut self) {
        let mut clients = lock(&self.clients);
        if let Some(count) = clients.get_mut(&self.key) {
            *count -= 1;
            if *count == 0 {
                clients.remove(&self.key);
            }
        }
    }
}

fn lock(clients: &Counts) -> MutexGuard<'_, HashMap<IpAddr, usize>> {
    // The map is a plain counter; a panic elsewhere cannot leave it inconsistent.
    clients
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// The key a client is counted under: its IPv4 address, or the /64 prefix of its IPv6
/// address (a single host usually owns a whole /64 and can pick any address in it).
pub fn client_key(ip: IpAddr) -> IpAddr {
    match ip.to_canonical() {
        IpAddr::V6(v6) => {
            let mut segments = v6.segments();
            segments[4..].fill(0);
            IpAddr::from(segments)
        }
        v4 => v4,
    }
}

impl Slots {
    pub fn new(global: usize, per_client: usize) -> Self {
        Self {
            global: Arc::new(Semaphore::new(global)),
            per_client,
            clients: Counts::default(),
        }
    }

    /// Takes a slot for a request from `client` (no per-client cap when the address is
    /// unknown).
    pub fn acquire(&self, client: Option<IpAddr>) -> Result<Slot, Refused> {
        let client_slot = match client {
            Some(ip) => {
                let key = client_key(ip);
                let mut clients = lock(&self.clients);
                let count = clients.entry(key).or_insert(0);
                if *count >= self.per_client {
                    return Err(Refused::Client);
                }
                *count += 1;
                Some(ClientSlot {
                    key,
                    clients: self.clients.clone(),
                })
            }
            None => None,
        };
        // On failure the client slot drops here and is given back.
        let global = self
            .global
            .clone()
            .try_acquire_owned()
            .map_err(|_| Refused::Global)?;
        Ok(Slot {
            _global: global,
            _client: client_slot,
        })
    }

    #[cfg(test)]
    fn tracked_clients(&self) -> usize {
        lock(&self.clients).len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ip(text: &str) -> Option<IpAddr> {
        Some(text.parse().unwrap())
    }

    #[test]
    fn per_client_and_global_caps() {
        let slots = Slots::new(3, 2);
        let a1 = slots.acquire(ip("192.0.2.1")).unwrap();
        let _a2 = slots.acquire(ip("192.0.2.1")).unwrap();
        assert_eq!(slots.acquire(ip("192.0.2.1")).err(), Some(Refused::Client));
        let _b1 = slots.acquire(ip("192.0.2.2")).unwrap();
        assert_eq!(slots.acquire(ip("192.0.2.3")).err(), Some(Refused::Global));
        assert_eq!(slots.acquire(None).err(), Some(Refused::Global));
        // A refused global slot gave its client count back.
        assert_eq!(slots.tracked_clients(), 2);

        drop(a1);
        let _a3 = slots.acquire(ip("192.0.2.1")).unwrap();
        assert_eq!(slots.acquire(ip("192.0.2.1")).err(), Some(Refused::Client));
        assert_eq!(slots.tracked_clients(), 2);
    }

    #[test]
    fn released_clients_are_forgotten() {
        let slots = Slots::new(8, 8);
        let held: Vec<_> = ["192.0.2.1", "192.0.2.2", "2001:db8::1"]
            .iter()
            .map(|text| slots.acquire(ip(text)).unwrap())
            .collect();
        assert_eq!(slots.tracked_clients(), 3);
        drop(held);
        assert_eq!(slots.tracked_clients(), 0);
    }

    #[test]
    fn ipv6_counts_per_slash_64() {
        let slots = Slots::new(8, 1);
        let _held = slots.acquire(ip("2001:db8:1:2::1")).unwrap();
        assert_eq!(
            slots.acquire(ip("2001:db8:1:2:ffff::9")).err(),
            Some(Refused::Client)
        );
        assert!(slots.acquire(ip("2001:db8:1:3::1")).is_ok());
        assert_eq!(
            client_key("::ffff:192.0.2.1".parse().unwrap()),
            ip("192.0.2.1").unwrap()
        );
    }
}
