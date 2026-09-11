//! [P4.1] EAP credential parsing + hex decoding helpers for the MANA attack.
//! Split out of the former monolithic mana.rs.

use super::*;

/// Parse EAP credentials from the karma_eap_cred_file log.
/// Actual file format (from hostapd-mana):
///   [epoch] identity=user source=EAP-Identity
///   [epoch] identity=user source=EAP-MSCHAPV2 challenge=aa:bb:... response=cc:dd:...
///   [epoch] identity=user source=EAP-GTC password=plaintext
///
/// All entries with an identity are captured, including identity-only lines
/// (e.g. EAP-SIM/AKA clients that only provide IMSI).
/// Deduplicated by (identity, method, challenge, response).
pub(super) fn parse_eap_credentials(path: &str) -> Vec<EapCredential> {
    use std::collections::HashSet;
    use std::fs;

    let mut creds = Vec::new();
    let mut seen = HashSet::new();

    if let Ok(content) = fs::read_to_string(path) {
        for line in content.lines() {
            let line = line.trim();
            if line.is_empty() {
                continue;
            }

            let mut identity = String::new();
            let mut method = String::new();
            let mut challenge = None;
            let mut response = None;
            let mut password = None;
            let mut client_mac = String::new();

            // [A13] Parse [epoch] timestamp — use None instead of Utc::now() when
            // the epoch is missing or unparseable, to preserve forensic accuracy.
            let timestamp: Option<String> = if line.starts_with('[') {
                line.find(']').and_then(|end| {
                    let epoch_str = &line[1..end];
                    epoch_str.parse::<i64>().ok().and_then(|epoch| {
                        chrono::DateTime::from_timestamp(epoch, 0).map(|dt| dt.to_rfc3339())
                    })
                })
            } else {
                None
            };

            // Parse all key=value tokens
            for token in line.split_whitespace() {
                if let Some(v) = token.strip_prefix("identity=") {
                    identity = v.to_string();
                } else if let Some(v) = token.strip_prefix("source=") {
                    method = v.to_string();
                } else if let Some(v) = token.strip_prefix("method=") {
                    method = v.to_string();
                } else if let Some(v) = token.strip_prefix("password=") {
                    password = Some(v.to_string());
                } else if let Some(v) = token.strip_prefix("sa=") {
                    client_mac = v.to_uppercase();
                } else if let Some(v) = token.strip_prefix("challenge=") {
                    challenge = Some(v.to_string());
                } else if let Some(v) = token.strip_prefix("response=") {
                    response = Some(v.to_string());
                }
            }

            // Must have at least an identity or credential data
            if identity.is_empty() {
                continue;
            }

            // Deduplicate by identity + method + challenge + response
            let dedup_key = format!(
                "{}:{}:{}:{}",
                identity,
                method,
                challenge.as_deref().unwrap_or(""),
                response.as_deref().unwrap_or("")
            );
            if !seen.insert(dedup_key) {
                continue;
            }

            // Build cracking tool command strings from challenge/response
            // Hashcat mode 5500 (NetNTLMv1): user:::LM_resp:NT_resp:challenge
            // LM response is 32 zero bytes (unused in WPA Enterprise)
            let hashcat_cmd = match (&challenge, &response) {
                (Some(c), Some(r)) => {
                    let c_clean = c.replace(':', "");
                    let r_clean = r.replace(':', "");
                    let lm_zeros = "00000000000000000000000000000000";
                    Some(format!(
                        "{}:::{}:{}:{}",
                        identity, lm_zeros, r_clean, c_clean
                    ))
                }
                _ => None,
            };
            creds.push(EapCredential {
                identity,
                method,
                challenge,
                response,
                password,
                hashcat_cmd,
                client_mac,
                timestamp,
            });
        }
    }

    creds
}

pub(super) fn format_mac_from_hex(hex: &str) -> String {
    if hex.len() != 12 {
        return hex.to_string();
    }

    let mut mac = String::new();
    for i in (0..12).step_by(2) {
        if i > 0 {
            mac.push(':');
        }
        mac.push_str(&hex[i..i + 2].to_uppercase());
    }
    mac
}

pub(super) fn hex_to_ascii(hex: &str) -> String {
    let mut result = String::new();
    let mut chars = hex.chars().peekable();

    while let Some(c1) = chars.next() {
        if let Some(c2) = chars.next()
            && let Ok(byte) = u8::from_str_radix(&format!("{}{}", c1, c2), 16)
        {
            if (32..=126).contains(&byte) {
                result.push(byte as char);
            } else {
                result.push_str(&format!("\\x{:02x}", byte));
            }
        }
    }

    if result.is_empty() {
        hex.to_string()
    } else {
        result
    }
}

pub async fn clear_eap_credentials(
    Json(payload): Json<ClearDataRequest>,
) -> Json<serde_json::Value> {
    // [A2] Validate interface name
    if !crate::web::common::is_valid_interface_name(&payload.interface) {
        return Json(serde_json::json!({ "success": false, "message": "Invalid interface name" }));
    }
    let cred_file = format!("{}/karma_creds_{}.log", WORK_DIR, payload.interface);
    if std::path::Path::new(&cred_file).exists() {
        // [A3] Log error on file removal failure
        if let Err(e) = std::fs::remove_file(&cred_file) {
            tracing::warn!("Failed to remove EAP credentials file {}: {}", cred_file, e);
        }
    }
    push_event_log(
        &payload.interface,
        "system",
        "EAP credentials cleared",
        None,
    );
    Json(serde_json::json!({ "success": true }))
}
