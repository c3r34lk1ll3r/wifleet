use once_cell::sync::Lazy;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;

use super::model::*;

// --- Capture config (per-data-type gates) ---

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CaptureConfig {
    pub access_points: bool,
    pub clients: bool,
    pub handshakes: bool,
}

impl Default for CaptureConfig {
    fn default() -> Self {
        Self {
            access_points: true,
            clients: true,
            handshakes: true,
        }
    }
}

pub static CAPTURE_CONFIG: Lazy<Mutex<CaptureConfig>> =
    Lazy::new(|| Mutex::new(CaptureConfig::default()));

// --- Global stores ---

pub static STATIONS: Lazy<Mutex<HashMap<String, Station>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));
pub static PROBE_RESS: Lazy<Mutex<HashMap<String, Packet>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));
pub static PROBE_REQUESTS: Lazy<Mutex<HashMap<String, ProbeRequestData>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

// Track SSIDs that have been notified to avoid duplicate notifications
pub(crate) static NOTIFIED_SSIDS: Lazy<Mutex<HashSet<String>>> =
    Lazy::new(|| Mutex::new(HashSet::new()));

// Track handshakes that have been notified to avoid duplicate notifications
pub(crate) static NOTIFIED_HANDSHAKES: Lazy<Mutex<HashSet<String>>> =
    Lazy::new(|| Mutex::new(HashSet::new()));

pub static HANDSHAKES: Lazy<Mutex<HashMap<String, Handshake>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

pub(crate) static PACKET_BUFFER: Lazy<Mutex<HashMap<String, Vec<CapturedPacket>>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

pub(crate) const MAX_BUFFERED_PACKETS: usize = 50;

// [RF-1] Hard caps on the number of top-level entries in the RF-driven stores.
// The keys (BSSID:SSID for APs, client_MAC:SSID for probes) are fully
// attacker-controlled off the air, so without a cap a beacon/probe flood with
// randomised MACs/SSIDs grows these maps without bound and exhausts the agent's
// memory (it runs as root). When a store is full, inserting a *new* key first
// evicts the least-recently-seen entry (see `evict_oldest_if_full`).
pub(crate) const MAX_STATIONS: usize = 2048;
pub(crate) const MAX_PROBE_REQUESTS: usize = 4096;
pub(crate) const MAX_PROBE_RESPONSES: usize = 4096;

/// Entries in the RF-driven stores expose their last-seen timestamp so the
/// eviction helper can find the oldest one. [RF-1]
pub(crate) trait LastSeen {
    fn last_seen(&self) -> &str;
}

impl LastSeen for Station {
    fn last_seen(&self) -> &str {
        &self.last_seen
    }
}

impl LastSeen for ProbeRequestData {
    fn last_seen(&self) -> &str {
        &self.last_seen
    }
}

impl LastSeen for Packet {
    // Probe-response entries carry a `timestamp` (set when first stored) rather
    // than a `last_seen`; it serves the same role as the eviction age key.
    fn last_seen(&self) -> &str {
        &self.timestamp
    }
}

/// [RF-1] Bound an RF-driven store before inserting a new key: if the map is at
/// `max` and does not already contain `new_key`, evict the entry with the oldest
/// `last_seen` to make room. No-op when the key already exists (an update, not
/// growth) or the store is below `max`.
///
/// `last_seen` values are all produced by `Utc::now().to_rfc3339()` with a fixed
/// `+00:00` offset and format, so a lexicographic string compare is chronological.
pub(crate) fn evict_oldest_if_full<V: LastSeen>(
    map: &mut HashMap<String, V>,
    max: usize,
    new_key: &str,
) {
    if map.len() < max || map.contains_key(new_key) {
        return;
    }
    if let Some(oldest_key) = map
        .iter()
        .min_by(|a, b| a.1.last_seen().cmp(b.1.last_seen()))
        .map(|(k, _)| k.clone())
    {
        map.remove(&oldest_key);
    }
}

// --- Mutex helper (A-H2: log warning on poisoned mutex recovery) ---

pub fn lock_or_recover<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| {
        tracing::warn!("Recovered from poisoned mutex: {}", e);
        e.into_inner()
    })
}

// --- Correlation helpers ---

/// Correlate a discovered SSID with hidden APs by matching BSSID
pub(crate) fn correlate_hidden_ssid(bssid: &str, discovered_ssid: &str, source: &str) {
    let mut stations = lock_or_recover(&STATIONS);

    // Find all hidden stations with matching BSSID
    let keys_to_update: Vec<String> = stations
        .iter()
        .filter(|(_, station)| {
            station.bssid.to_uppercase() == bssid.to_uppercase()
                && station.ssid_hidden
                && station.ssid.is_empty()
        })
        .map(|(key, _)| key.clone())
        .collect();

    for key in keys_to_update {
        if let Some(station) = stations.get_mut(&key) {
            tracing::debug!(
                "Hidden SSID correlation: BSSID {} -> SSID '{}' (via {})",
                bssid,
                discovered_ssid,
                source
            );
            station.ssid = discovered_ssid.to_string();
            station.ssid_discovered_via = Some(source.to_string());
        }
    }
}

/// Match client's probed SSIDs to BSSID via data frames
pub(crate) fn correlate_from_client_connection(
    client_mac: &str,
    bssid: &str,
    _signal: i8,
    _freq: u16,
) {
    // Check if there's a probe request from this client that has an SSID
    // and if the BSSID matches a hidden station
    let stations = lock_or_recover(&STATIONS);

    // Check if any station with this BSSID has a hidden SSID
    let has_hidden = stations.iter().any(|(_, station)| {
        station.bssid.to_uppercase() == bssid.to_uppercase()
            && station.ssid_hidden
            && station.ssid.is_empty()
    });
    drop(stations);

    if has_hidden {
        // Look up client's probe requests to find a matching SSID
        let probes = lock_or_recover(&PROBE_REQUESTS);
        let client_ssids: Vec<String> = probes
            .values()
            .filter(|p| p.client_mac.to_uppercase() == client_mac.to_uppercase())
            .filter(|p| !p.ssid.is_empty() && p.ssid != "Broadcast")
            .map(|p| p.ssid.clone())
            .collect();
        drop(probes);

        // Try each SSID as a potential match
        for ssid in client_ssids {
            correlate_hidden_ssid(bssid, &ssid, "client_data_correlation");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Stand-in store entry whose last_seen is just the stored timestamp string.
    struct Seen(String);
    impl LastSeen for Seen {
        fn last_seen(&self) -> &str {
            &self.0
        }
    }

    // [RF-1] The eviction helper must bound the map and drop the oldest entry.
    #[test]
    fn evict_oldest_if_full_bounds_and_drops_oldest() {
        let mut map: HashMap<String, Seen> = HashMap::new();

        // Fill to max with increasing timestamps: key "k0".."k2" -> t0..t2.
        for i in 0..3 {
            let k = format!("k{i}");
            evict_oldest_if_full(&mut map, 3, &k);
            map.insert(k, Seen(format!("2026-12-01T00:00:0{i}+00:00")));
        }
        assert_eq!(map.len(), 3);

        // Inserting a NEW key at capacity evicts the oldest ("k0").
        evict_oldest_if_full(&mut map, 3, "k9");
        map.insert(
            "k9".to_string(),
            Seen("2026-12-01T00:00:09+00:00".to_string()),
        );
        assert_eq!(map.len(), 3);
        assert!(!map.contains_key("k0"), "oldest entry should be evicted");
        assert!(map.contains_key("k9"));

        // Updating an EXISTING key at capacity does NOT evict (no growth).
        evict_oldest_if_full(&mut map, 3, "k9");
        assert_eq!(map.len(), 3);
        assert!(map.contains_key("k1"));
    }

    #[test]
    fn evict_oldest_if_full_noop_below_max() {
        let mut map: HashMap<String, Seen> = HashMap::new();
        map.insert(
            "a".to_string(),
            Seen("2026-12-01T00:00:00+00:00".to_string()),
        );
        evict_oldest_if_full(&mut map, 8, "b");
        assert_eq!(map.len(), 1, "no eviction while below max");
    }
}
