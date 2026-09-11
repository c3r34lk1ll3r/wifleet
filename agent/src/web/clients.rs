use crate::beacon;
use crate::beacon::store::lock_or_recover;
use axum::{Json, extract::Path};
use serde::Serialize;

// ==================== Client Details ====================

#[derive(Serialize)]
pub struct ClientSignalHistory {
    pub timestamp: String,
    pub latitude: f64,
    pub longitude: f64,
    pub signal_strength: i8,
    pub ssid: String,
}

#[derive(Serialize)]
pub struct ClientAssociatedAp {
    pub bssid: String,
    pub ssid: String,
    pub first_seen: String,
    pub last_seen: String,
    pub connection_count: i32,
    pub total_duration: i64,
    pub avg_signal_strength: i8,
    pub data_transmitted: i64,
    pub data_received: i64,
}

#[derive(Serialize)]
pub struct DeviceFingerprint {
    pub manufacturer: String,
}

#[derive(Serialize)]
pub struct ClientDetails {
    pub client_mac: String,
    pub vendor: String,
    pub first_seen: String,
    pub last_seen: String,
    pub total_probes: u32,
    pub unique_ssids: u32,
    pub broadcast_probes: u32,
    pub directed_probes: u32,
    pub avg_signal_strength: i8,
    pub signal_history: Vec<ClientSignalHistory>,
    pub ssids_searched: Vec<String>,
    pub associated_aps: Vec<ClientAssociatedAp>,
    pub device_fingerprint: DeviceFingerprint,
    pub randomized_mac: bool,
    pub privacy_features: Vec<String>,
    pub power_save_mode: bool,
    pub supported_rates: Vec<String>,
    pub capabilities: Vec<String>,
    pub last_connected_ap: String,
    pub total_packets_sent: i64,
    pub total_packets_received: i64,
    pub total_data_transmitted: i64,
    pub total_data_received: i64,
    pub average_session_duration: i64,
    pub roaming_count: i32,
}

#[derive(Serialize)]
pub struct ClientDetailsResponse {
    pub client: Option<ClientDetails>,
    pub error: Option<String>,
}

fn is_randomized_mac(mac: &str) -> bool {
    let parts: Vec<&str> = mac.split(':').collect();
    if parts.is_empty() {
        return false;
    }
    if let Ok(first_byte) = u8::from_str_radix(parts[0], 16) {
        return (first_byte & 0x02) != 0;
    }
    false
}

// ==================== List All Clients ====================

#[derive(Serialize)]
pub struct ClientSummary {
    pub client_mac: String,
    pub vendor: String,
    pub first_seen: String,
    pub last_seen: String,
    pub signal_strength: i8,
    pub associated_aps: Vec<String>,
    pub randomized_mac: bool,
}

#[derive(Serialize)]
pub struct ClientListResponse {
    pub clients: Vec<ClientSummary>,
    pub count: usize,
}

pub async fn get_all_clients() -> Json<ClientListResponse> {
    use std::collections::HashMap;

    let mut clients_map: HashMap<String, ClientSummary> = HashMap::new();

    // 1. Collect clients from probe requests
    let probes = lock_or_recover(&beacon::PROBE_REQUESTS);
    for probe in probes.values() {
        let mac = probe.client_mac.to_uppercase();

        if !clients_map.contains_key(&mac) {
            clients_map.insert(
                mac.clone(),
                ClientSummary {
                    client_mac: mac.clone(),
                    vendor: crate::oui::lookup_manufacturer(&mac)
                        .unwrap_or_else(|| "Unknown".to_string()),
                    first_seen: probe.first_seen.clone(),
                    last_seen: probe.last_seen.clone(),
                    signal_strength: probe.signal_strength,
                    associated_aps: Vec::new(),
                    randomized_mac: is_randomized_mac(&mac),
                },
            );
        }

        if let Some(client) = clients_map.get_mut(&mac) {
            if probe.last_seen > client.last_seen {
                client.last_seen = probe.last_seen.clone();
                client.signal_strength = probe.signal_strength;
            }
            if probe.first_seen < client.first_seen {
                client.first_seen = probe.first_seen.clone();
            }
        }
    }
    drop(probes);

    // 2. Collect clients from connected clients in APs
    let stations = lock_or_recover(&beacon::STATIONS);
    for station in stations.values() {
        for connected_client in &station.connected_clients {
            let mac = connected_client.mac_address.to_uppercase();

            if !clients_map.contains_key(&mac) {
                clients_map.insert(
                    mac.clone(),
                    ClientSummary {
                        client_mac: mac.clone(),
                        vendor: crate::oui::lookup_manufacturer(&mac)
                            .unwrap_or_else(|| "Unknown".to_string()),
                        first_seen: connected_client.first_seen.clone(),
                        last_seen: connected_client.last_seen.clone(),
                        signal_strength: connected_client.signal_strength,
                        associated_aps: vec![station.bssid.clone()],
                        randomized_mac: is_randomized_mac(&mac),
                    },
                );
            }

            if let Some(client) = clients_map.get_mut(&mac) {
                if !client.associated_aps.contains(&station.bssid) {
                    client.associated_aps.push(station.bssid.clone());
                }
                if connected_client.last_seen > client.last_seen {
                    client.last_seen = connected_client.last_seen.clone();
                    client.signal_strength = connected_client.signal_strength;
                }
                if connected_client.first_seen < client.first_seen {
                    client.first_seen = connected_client.first_seen.clone();
                }
            }
        }
    }
    drop(stations);

    let mut clients: Vec<ClientSummary> = clients_map.into_values().collect();
    clients.sort_by(|a, b| b.last_seen.cmp(&a.last_seen));

    let count = clients.len();

    Json(ClientListResponse { clients, count })
}

pub async fn get_client_by_mac(Path(mac): Path<String>) -> Json<ClientDetailsResponse> {
    let mac_upper = mac.to_uppercase();

    let probes = lock_or_recover(&beacon::PROBE_REQUESTS);

    let client_probes: Vec<_> = probes
        .values()
        .filter(|p| p.client_mac.to_uppercase() == mac_upper)
        .collect();

    if client_probes.is_empty() {
        let stations = lock_or_recover(&beacon::STATIONS);
        let mut found_in_ap = false;

        for station in stations.values() {
            for client in &station.connected_clients {
                if client.mac_address.to_uppercase() == mac_upper {
                    found_in_ap = true;
                    break;
                }
            }
            if found_in_ap {
                break;
            }
        }

        if !found_in_ap {
            return Json(ClientDetailsResponse {
                client: None,
                error: Some(format!("Client {} not found", mac)),
            });
        }
    }

    // Aggregate data from probes
    let mut ssids_set: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut signal_sum: i32 = 0;
    let mut signal_count: u32 = 0;
    let mut total_probes: u32 = 0;
    let mut broadcast_probes: u32 = 0;
    let mut directed_probes: u32 = 0;
    let mut first_seen: Option<String> = None;
    let mut last_seen: Option<String> = None;
    let mut signal_history: Vec<ClientSignalHistory> = Vec::new();
    let mut supported_rates_set: std::collections::HashSet<String> =
        std::collections::HashSet::new();
    let mut has_ht = false;
    let mut has_vht = false;

    for probe in &client_probes {
        total_probes += probe.packet_count;

        if probe.ssid.is_empty() || probe.ssid == "Broadcast" {
            broadcast_probes += probe.packet_count;
        } else {
            directed_probes += probe.packet_count;
            ssids_set.insert(probe.ssid.clone());
        }

        signal_sum += probe.signal_strength as i32;
        signal_count += 1;

        if first_seen.is_none() || probe.first_seen < *first_seen.as_ref().unwrap() {
            first_seen = Some(probe.first_seen.clone());
        }
        if last_seen.is_none() || probe.last_seen > *last_seen.as_ref().unwrap() {
            last_seen = Some(probe.last_seen.clone());
        }

        signal_history.push(ClientSignalHistory {
            timestamp: probe.last_seen.clone(),
            latitude: 0.0,
            longitude: 0.0,
            signal_strength: probe.signal_strength,
            ssid: probe.ssid.clone(),
        });

        for rate in &probe.supported_rates {
            supported_rates_set.insert(format!("{}", rate));
        }
        for rate in &probe.extended_supported_rates {
            supported_rates_set.insert(format!("{}", rate));
        }

        if probe.ht_capabilities {
            has_ht = true;
        }
        if probe.vht_capabilities {
            has_vht = true;
        }
    }

    // Get associated APs from stations
    let stations = lock_or_recover(&beacon::STATIONS);
    let mut associated_aps: Vec<ClientAssociatedAp> = Vec::new();

    let mut any_power_save = false;
    for station in stations.values() {
        for client in &station.connected_clients {
            if client.mac_address.to_uppercase() == mac_upper {
                associated_aps.push(ClientAssociatedAp {
                    bssid: station.bssid.clone(),
                    ssid: station.ssid.clone(),
                    first_seen: client.first_seen.clone(),
                    last_seen: client.last_seen.clone(),
                    connection_count: 1,
                    total_duration: client.connected_duration as i64,
                    avg_signal_strength: client.signal_strength,
                    data_transmitted: client.data_transmitted as i64,
                    data_received: client.data_received as i64,
                });

                if client.power_save_mode {
                    any_power_save = true;
                }

                // Add signal history from connected AP associations
                signal_history.push(ClientSignalHistory {
                    timestamp: client.last_seen.clone(),
                    latitude: 0.0,
                    longitude: 0.0,
                    signal_strength: client.signal_strength,
                    ssid: station.ssid.clone(),
                });

                signal_sum += client.signal_strength as i32;
                signal_count += 1;

                if first_seen.is_none() || client.first_seen < *first_seen.as_ref().unwrap() {
                    first_seen = Some(client.first_seen.clone());
                }
                if last_seen.is_none() || client.last_seen > *last_seen.as_ref().unwrap() {
                    last_seen = Some(client.last_seen.clone());
                }
            }
        }
    }

    // Sort signal_history by timestamp
    signal_history.sort_by(|a, b| a.timestamp.cmp(&b.timestamp));

    let avg_signal = if signal_count > 0 {
        (signal_sum / signal_count as i32) as i8
    } else {
        -100
    };

    let mut capabilities = Vec::new();
    if has_ht {
        capabilities.push("HT (802.11n)".to_string());
    }
    if has_vht {
        capabilities.push("VHT (802.11ac)".to_string());
    }

    let randomized = is_randomized_mac(&mac_upper);
    let mut privacy_features = Vec::new();
    if randomized {
        privacy_features.push("MAC_RANDOMIZATION_ENABLED".to_string());
    } else {
        privacy_features.push("MAC_RANDOMIZATION_DISABLED".to_string());
    }

    let last_connected_ap = associated_aps
        .last()
        .map(|ap| ap.bssid.clone())
        .unwrap_or_default();

    let roaming_count = (associated_aps.len() as i32 - 1).max(0);

    // Include SSIDs from associated APs (connected networks)
    for ap in &associated_aps {
        if !ap.ssid.is_empty() {
            ssids_set.insert(ap.ssid.clone());
        }
    }
    let ssids_searched: Vec<String> = ssids_set.into_iter().collect();
    let supported_rates: Vec<String> = supported_rates_set.into_iter().collect();

    let total_data_transmitted: i64 = associated_aps.iter().map(|ap| ap.data_transmitted).sum();
    let total_data_received: i64 = associated_aps.iter().map(|ap| ap.data_received).sum();
    let total_duration: i64 = associated_aps.iter().map(|ap| ap.total_duration).sum();
    let average_session_duration = if !associated_aps.is_empty() {
        total_duration / associated_aps.len() as i64
    } else {
        0
    };

    let client_details = ClientDetails {
        client_mac: mac_upper.clone(),
        vendor: crate::oui::lookup_manufacturer(&mac_upper)
            .unwrap_or_else(|| "Unknown".to_string()),
        first_seen: first_seen.unwrap_or_default(),
        last_seen: last_seen.unwrap_or_default(),
        total_probes,
        unique_ssids: ssids_searched.len() as u32,
        broadcast_probes,
        directed_probes,
        avg_signal_strength: avg_signal,
        signal_history,
        ssids_searched,
        associated_aps,
        device_fingerprint: DeviceFingerprint {
            manufacturer: crate::oui::lookup_manufacturer(&mac_upper)
                .unwrap_or_else(|| "Unknown".to_string()),
        },
        randomized_mac: randomized,
        privacy_features,
        power_save_mode: any_power_save,
        supported_rates,
        capabilities,
        last_connected_ap,
        total_packets_sent: total_probes as i64,
        total_packets_received: 0,
        total_data_transmitted,
        total_data_received,
        average_session_duration,
        roaming_count,
    };

    Json(ClientDetailsResponse {
        client: Some(client_details),
        error: None,
    })
}
