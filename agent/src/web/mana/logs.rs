//! [P4.1] MANA log + handshake-download endpoints and their parsing helpers.
//! Split out of the former monolithic mana.rs.

use super::*;

fn empty_logs_response(interface: &str) -> ManaLogsResponse {
    let _ = interface;
    ManaLogsResponse {
        probed_ssids: Vec::new(),
        connected_clients: Vec::new(),
        ssid_probe_log: Vec::new(),
        handshakes: Vec::new(),
        handshakes_count: 0,
        handshake_file: None,
        handshake_file_size: None,
        eap_credentials: Vec::new(),
        raw_credentials: Vec::new(),
        raw_credentials_count: 0,
        raw_credentials_truncated: false,
        credentials_file: None,
    }
}

pub async fn get_mana_logs(
    Path(interface): Path<String>,
) -> Result<Json<ManaLogsResponse>, StatusCode> {
    // [A2] Validate interface name from path parameter
    if !crate::web::common::is_valid_interface_name(&interface) {
        return Ok(Json(empty_logs_response(&interface)));
    }

    // [A1] Build the SSID probe log directly from the event log so we can
    // surface timestamps + per-client MAC, then derive the deduplicated
    // `probed_ssids` list from the same source for back-compat.
    let ssid_probe_log: Vec<SsidProbeLogEntry> = EVENT_LOG
        .lock()
        .ok()
        .and_then(|logs| logs.get(&interface).cloned())
        .unwrap_or_default()
        .into_iter()
        .filter(|e| e.event_type == "karma_probe_resp")
        .filter_map(|e| {
            // event message format: "Spoofed '<SSID>' for <MAC>"
            let rest = e.message.strip_prefix("Spoofed '")?;
            let sep = rest.find("' for ")?;
            let ssid = rest[..sep].to_string();
            let client_mac = rest[sep + 6..].trim().to_uppercase();
            Some(SsidProbeLogEntry {
                timestamp: e.timestamp,
                ssid,
                client_mac,
            })
        })
        .collect();

    let probed_ssids: Vec<String> = ssid_probe_log
        .iter()
        .map(|e| e.ssid.clone())
        .collect::<std::collections::HashSet<String>>()
        .into_iter()
        .collect();

    let connected_clients = get_mana_clients(&interface);

    // [A1] Reuse the captured-data parser used by get_mana_status so the logs
    // endpoint reflects the exact same handshake list and EAP credentials.
    let captured = status::get_captured_data(&interface);

    // [A1] Read raw mana_creds.txt lines (legacy plain-text format), capped.
    let creds_file = format!("{}/mana_creds.txt", WORK_DIR);
    let (raw_credentials, raw_credentials_count, raw_credentials_truncated) =
        read_raw_creds(&creds_file);

    let handshake_file_size = captured
        .handshake_file
        .as_ref()
        .and_then(|p| std::fs::metadata(p).ok())
        .map(|m| m.len());

    Ok(Json(ManaLogsResponse {
        probed_ssids,
        connected_clients,
        ssid_probe_log,
        handshakes: captured.handshakes,
        handshakes_count: captured.handshakes_captured,
        handshake_file: captured.handshake_file,
        handshake_file_size,
        eap_credentials: captured.eap_credentials,
        raw_credentials,
        raw_credentials_count,
        raw_credentials_truncated,
        credentials_file: if raw_credentials_count > 0 {
            Some(creds_file)
        } else {
            None
        },
    }))
}

fn normalize_mac(s: &str) -> String {
    s.to_lowercase()
        .chars()
        .filter(|c| c.is_ascii_hexdigit())
        .collect()
}

pub async fn download_handshake_file(
    Path(interface): Path<String>,
    Query(q): Query<DownloadHandshakesQuery>,
) -> Result<impl IntoResponse, StatusCode> {
    use std::fs;

    if !crate::web::common::is_valid_interface_name(&interface) {
        return Err(StatusCode::BAD_REQUEST);
    }

    let path = format!("{}/mana_wpa.hccapx", WORK_DIR);
    let content = fs::read_to_string(&path).map_err(|_| StatusCode::NOT_FOUND)?;

    let bssid_norm = q
        .bssid
        .as_deref()
        .map(normalize_mac)
        .filter(|s| !s.is_empty());
    let client_norm = q
        .client_mac
        .as_deref()
        .map(normalize_mac)
        .filter(|s| !s.is_empty());
    let filtering = bssid_norm.is_some() || client_norm.is_some();

    let mut body = if filtering {
        content
            .lines()
            .filter(|raw| {
                let line = raw.trim();
                if line.is_empty() {
                    return false;
                }
                let parts: Vec<&str> = line.split('*').collect();
                if parts.len() < 6 || parts[0] != "WPA" {
                    return false;
                }
                let line_bssid = parts[3].to_lowercase();
                let line_client = parts[4].to_lowercase();
                let bssid_match = bssid_norm.as_deref().is_none_or(|b| line_bssid == b);
                let client_match = client_norm.as_deref().is_none_or(|c| line_client == c);
                bssid_match && client_match
            })
            .collect::<Vec<_>>()
            .join("\n")
    } else {
        content
    };

    if body.is_empty() {
        return Err(StatusCode::NOT_FOUND);
    }
    if !body.ends_with('\n') {
        body.push('\n');
    }

    // Build a forensic-friendly filename: include filter context when present
    // so an analyst can tell two downloads apart on disk.
    let filename = match (&bssid_norm, &client_norm) {
        (Some(b), Some(c)) => format!("mana_wpa_{}_{}.hc22000", b, c),
        (Some(b), None) => format!("mana_wpa_{}.hc22000", b),
        (None, Some(c)) => format!("mana_wpa_sta_{}.hc22000", c),
        (None, None) => "mana_wpa.hc22000".to_string(),
    };
    let content_disposition = format!("attachment; filename=\"{}\"", filename);

    Ok((
        [
            (CONTENT_TYPE, "application/octet-stream".to_string()),
            (CONTENT_DISPOSITION, content_disposition),
        ],
        body.into_bytes(),
    ))
}

// [A1] Read mana_creds.txt and return (lines, total_count, was_truncated).
// Caps the returned slice at MAX_RAW_CRED_LINES (most recent first).
fn read_raw_creds(path: &str) -> (Vec<String>, u32, bool) {
    use std::fs;
    use std::path::Path as StdPath;

    if !StdPath::new(path).exists() {
        return (Vec::new(), 0, false);
    }
    match fs::read_to_string(path) {
        Ok(content) => {
            let all: Vec<String> = content
                .lines()
                .filter(|l| !l.trim().is_empty())
                .map(|l| l.to_string())
                .collect();
            let total = all.len() as u32;
            let truncated = all.len() > MAX_RAW_CRED_LINES;
            // Return the most recent N lines, preserving order
            let lines = if truncated {
                all[all.len() - MAX_RAW_CRED_LINES..].to_vec()
            } else {
                all
            };
            (lines, total, truncated)
        }
        Err(_) => (Vec::new(), 0, false),
    }
}

fn get_mana_clients(interface: &str) -> Vec<ManaLogEntry> {
    use std::process::Command;

    let mut clients = Vec::new();

    let output = Command::new("iw")
        .args(["dev", interface, "station", "dump"])
        .output();

    if let Ok(output) = output {
        let stdout = String::from_utf8_lossy(&output.stdout);
        // [A4] Compute timestamp once; clone only when needed inside loop
        let now = chrono::Utc::now().to_rfc3339();

        for line in stdout.lines() {
            if line.starts_with("Station ") {
                let parts: Vec<&str> = line.split_whitespace().collect();
                if parts.len() >= 2 {
                    clients.push(ManaLogEntry {
                        ssid: "Connected".to_string(),
                        client_mac: parts[1].to_uppercase(),
                        timestamp: now.clone(),
                    });
                }
            }
        }
    }

    clients
}
