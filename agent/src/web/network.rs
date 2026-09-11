// [D13] NAT/IP-forwarding management.
// Provides start/stop/status endpoints for iptables MASQUERADE rules and
// ip_forward sysctl so rogue AP clients can reach the internet.

use axum::{Json, http::StatusCode};
use once_cell::sync::Lazy;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::process::Command;
use std::sync::Mutex;

// ==================== State ====================

#[derive(Clone, Serialize)]
pub struct ForwardPair {
    pub ap_interface: String,
    pub wan_interface: String,
}

/// Tracks active forwarding pairs so we can clean up on stop.
static FORWARDING_STATE: Lazy<Mutex<HashMap<String, ForwardPair>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

// ==================== Start ====================

#[derive(Deserialize)]
pub struct ForwardStartRequest {
    pub ap_interface: String,
    pub wan_interface: String,
}

#[derive(Serialize)]
pub struct ForwardResponse {
    pub success: bool,
    pub message: String,
}

pub async fn start_forwarding(
    Json(payload): Json<ForwardStartRequest>,
) -> Result<Json<ForwardResponse>, StatusCode> {
    let ap = &payload.ap_interface;
    let wan = &payload.wan_interface;

    // Validate interface names
    if !super::common::is_valid_interface_name(ap) || !super::common::is_valid_interface_name(wan) {
        return Ok(Json(ForwardResponse {
            success: false,
            message:
                "Invalid interface name. Only alphanumeric, '-' and '_' allowed (max 15 chars)."
                    .to_string(),
        }));
    }

    // Check if already forwarding for this AP interface
    if let Ok(state) = FORWARDING_STATE.lock() {
        if state.contains_key(ap) {
            return Ok(Json(ForwardResponse {
                success: true,
                message: format!("Forwarding already active for {}", ap),
            }));
        }
    }

    // 1. Enable ip_forward
    if let Err(e) = std::fs::write("/proc/sys/net/ipv4/ip_forward", "1") {
        return Ok(Json(ForwardResponse {
            success: false,
            message: format!("Failed to enable ip_forward: {}", e),
        }));
    }
    tracing::info!("[D13] ip_forward enabled");

    // 2. iptables MASQUERADE on WAN
    let masq = Command::new("iptables")
        .args([
            "-t",
            "nat",
            "-A",
            "POSTROUTING",
            "-o",
            wan,
            "-j",
            "MASQUERADE",
        ])
        .output();
    if let Err(e) = masq {
        return Ok(Json(ForwardResponse {
            success: false,
            message: format!("Failed to add MASQUERADE rule: {}", e),
        }));
    }
    let masq = masq.unwrap();
    if !masq.status.success() {
        let stderr = String::from_utf8_lossy(&masq.stderr);
        return Ok(Json(ForwardResponse {
            success: false,
            message: format!("iptables MASQUERADE failed: {}", stderr.trim()),
        }));
    }
    tracing::info!("[D13] MASQUERADE on {} added", wan);

    // 3. FORWARD AP → WAN
    let fwd_out = Command::new("iptables")
        .args(["-A", "FORWARD", "-i", ap, "-o", wan, "-j", "ACCEPT"])
        .output();
    if let Err(e) = fwd_out {
        tracing::warn!("[D13] Failed to add FORWARD AP→WAN rule: {}", e);
    }

    // 4. FORWARD WAN → AP (established/related)
    let fwd_in = Command::new("iptables")
        .args([
            "-A",
            "FORWARD",
            "-i",
            wan,
            "-o",
            ap,
            "-m",
            "state",
            "--state",
            "RELATED,ESTABLISHED",
            "-j",
            "ACCEPT",
        ])
        .output();
    if let Err(e) = fwd_in {
        tracing::warn!("[D13] Failed to add FORWARD WAN→AP rule: {}", e);
    }

    // Track state
    if let Ok(mut state) = FORWARDING_STATE.lock() {
        state.insert(
            ap.to_string(),
            ForwardPair {
                ap_interface: ap.to_string(),
                wan_interface: wan.to_string(),
            },
        );
    }

    Ok(Json(ForwardResponse {
        success: true,
        message: format!("NAT forwarding enabled: {} → {}", ap, wan),
    }))
}

// ==================== Stop ====================

#[derive(Deserialize)]
pub struct ForwardStopRequest {
    pub ap_interface: String,
}

/// Best-effort teardown of the forwarding rules for an AP interface. Removes the
/// iptables rules that `start_forwarding` added, drops the tracked pair, and
/// disables ip_forward once no pairs remain. Safe to call when nothing is active
/// (no-op → returns None). Used by both `stop_forwarding` and the rogue-AP stop
/// path so stopping the AP tears the NAT tunnel down automatically.
pub fn teardown_for_interface(ap_interface: &str) -> Option<String> {
    let ap = ap_interface;

    // Look up the WAN interface from tracked state.
    let wan = FORWARDING_STATE
        .lock()
        .ok()
        .and_then(|state| state.get(ap).cloned())?
        .wan_interface;

    // Remove iptables rules (best-effort, log failures).
    let rules: Vec<Vec<&str>> = vec![
        vec![
            "-t",
            "nat",
            "-D",
            "POSTROUTING",
            "-o",
            &wan,
            "-j",
            "MASQUERADE",
        ],
        vec!["-D", "FORWARD", "-i", ap, "-o", &wan, "-j", "ACCEPT"],
        vec![
            "-D",
            "FORWARD",
            "-i",
            &wan,
            "-o",
            ap,
            "-m",
            "state",
            "--state",
            "RELATED,ESTABLISHED",
            "-j",
            "ACCEPT",
        ],
    ];

    for args in &rules {
        if let Err(e) = Command::new("iptables").args(args).output() {
            tracing::warn!("[D13] Failed to remove iptables rule {:?}: {}", args, e);
        }
    }
    tracing::info!("[D13] Removed forwarding rules for {} → {}", ap, wan);

    // Remove from state; disable ip_forward only when no other pairs are active.
    if let Ok(mut state) = FORWARDING_STATE.lock() {
        state.remove(ap);
        if state.is_empty() {
            if let Err(e) = std::fs::write("/proc/sys/net/ipv4/ip_forward", "0") {
                tracing::warn!("[D13] Failed to disable ip_forward: {}", e);
            } else {
                tracing::info!("[D13] ip_forward disabled (no active pairs)");
            }
        }
    }

    Some(wan)
}

pub async fn stop_forwarding(Json(payload): Json<ForwardStopRequest>) -> Json<ForwardResponse> {
    let ap = &payload.ap_interface;

    if !super::common::is_valid_interface_name(ap) {
        return Json(ForwardResponse {
            success: false,
            message: "Invalid interface name.".to_string(),
        });
    }

    match teardown_for_interface(ap) {
        Some(_) => Json(ForwardResponse {
            success: true,
            message: format!("NAT forwarding stopped for {}", ap),
        }),
        None => Json(ForwardResponse {
            success: false,
            message: format!("No active forwarding for {}", ap),
        }),
    }
}

// ==================== Status ====================

#[derive(Serialize)]
pub struct ForwardingStatusResponse {
    pub ip_forward_enabled: bool,
    pub active_pairs: Vec<ForwardPair>,
}

pub async fn get_forwarding_status() -> Json<ForwardingStatusResponse> {
    let ip_forward_enabled = std::fs::read_to_string("/proc/sys/net/ipv4/ip_forward")
        .map(|s| s.trim() == "1")
        .unwrap_or(false);

    let active_pairs = FORWARDING_STATE
        .lock()
        .map(|state| state.values().cloned().collect())
        .unwrap_or_default();

    Json(ForwardingStatusResponse {
        ip_forward_enabled,
        active_pairs,
    })
}
