//! [P4.1] MANA status reporting + captured-data assembly + client-history
//! persistence. Split out of the former monolithic mana.rs.

use super::*;

/// [A5] Merge the freshly-sampled `current` clients into `history`, returning
/// the updated history and whether anything actually changed. Pure and
/// deterministic: the "now" timestamp for freshly-disconnected clients is
/// passed in rather than read from the clock. Mirrors the previous in-place
/// merge exactly (update existing by MAC; push new clients; mark absent
/// previously-connected clients as disconnected), but reports `changed` so the
/// caller can skip rewriting the file when nothing moved.
fn merge_client_history(
    mut history: Vec<ManaClientInfo>,
    current: &[ManaClientInfo],
    now: &str,
) -> (Vec<ManaClientInfo>, bool) {
    let mut changed = false;

    for client in current {
        if let Some(existing) = history
            .iter_mut()
            .find(|c| c.mac_address == client.mac_address)
        {
            if existing.signal_strength != client.signal_strength {
                existing.signal_strength = client.signal_strength;
                changed = true;
            }
            if existing.rx_bytes != client.rx_bytes {
                existing.rx_bytes = client.rx_bytes;
                changed = true;
            }
            if existing.tx_bytes != client.tx_bytes {
                existing.tx_bytes = client.tx_bytes;
                changed = true;
            }
            if existing.rx_packets != client.rx_packets {
                existing.rx_packets = client.rx_packets;
                changed = true;
            }
            if existing.tx_packets != client.tx_packets {
                existing.tx_packets = client.tx_packets;
                changed = true;
            }
            if existing.inactive_time != client.inactive_time {
                existing.inactive_time = client.inactive_time;
                changed = true;
            }
            if !existing.is_connected {
                existing.is_connected = true;
                changed = true;
            }
            if existing.disconnected_time.is_some() {
                existing.disconnected_time = None;
                changed = true;
            }
            // [D30] Only overwrite attempted_ssid when the new sample has one —
            // a temporarily missing Karma map lookup shouldn't erase history.
            if client.attempted_ssid.is_some() && existing.attempted_ssid != client.attempted_ssid {
                existing.attempted_ssid = client.attempted_ssid.clone();
                changed = true;
            }
        } else {
            history.push(client.clone());
            changed = true;
        }
    }

    // [A4] Use &str references instead of cloning Strings for MAC comparison
    let current_macs: Vec<&str> = current.iter().map(|c| c.mac_address.as_str()).collect();
    for hist_client in history.iter_mut() {
        if !current_macs.contains(&hist_client.mac_address.as_str()) && hist_client.is_connected {
            hist_client.is_connected = false;
            hist_client.disconnected_time = Some(now.to_string());
            changed = true;
        }
    }

    (history, changed)
}

fn save_clients_to_history(interface: &str, clients: &[ManaClientInfo]) {
    use chrono::Utc;
    use std::fs;

    let history_file = format!("{}/clients_history_{}.json", WORK_DIR, interface);

    // [A11] Log parse error before falling back to empty — corrupted JSON shouldn't go unnoticed
    let history: Vec<ManaClientInfo> = if let Ok(content) = fs::read_to_string(&history_file) {
        match serde_json::from_str(&content) {
            Ok(h) => h,
            Err(e) => {
                tracing::warn!(
                    "Corrupted client history file {}: {} — resetting to empty",
                    history_file,
                    e
                );
                Vec::new()
            }
        }
    } else {
        Vec::new()
    };

    let now = Utc::now().to_rfc3339();
    let (history, changed) = merge_client_history(history, clients, &now);

    // [A5] Only rewrite the file when the merge actually changed something —
    // avoids a disk write on every poll when clients are idle.
    if !changed {
        return;
    }

    if let Ok(json) = serde_json::to_string_pretty(&history) {
        let temp_path = format!("{}.tmp.{}", history_file, std::process::id());
        if fs::write(&temp_path, &json).is_ok() {
            // [A3] Log error on atomic rename failure
            if let Err(e) = fs::rename(&temp_path, &history_file) {
                tracing::warn!(
                    "Failed to rename history temp file to {}: {}",
                    history_file,
                    e
                );
            }
        }
    }
}

fn load_historical_clients(interface: &str) -> Vec<ManaClientInfo> {
    use std::fs;

    let history_file = format!("{}/clients_history_{}.json", WORK_DIR, interface);

    // [A11] Log parse error before falling back to empty
    if let Ok(content) = fs::read_to_string(&history_file) {
        match serde_json::from_str(&content) {
            Ok(h) => h,
            Err(e) => {
                tracing::warn!(
                    "Corrupted client history file {}: {} — returning empty",
                    history_file,
                    e
                );
                Vec::new()
            }
        }
    } else {
        Vec::new()
    }
}

pub(super) fn get_captured_data(interface: &str) -> ManaCapturedData {
    use std::fs;
    use std::path::Path;

    // [A1] Parse captured handshakes from the hashcat 22000 hashline file
    // (`mana_wpa.hccapx`). The file is `*`-separated WITHOUT a leading tabbed
    // column; the previous parser tried `split('\t').nth(1)` and silently
    // produced an empty list. Format:
    //   WPA*<TYPE>*<PMKID-or-MIC>*<MAC_AP>*<MAC_STA>*<ESSID_HEX>*<ANONCE>*<EAPOL>*<MSGPAIR>
    // <TYPE>: 01 = PMKID, 02 = EAPOL (4-way), 03 = both
    let handshake_file = format!("{}/mana_wpa.hccapx", WORK_DIR);
    let mut handshakes: Vec<CapturedHandshake> = Vec::new();
    let mut seen: std::collections::HashSet<(String, String, String, String)> =
        std::collections::HashSet::new();

    if Path::new(&handshake_file).exists()
        && let Ok(content) = fs::read_to_string(&handshake_file)
    {
        for raw in content.lines() {
            let line = raw.trim();
            if line.is_empty() {
                continue;
            }

            let parts: Vec<&str> = line.split('*').collect();
            if parts.len() < 6 || parts[0] != "WPA" {
                continue;
            }

            let bssid_str = eap::format_mac_from_hex(parts[3]);
            let client_mac = eap::format_mac_from_hex(parts[4]);
            let ssid_str = eap::hex_to_ascii(parts[5]);

            let message_pair = match parts[1] {
                "01" => "PMKID",
                "02" => "WPA/WPA2 EAPOL (4-way handshake)",
                "03" => "WPA/WPA2 EAPOL + PMKID",
                _ => "WPA/WPA2",
            }
            .to_string();

            // Dedupe by (bssid, client, ssid, type) — the karma_wpaout file
            // grows with multiple captures per session for the same pair.
            let key = (
                bssid_str.clone(),
                client_mac.clone(),
                ssid_str.clone(),
                message_pair.clone(),
            );
            if !seen.insert(key) {
                continue;
            }

            handshakes.push(CapturedHandshake {
                bssid: bssid_str,
                client_mac,
                ssid: ssid_str,
                message_pair,
            });
        }
    }

    let handshakes_captured = handshakes.len() as u32;

    // Check for old-style captured credentials (mana_creds.txt)
    let creds_file = format!("{}/mana_creds.txt", WORK_DIR);
    let credentials_captured = if Path::new(&creds_file).exists() {
        fs::read_to_string(&creds_file)
            .map(|content| content.lines().filter(|l| !l.trim().is_empty()).count() as u32)
            .unwrap_or(0)
    } else {
        0
    };

    // Parse EAP credentials from karma_eap_cred_file
    let eap_cred_file = format!("{}/karma_creds_{}.log", WORK_DIR, interface);
    let mut eap_credentials = eap::parse_eap_credentials(&eap_cred_file);
    // Enrich with client MAC from event log (ctrl events have sa= but the cred file may not)
    if let Ok(logs) = EVENT_LOG.lock()
        && let Some(events) = logs.get(interface)
    {
        let mut identity_mac: std::collections::HashMap<String, String> =
            std::collections::HashMap::new();
        for event in events {
            if event.event_type == "eap_credential" {
                // message: "EAP credential captured from AA:BB:CC:DD:EE:FF"
                // details: "EAP-GTC identity=user ..."
                let mac = event
                    .message
                    .strip_prefix("EAP credential captured from ")
                    .unwrap_or("")
                    .to_string();
                if !mac.is_empty()
                    && let Some(ref details) = event.details
                    && let Some(id_start) = details.find("identity=")
                {
                    let rest = &details[id_start + 9..];
                    let id = rest.split_whitespace().next().unwrap_or("").to_string();
                    if !id.is_empty() {
                        identity_mac.insert(id, mac);
                    }
                }
            } else if event.event_type == "eap_identity" {
                // message: "EAP identity 'user' from AA:BB:CC:DD:EE:FF"
                if let Some(rest) = event.message.strip_prefix("EAP identity '")
                    && let Some(sep) = rest.find("' from ")
                {
                    let id = rest[..sep].to_string();
                    let mac = rest[sep + 7..].to_string();
                    if !id.is_empty() && !mac.is_empty() {
                        identity_mac.insert(id, mac);
                    }
                }
            }
        }
        for cred in &mut eap_credentials {
            if cred.client_mac.is_empty()
                && let Some(mac) = identity_mac.get(&cred.identity)
            {
                cred.client_mac = mac.clone();
            }
        }
    }

    // Merge identity-only entries with credential entries for the same identity.
    // If an identity has both an EAP-Identity row and a credential row (e.g. EAP-GTC),
    // keep only the credential row.
    {
        let identities_with_creds: std::collections::HashSet<String> = eap_credentials
            .iter()
            .filter(|c| c.method != "EAP-Identity")
            .map(|c| c.identity.clone())
            .collect();
        eap_credentials
            .retain(|c| c.method != "EAP-Identity" || !identities_with_creds.contains(&c.identity));
    }

    let eap_cred_count = eap_credentials.len() as u32;

    // Read probed SSIDs from event log (karma_probe_resp events)
    let probed_ssids: Vec<String> = EVENT_LOG
        .lock()
        .ok()
        .and_then(|logs| logs.get(interface).cloned())
        .unwrap_or_default()
        .into_iter()
        .filter(|e| e.event_type == "karma_probe_resp")
        .filter_map(|e| {
            // message format: "Spoofed 'SSID' for MAC"
            e.message
                .strip_prefix("Spoofed '")
                .and_then(|rest| rest.find("' for ").map(|i| rest[..i].to_string()))
        })
        .collect::<std::collections::HashSet<String>>()
        .into_iter()
        .collect();

    ManaCapturedData {
        handshakes_captured,
        handshake_file: if handshakes_captured > 0 {
            Some(handshake_file)
        } else {
            None
        },
        handshakes,
        credentials_captured: credentials_captured + eap_cred_count,
        credentials_file: if credentials_captured > 0 {
            Some(creds_file)
        } else {
            None
        },
        probed_ssids,
        eap_credentials,
    }
}

pub async fn ping_hostapd(Path(interface): Path<String>) -> Json<PingResponse> {
    // [A2] Validate interface name from path parameter
    if !crate::web::common::is_valid_interface_name(&interface) {
        return Json(PingResponse {
            alive: false,
            interface,
        });
    }

    let alive = match HostapdCtrl::connect(&interface).await {
        Ok(ctrl) => {
            let result = ctrl.ping().await;
            tracing::debug!("[{}] ping_hostapd endpoint → {:?}", interface, result);
            result.unwrap_or(false)
        }
        Err(e) => {
            tracing::debug!("[{}] ping_hostapd connect failed: {}", interface, e);
            false
        }
    };
    Json(PingResponse { alive, interface })
}

pub async fn clear_historical_clients(
    Json(payload): Json<ClearDataRequest>,
) -> Json<serde_json::Value> {
    // [A2] Validate interface name
    if !crate::web::common::is_valid_interface_name(&payload.interface) {
        return Json(serde_json::json!({ "success": false, "message": "Invalid interface name" }));
    }
    let history_file = format!("{}/clients_history_{}.json", WORK_DIR, payload.interface);
    if std::path::Path::new(&history_file).exists() {
        // [A3] Log error on file removal failure
        if let Err(e) = std::fs::remove_file(&history_file) {
            tracing::warn!("Failed to remove history file {}: {}", history_file, e);
        }
    }
    push_event_log(
        &payload.interface,
        "system",
        "Historical clients cleared",
        None,
    );
    Json(serde_json::json!({ "success": true }))
}

pub async fn get_mana_status(Path(interface): Path<String>) -> Json<ManaStatusResponse> {
    use crate::notifications;
    use std::fs;

    // [A2] Validate interface name from path parameter
    if !crate::web::common::is_valid_interface_name(&interface) {
        return Json(ManaStatusResponse {
            running: false,
            state: "ERROR".to_string(),
            interface,
            ssid: None,
            bssid: None,
            channel: None,
            frequency: None,
            security: "unknown".to_string(),
            karma_enabled: false,
            loud_mode: false,
            karma_loud_interval: None,
            karma_ssid_list: Vec::new(),
            karma_ssid_count: 0,
            eap_enabled: false,
            num_sta_associated: 0,
            num_sta_authenticated: 0,
            connected_clients: Vec::new(),
            client_count: 0,
            historical_clients: Vec::new(),
            total_clients_seen: 0,
            captured_data: ManaCapturedData {
                handshakes_captured: 0,
                handshake_file: None,
                handshakes: Vec::new(),
                credentials_captured: 0,
                credentials_file: None,
                probed_ssids: Vec::new(),
                eap_credentials: Vec::new(),
            },
            event_log: Vec::new(),
            wps_status: None,
        });
    }

    // Use PING to check if hostapd is alive
    let mut running = false;
    let mut state = "STOPPED".to_string();
    let mut ssid: Option<String> = None;
    let mut channel: Option<u8> = None;
    let mut frequency: Option<u32> = None;
    let mut bssid: Option<String> = None;
    let mut security = "open".to_string();
    let mut karma_enabled = false;
    let mut loud_mode = false;
    let mut karma_loud_interval: Option<u32> = None;
    let mut karma_ssid_count: u32 = 0;
    let mut eap_enabled = false;
    let mut num_sta_associated: u32 = 0;
    let mut num_sta_authenticated: u32 = 0;
    let mut connected_clients: Vec<ManaClientInfo> = Vec::new();

    match HostapdCtrl::connect(&interface).await {
        Ok(ctrl) => {
            tracing::debug!("[{}] HostapdCtrl::connect OK", interface);

            match ctrl.ping().await {
                Ok(true) => {
                    tracing::debug!("[{}] PING → PONG OK", interface);
                    running = true;
                    state = "ENABLED".to_string();

                    // Get STATUS
                    match ctrl.status().await {
                        Ok(status) => {
                            tracing::debug!(
                                "[{}] STATUS → state={} ssid={} bssid={} ch={} freq={} assoc={} auth={}",
                                interface,
                                status.state,
                                status.ssid,
                                status.bssid,
                                status.channel,
                                status.freq,
                                status.num_sta_associated,
                                status.num_sta_authenticated
                            );
                            state = status.state.clone();
                            ssid = Some(status.ssid.clone()).filter(|s| !s.is_empty());
                            channel = if status.channel > 0 {
                                Some(status.channel)
                            } else {
                                None
                            };
                            frequency = if status.freq > 0 {
                                Some(status.freq)
                            } else {
                                None
                            };
                            bssid = Some(status.bssid.clone()).filter(|s| !s.is_empty());
                            num_sta_associated = status.num_sta_associated;
                            num_sta_authenticated = status.num_sta_authenticated;
                        }
                        Err(e) => tracing::error!("[{}] STATUS failed: {}", interface, e),
                    }

                    // Get GET_CONFIG for security info. hostapd's runtime reply
                    // emits `key_mgmt=...` (the config-file directive name is
                    // `wpa_key_mgmt`, but the control-iface output strips the
                    // prefix). Try both for fork compatibility.
                    match ctrl.get_config().await {
                        Ok(config) => {
                            // Don't log the parsed config map — it can contain
                            // passphrases/keys. Log only how many keys came back.
                            tracing::debug!("[{}] GET_CONFIG → {} keys", interface, config.len());
                            let key_mgmt = config
                                .get("key_mgmt")
                                .or_else(|| config.get("wpa_key_mgmt"));
                            if let Some(km) = key_mgmt {
                                let km_upper = km.to_uppercase();
                                security = if km_upper.contains("EAP") {
                                    eap_enabled = true;
                                    "wpa-eap".to_string()
                                } else if km_upper.contains("SAE") {
                                    "wpa3".to_string()
                                } else if km_upper.contains("PSK") {
                                    match config.get("wpa").map(|v| v.as_str()) {
                                        Some("1") => "wpa".to_string(),
                                        _ => "wpa2".to_string(),
                                    }
                                } else {
                                    "open".to_string()
                                };
                            } else if config.get("wpa").map(|v| v.as_str()) == Some("0") {
                                security = "open".to_string();
                            }
                        }
                        Err(e) => tracing::error!("[{}] GET_CONFIG failed: {}", interface, e),
                    }

                    // Get KARMA_STATUS
                    match ctrl.karma_status().await {
                        Ok(karma_st) => {
                            tracing::debug!(
                                "[{}] KARMA_STATUS → enabled={} loud={} interval={}",
                                interface,
                                karma_st.karma_enabled,
                                karma_st.karma_loud,
                                karma_st.karma_loud_interval
                            );
                            karma_enabled = karma_st.karma_enabled;
                            loud_mode = karma_st.karma_loud;
                            karma_loud_interval = Some(karma_st.karma_loud_interval);
                            karma_ssid_count = karma_st.karma_ssid_count;
                        }
                        Err(e) => {
                            tracing::error!("[{}] KARMA_STATUS failed: {}", interface, e)
                        }
                    }

                    // Get connected clients via STA-FIRST/STA-NEXT
                    match ctrl.all_sta().await {
                        Ok(stations) => {
                            tracing::debug!(
                                "[{}] STA-FIRST/STA-NEXT returned {} stations",
                                interface,
                                stations.len()
                            );
                            for sta in stations {
                                let vendor = crate::oui::lookup_manufacturer(&sta.mac_address)
                                    .unwrap_or_else(|| "Unknown".to_string());
                                // [D30] Decorate with the SSID the client sent
                                // in its Association Request (via KARMA-ASSOC).
                                let attempted_ssid =
                                    get_karma_assoc_ssid(&interface, &sta.mac_address);
                                connected_clients.push(ManaClientInfo {
                                    mac_address: sta.mac_address,
                                    signal_strength: sta.signal as i8,
                                    connected_time: if sta.connected_time > 0 {
                                        format!("{}s", sta.connected_time)
                                    } else {
                                        chrono::Utc::now().to_rfc3339()
                                    },
                                    disconnected_time: None,
                                    inactive_time: (sta.inactive_msec / 1000) as u32,
                                    rx_bytes: sta.rx_bytes,
                                    tx_bytes: sta.tx_bytes,
                                    rx_packets: sta.rx_packets as u32,
                                    tx_packets: sta.tx_packets as u32,
                                    vendor,
                                    is_connected: true,
                                    attempted_ssid,
                                });
                            }
                        }
                        Err(e) => {
                            tracing::error!("[{}] STA iteration failed: {}", interface, e)
                        }
                    }
                }
                Ok(false) => {
                    tracing::error!("[{}] PING returned non-PONG response", interface)
                }
                Err(e) => tracing::error!("[{}] PING failed: {}", interface, e),
            }
        }
        Err(e) => tracing::error!("[{}] HostapdCtrl::connect FAILED: {}", interface, e),
    }

    // If not running, load historical data
    if !running {
        let historical_clients = load_historical_clients(&interface);
        let total_clients = historical_clients.len() as u32;
        let captured_data = get_captured_data(&interface);
        let event_log = EVENT_LOG
            .lock()
            .ok()
            .and_then(|logs| logs.get(&interface).cloned())
            .unwrap_or_default();

        return Json(ManaStatusResponse {
            running: false,
            state: "STOPPED".to_string(),
            interface: interface.clone(),
            ssid: None,
            bssid: None,
            channel: None,
            frequency: None,
            security: "unknown".to_string(),
            karma_enabled: false,
            loud_mode: false,
            karma_loud_interval: None,
            karma_ssid_list: Vec::new(),
            karma_ssid_count: 0,
            eap_enabled: false,
            num_sta_associated: 0,
            num_sta_authenticated: 0,
            connected_clients: Vec::new(),
            client_count: 0,
            historical_clients,
            total_clients_seen: total_clients,
            captured_data,
            event_log,
            wps_status: None,
        });
    }

    // Check for new clients and send notifications
    // [A4] Use &str references instead of cloning Strings for MAC comparison
    let previous_clients = load_historical_clients(&interface);
    let previous_macs: Vec<&str> = previous_clients
        .iter()
        .map(|c| c.mac_address.as_str())
        .collect();

    for client in &connected_clients {
        if !previous_macs.contains(&client.mac_address.as_str()) {
            notifications::notify_rogue_ap_client_connected(
                interface.clone(),
                client.mac_address.clone(),
                client.signal_strength,
                client.connected_time.clone(),
            );
        }
    }

    save_clients_to_history(&interface, &connected_clients);

    // [A4] Use &str references instead of cloning Strings for filtering
    let historical_clients = load_historical_clients(&interface);
    let current_macs: Vec<&str> = connected_clients
        .iter()
        .map(|c| c.mac_address.as_str())
        .collect();
    let historical_only: Vec<ManaClientInfo> = historical_clients
        .into_iter()
        .filter(|c| !current_macs.contains(&c.mac_address.as_str()))
        .collect();

    let client_count = connected_clients.len() as u32;
    let total_clients_seen = client_count + historical_only.len() as u32;

    // Read SSID list
    let ssid_list_path = format!("{}/karma_ssid_list_{}.txt", WORK_DIR, interface);
    let karma_ssid_list: Vec<String> = fs::read_to_string(&ssid_list_path)
        .map(|content| {
            content
                .lines()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default();

    let captured_data = get_captured_data(&interface);

    let event_log = EVENT_LOG
        .lock()
        .ok()
        .and_then(|logs| logs.get(&interface).cloned())
        .unwrap_or_default();

    // [A4] Move interface into response instead of cloning — it's the last use
    Json(ManaStatusResponse {
        running,
        state,
        interface,
        ssid,
        bssid,
        channel,
        frequency,
        security,
        karma_enabled,
        loud_mode,
        karma_loud_interval,
        karma_ssid_list,
        karma_ssid_count,
        eap_enabled,
        num_sta_associated,
        num_sta_authenticated,
        connected_clients,
        client_count,
        historical_clients: historical_only,
        total_clients_seen,
        captured_data,
        event_log,
        wps_status: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A connected client with the given MAC; all counters zeroed.
    fn client(mac: &str) -> ManaClientInfo {
        ManaClientInfo {
            mac_address: mac.to_string(),
            signal_strength: -50,
            connected_time: "10s".to_string(),
            disconnected_time: None,
            inactive_time: 0,
            rx_bytes: 0,
            tx_bytes: 0,
            rx_packets: 0,
            tx_packets: 0,
            vendor: "Unknown".to_string(),
            is_connected: true,
            attempted_ssid: None,
        }
    }

    #[test]
    fn merge_adds_new_client() {
        let (history, changed) = merge_client_history(Vec::new(), &[client("AA:BB")], "NOW");
        assert!(changed);
        assert_eq!(history.len(), 1);
        assert!(history[0].is_connected);
    }

    #[test]
    fn merge_identical_resample_is_unchanged() {
        let existing = vec![client("AA:BB")];
        // Resample the same client with identical fields.
        let (history, changed) = merge_client_history(existing, &[client("AA:BB")], "NOW");
        assert!(!changed, "identical resample must not report a change");
        assert_eq!(history.len(), 1);
        assert!(history[0].is_connected);
    }

    #[test]
    fn merge_marks_absent_client_disconnected() {
        let existing = vec![client("AA:BB")];
        // No current clients → the previously-connected one goes offline.
        let (history, changed) = merge_client_history(existing, &[], "2026-12-04T00:00:00+00:00");
        assert!(changed);
        assert_eq!(history.len(), 1);
        assert!(!history[0].is_connected);
        assert_eq!(
            history[0].disconnected_time.as_deref(),
            Some("2026-12-04T00:00:00+00:00")
        );
    }
}
