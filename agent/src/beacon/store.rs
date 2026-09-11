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
