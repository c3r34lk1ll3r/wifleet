//! Live packet capture for the rogue AP using tcpdump. The capture is a child
//! process tracked in attack_registry as `ATTACK_TCPDUMP`, so it is auto-killed
//! when the rogue AP is stopped (via `remove_by_interface`) and shows up in the
//! active-attacks list.

use axum::{
    Json,
    extract::Path,
    http::{
        StatusCode,
        header::{CONTENT_DISPOSITION, CONTENT_TYPE},
    },
    response::IntoResponse,
};
use serde::{Deserialize, Serialize};
use std::process::Command;

use super::attack_registry::{self, ATTACK_TCPDUMP};
use super::common::{StopAttackResponse, is_valid_interface_name, run_command};

const CAPTURE_DIR: &str = "/tmp/agent_capture";

#[derive(Deserialize)]
pub struct TcpdumpStartRequest {
    pub interface: String,
    pub filter: Option<String>,
}

#[derive(Serialize)]
pub struct TcpdumpStartResponse {
    pub success: bool,
    pub message: String,
    pub pid: Option<u32>,
    pub file: Option<String>,
}

#[derive(Deserialize)]
pub struct TcpdumpStopRequest {
    pub interface: String,
}

#[derive(Serialize)]
pub struct TcpdumpStatusResponse {
    pub active: bool,
    pub file: Option<String>,
    pub size_bytes: u64,
}

/// Newest `tcpdump_<iface>_*.pcap` for this interface, if any.
fn capture_file_for(interface: &str) -> Option<String> {
    let prefix = format!("tcpdump_{}_", interface);
    std::fs::read_dir(CAPTURE_DIR)
        .ok()?
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            if name.starts_with(&prefix) && name.ends_with(".pcap") {
                Some(format!("{}/{}", CAPTURE_DIR, name))
            } else {
                None
            }
        })
        .max()
}

pub async fn start_tcpdump(Json(payload): Json<TcpdumpStartRequest>) -> Json<TcpdumpStartResponse> {
    if !is_valid_interface_name(&payload.interface) {
        return Json(TcpdumpStartResponse {
            success: false,
            message: "Invalid interface name".into(),
            pid: None,
            file: None,
        });
    }
    if Command::new("which")
        .arg("tcpdump")
        .output()
        .ok()
        .map(|o| !o.status.success())
        .unwrap_or(true)
    {
        return Json(TcpdumpStartResponse {
            success: false,
            message: "tcpdump not installed".into(),
            pid: None,
            file: None,
        });
    }
    if std::fs::create_dir_all(CAPTURE_DIR).is_err() {
        return Json(TcpdumpStartResponse {
            success: false,
            message: "Failed to create capture directory".into(),
            pid: None,
            file: None,
        });
    }
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let file = format!("{}/tcpdump_{}_{}.pcap", CAPTURE_DIR, payload.interface, ts);

    let mut args: Vec<String> = vec![
        "-i".into(),
        payload.interface.clone(),
        "-w".into(),
        file.clone(),
        "-U".into(),
    ];
    // BPF filter expression: append each whitespace-separated token as its own
    // argv element. Passed as argv to Command — never through a shell, so the
    // filter content carries no shell-injection surface.
    if let Some(filter) = payload.filter.as_ref() {
        for token in filter.split_whitespace() {
            args.push(token.to_string());
        }
    }

    match run_command("tcpdump", &args) {
        Ok(child) => {
            let pid = child.id();
            attack_registry::register(
                ATTACK_TCPDUMP,
                child,
                Some(format!("iface={} file={}", payload.interface, file)),
                Some(payload.interface.clone()),
            );
            Json(TcpdumpStartResponse {
                success: true,
                message: format!("Capture started on {}", payload.interface),
                pid: Some(pid),
                file: Some(file),
            })
        }
        Err(e) => Json(TcpdumpStartResponse {
            success: false,
            message: format!("Failed to start tcpdump: {}", e),
            pid: None,
            file: None,
        }),
    }
}

pub async fn stop_tcpdump(Json(payload): Json<TcpdumpStopRequest>) -> Json<StopAttackResponse> {
    if !is_valid_interface_name(&payload.interface) {
        return Json(StopAttackResponse {
            success: false,
            message: "Invalid interface name".into(),
        });
    }
    let removed = attack_registry::remove_by_interface_and_type(&payload.interface, ATTACK_TCPDUMP);
    for rec in removed {
        let mut child = rec.child;
        let _ = child.kill();
    }
    Json(StopAttackResponse {
        success: true,
        message: "Capture stopped".into(),
    })
}

pub async fn get_tcpdump_status(Path(interface): Path<String>) -> Json<TcpdumpStatusResponse> {
    let active = lock_attacks_has(&interface);
    let file = capture_file_for(&interface);
    let size_bytes = file
        .as_ref()
        .and_then(|f| std::fs::metadata(f).ok())
        .map(|m| m.len())
        .unwrap_or(0);
    Json(TcpdumpStatusResponse {
        active,
        file,
        size_bytes,
    })
}

fn lock_attacks_has(interface: &str) -> bool {
    crate::beacon::store::lock_or_recover(&attack_registry::ATTACKS)
        .values()
        .any(|r| r.attack_type == ATTACK_TCPDUMP && r.interface.as_deref() == Some(interface))
}

pub async fn download_tcpdump(
    Path(interface): Path<String>,
) -> Result<impl IntoResponse, StatusCode> {
    if !is_valid_interface_name(&interface) {
        return Err(StatusCode::BAD_REQUEST);
    }
    let file = capture_file_for(&interface).ok_or(StatusCode::NOT_FOUND)?;
    let bytes = std::fs::read(&file).map_err(|_| StatusCode::NOT_FOUND)?;
    let filename = format!("capture_{}.pcap", interface);
    Ok((
        [
            (CONTENT_TYPE, "application/vnd.tcpdump.pcap".to_string()),
            (
                CONTENT_DISPOSITION,
                format!("attachment; filename=\"{}\"", filename),
            ),
        ],
        bytes,
    ))
}
