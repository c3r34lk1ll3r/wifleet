use axum::{Json, extract::Path, http::StatusCode};
use serde::Deserialize;

use crate::beacon::store::{HANDSHAKES, PROBE_REQUESTS, STATIONS, lock_or_recover};
use crate::db;
use crate::rogue::ROGUE_ALERTS;

pub async fn delete_all_access_points() -> StatusCode {
    let mut stations = lock_or_recover(&STATIONS);
    if stations.is_empty() {
        return StatusCode::NO_CONTENT;
    }
    let keys: Vec<String> = stations.keys().cloned().collect();
    for key in &keys {
        db::delete_station(key);
    }
    stations.clear();
    StatusCode::NO_CONTENT
}

#[derive(Deserialize)]
pub struct BulkDeleteRequest {
    pub bssids: Vec<String>,
}

pub async fn bulk_delete_access_points(Json(payload): Json<BulkDeleteRequest>) -> StatusCode {
    let mut stations = lock_or_recover(&STATIONS);
    let mut deleted = 0;
    for bssid in &payload.bssids {
        let keys: Vec<String> = stations
            .iter()
            .filter(|(_, s)| s.bssid.eq_ignore_ascii_case(bssid))
            .map(|(k, _)| k.clone())
            .collect();
        for key in &keys {
            stations.remove(key);
            db::delete_station(key);
            deleted += 1;
        }
    }
    if deleted > 0 {
        StatusCode::NO_CONTENT
    } else {
        StatusCode::NOT_FOUND
    }
}

pub async fn delete_access_point(Path(bssid): Path<String>) -> StatusCode {
    let mut stations = lock_or_recover(&STATIONS);
    let keys: Vec<String> = stations
        .iter()
        .filter(|(_, s)| s.bssid.eq_ignore_ascii_case(&bssid))
        .map(|(k, _)| k.clone())
        .collect();

    if keys.is_empty() {
        return StatusCode::NOT_FOUND;
    }

    for key in &keys {
        stations.remove(key);
        db::delete_station(key);
    }

    StatusCode::NO_CONTENT
}

pub async fn delete_client(Path(mac): Path<String>) -> StatusCode {
    let mut probes = lock_or_recover(&PROBE_REQUESTS);
    let keys: Vec<String> = probes
        .iter()
        .filter(|(_, p)| p.client_mac.eq_ignore_ascii_case(&mac))
        .map(|(k, _)| k.clone())
        .collect();

    if keys.is_empty() {
        drop(probes);
        // Also check connected_clients in stations
        let mut stations = lock_or_recover(&STATIONS);
        let mut found = false;
        for station in stations.values_mut() {
            let before = station.connected_clients.len();
            station
                .connected_clients
                .retain(|c| !c.mac_address.eq_ignore_ascii_case(&mac));
            if station.connected_clients.len() < before {
                found = true;
            }
        }
        return if found {
            StatusCode::NO_CONTENT
        } else {
            StatusCode::NOT_FOUND
        };
    }

    for key in &keys {
        probes.remove(key);
    }
    drop(probes);

    // Also remove from connected_clients in stations
    let mut stations = lock_or_recover(&STATIONS);
    for station in stations.values_mut() {
        station
            .connected_clients
            .retain(|c| !c.mac_address.eq_ignore_ascii_case(&mac));
    }

    StatusCode::NO_CONTENT
}

pub async fn delete_all_clients() -> StatusCode {
    lock_or_recover(&PROBE_REQUESTS).clear();
    let mut stations = lock_or_recover(&STATIONS);
    for station in stations.values_mut() {
        station.connected_clients.clear();
    }
    StatusCode::NO_CONTENT
}

#[derive(Deserialize)]
pub struct BulkDeleteClientsRequest {
    pub macs: Vec<String>,
}

pub async fn bulk_delete_clients(Json(payload): Json<BulkDeleteClientsRequest>) -> StatusCode {
    let mut deleted = 0usize;

    let mut probes = lock_or_recover(&PROBE_REQUESTS);
    for mac in &payload.macs {
        let keys: Vec<String> = probes
            .iter()
            .filter(|(_, p)| p.client_mac.eq_ignore_ascii_case(mac))
            .map(|(k, _)| k.clone())
            .collect();
        for key in &keys {
            probes.remove(key);
            deleted += 1;
        }
    }
    drop(probes);

    let mut stations = lock_or_recover(&STATIONS);
    for station in stations.values_mut() {
        let before = station.connected_clients.len();
        station.connected_clients.retain(|c| {
            !payload
                .macs
                .iter()
                .any(|mac| c.mac_address.eq_ignore_ascii_case(mac))
        });
        deleted += before - station.connected_clients.len();
    }

    if deleted > 0 {
        StatusCode::NO_CONTENT
    } else {
        StatusCode::NOT_FOUND
    }
}

pub async fn delete_handshake(Path(id): Path<String>) -> StatusCode {
    let mut handshakes = lock_or_recover(&HANDSHAKES);
    let entry = handshakes
        .iter()
        .find(|(_, hs)| hs.id == id)
        .map(|(k, hs)| (k.clone(), hs.file_path.clone()));

    match entry {
        Some((key, file_path)) => {
            handshakes.remove(&key);
            drop(handshakes);
            // Delete pcap file
            let _ = std::fs::remove_file(&file_path);
            db::delete_handshake(&id);
            StatusCode::NO_CONTENT
        }
        None => StatusCode::NOT_FOUND,
    }
}

pub async fn delete_rogue_alert(Path(id): Path<String>) -> StatusCode {
    let alerts = lock_or_recover(&ROGUE_ALERTS);
    let has_entry = alerts.iter().any(|a| a.id == id);
    if !has_entry {
        return StatusCode::NOT_FOUND;
    }
    drop(alerts);
    if !db::delete_alert(&id) {
        return StatusCode::INTERNAL_SERVER_ERROR;
    }
    lock_or_recover(&ROGUE_ALERTS).retain(|a| a.id != id);
    StatusCode::NO_CONTENT
}
