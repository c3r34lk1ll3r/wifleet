use crate::sniffer;
use axum::Json;
use once_cell::sync::Lazy;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;

use super::channel::get_channels_for_band;

// ==================== Scan Control ====================

// Global state for scan control
static SCAN_STATE: Lazy<Mutex<ScanState>> = Lazy::new(|| {
    Mutex::new(ScanState {
        is_scanning: false,
        interface: None,
        stop_flag: Arc::new(AtomicBool::new(false)),
    })
});

struct ScanState {
    is_scanning: bool,
    interface: Option<String>,
    stop_flag: Arc<AtomicBool>,
}

/// Public helper to check if a scan is currently running (used by info.rs)
pub fn is_scanning() -> bool {
    SCAN_STATE.lock().map(|s| s.is_scanning).unwrap_or(false)
}

#[derive(Deserialize)]
pub struct StartScanRequest {
    pub interface: String,
}

#[derive(Serialize)]
pub struct StartScanResponse {
    pub success: bool,
    pub message: String,
    pub interface: Option<String>,
}

pub async fn start_scan(Json(payload): Json<StartScanRequest>) -> Json<StartScanResponse> {
    let mut state = match SCAN_STATE.lock() {
        Ok(s) => s,
        Err(_) => {
            return Json(StartScanResponse {
                success: false,
                message: "Failed to acquire lock".to_string(),
                interface: None,
            });
        }
    };

    // Check if already scanning
    if state.is_scanning {
        return Json(StartScanResponse {
            success: false,
            message: format!(
                "Already scanning on interface {}",
                state.interface.as_deref().unwrap_or("unknown")
            ),
            interface: state.interface.clone(),
        });
    }

    // Validate interface exists
    let interface_exists = std::fs::read_dir("/sys/class/net")
        .map(|entries| {
            entries
                .filter_map(|e| e.ok())
                .any(|e| e.file_name().to_string_lossy() == payload.interface)
        })
        .unwrap_or(false);

    if !interface_exists {
        return Json(StartScanResponse {
            success: false,
            message: format!("Interface {} not found", payload.interface),
            interface: None,
        });
    }

    // Create new stop flag
    let stop_flag = Arc::new(AtomicBool::new(false));
    state.stop_flag = stop_flag.clone();
    state.is_scanning = true;
    state.interface = Some(payload.interface.clone());

    let interface_name = payload.interface.clone();

    // Spawn sniffer in a new thread (blocking I/O)
    thread::spawn(move || {
        sniffer::run_sniffer(interface_name, stop_flag);
    });

    Json(StartScanResponse {
        success: true,
        message: format!("Scan started on interface {}", payload.interface),
        interface: Some(payload.interface),
    })
}

#[derive(Serialize)]
pub struct StopScanResponse {
    pub success: bool,
    pub message: String,
}

pub async fn stop_scan() -> Json<StopScanResponse> {
    let mut state = match SCAN_STATE.lock() {
        Ok(s) => s,
        Err(_) => {
            return Json(StopScanResponse {
                success: false,
                message: "Failed to acquire lock".to_string(),
            });
        }
    };

    if !state.is_scanning {
        return Json(StopScanResponse {
            success: false,
            message: "No scan is currently running".to_string(),
        });
    }

    // Set stop flag
    state.stop_flag.store(true, Ordering::Relaxed);

    let interface = state.interface.clone().unwrap_or_default();
    state.is_scanning = false;
    state.interface = None;

    Json(StopScanResponse {
        success: true,
        message: format!("Scan stopped on interface {}", interface),
    })
}

#[derive(Serialize)]
pub struct ScanStatusResponse {
    pub is_scanning: bool,
    pub interface: Option<String>,
}

pub async fn scan_status() -> Json<ScanStatusResponse> {
    let state = match SCAN_STATE.lock() {
        Ok(s) => s,
        Err(_) => {
            return Json(ScanStatusResponse {
                is_scanning: false,
                interface: None,
            });
        }
    };

    Json(ScanStatusResponse {
        is_scanning: state.is_scanning,
        interface: state.interface.clone(),
    })
}

// ==================== Channel Hopping Control ====================

#[derive(Deserialize)]
pub struct StartHoppingRequest {
    pub interface: String,
    pub band: String,            // "2.4ghz", "5ghz", "all"
    pub dwell_time: Option<u64>, // Milliseconds per channel (default: 250)
}

#[derive(Serialize)]
pub struct StartHoppingResponse {
    pub success: bool,
    pub message: String,
    pub interface: Option<String>,
    pub band: Option<String>,
    pub channels: Vec<u8>,
    pub dwell_time: u64,
}

// State for scan hopping (separate from channel control hopping)
static SCAN_HOP_STATE: Lazy<Mutex<ScanHopState>> = Lazy::new(|| {
    Mutex::new(ScanHopState {
        is_hopping: false,
        stop_flag: Arc::new(AtomicBool::new(false)),
        interface: None,
        band: None,
    })
});

struct ScanHopState {
    is_hopping: bool,
    stop_flag: Arc<AtomicBool>,
    interface: Option<String>,
    band: Option<String>,
}

pub async fn start_hopping(Json(payload): Json<StartHoppingRequest>) -> Json<StartHoppingResponse> {
    let mut state = match SCAN_HOP_STATE.lock() {
        Ok(s) => s,
        Err(_) => {
            return Json(StartHoppingResponse {
                success: false,
                message: "Failed to acquire lock".to_string(),
                interface: None,
                band: None,
                channels: vec![],
                dwell_time: 0,
            });
        }
    };

    // Check if already hopping
    if state.is_hopping {
        return Json(StartHoppingResponse {
            success: false,
            message: format!(
                "Already hopping on interface {}",
                state.interface.as_deref().unwrap_or("unknown")
            ),
            interface: state.interface.clone(),
            band: state.band.clone(),
            channels: vec![],
            dwell_time: 0,
        });
    }

    // Validate interface exists
    let interface_exists = std::fs::read_dir("/sys/class/net")
        .map(|entries| {
            entries
                .filter_map(|e| e.ok())
                .any(|e| e.file_name().to_string_lossy() == payload.interface)
        })
        .unwrap_or(false);

    if !interface_exists {
        return Json(StartHoppingResponse {
            success: false,
            message: format!("Interface {} not found", payload.interface),
            interface: None,
            band: None,
            channels: vec![],
            dwell_time: 0,
        });
    }

    // Validate band
    let band = payload.band.to_lowercase();
    if !["2.4ghz", "5ghz", "all"].contains(&band.as_str()) {
        return Json(StartHoppingResponse {
            success: false,
            message: "Invalid band. Use '2.4ghz', '5ghz', or 'all'".to_string(),
            interface: None,
            band: None,
            channels: vec![],
            dwell_time: 0,
        });
    }

    // Get channels for band
    let band_for_channels = if band == "all" { "both" } else { band.as_str() };
    let channels = get_channels_for_band(band_for_channels);
    let dwell_time = payload.dwell_time.unwrap_or(250);

    // Create new stop flag
    let stop_flag = Arc::new(AtomicBool::new(false));
    state.stop_flag = stop_flag.clone();
    state.is_hopping = true;
    state.interface = Some(payload.interface.clone());
    state.band = Some(band.clone());

    let hop_interface = payload.interface.clone();
    let hop_channels = channels.clone();

    // Spawn hopping thread
    thread::spawn(move || {
        scan_channel_hop_loop(hop_interface, hop_channels, dwell_time, stop_flag);
    });

    Json(StartHoppingResponse {
        success: true,
        message: format!(
            "Channel hopping started on {} ({} band, {}ms dwell)",
            payload.interface, band, dwell_time
        ),
        interface: Some(payload.interface),
        band: Some(band),
        channels,
        dwell_time,
    })
}

#[derive(Serialize)]
pub struct StopHoppingResponse {
    pub success: bool,
    pub message: String,
}

pub async fn stop_hopping() -> Json<StopHoppingResponse> {
    let mut state = match SCAN_HOP_STATE.lock() {
        Ok(s) => s,
        Err(_) => {
            return Json(StopHoppingResponse {
                success: false,
                message: "Failed to acquire lock".to_string(),
            });
        }
    };

    if !state.is_hopping {
        return Json(StopHoppingResponse {
            success: false,
            message: "No channel hopping is currently running".to_string(),
        });
    }

    // Set stop flag
    state.stop_flag.store(true, Ordering::Relaxed);

    let interface = state.interface.clone().unwrap_or_default();
    state.is_hopping = false;
    state.interface = None;
    state.band = None;

    Json(StopHoppingResponse {
        success: true,
        message: format!("Channel hopping stopped on {}", interface),
    })
}

#[derive(Serialize)]
pub struct HoppingStatusResponse {
    pub is_hopping: bool,
    pub interface: Option<String>,
    pub band: Option<String>,
}

pub async fn hopping_status() -> Json<HoppingStatusResponse> {
    let state = match SCAN_HOP_STATE.lock() {
        Ok(s) => s,
        Err(_) => {
            return Json(HoppingStatusResponse {
                is_hopping: false,
                interface: None,
                band: None,
            });
        }
    };

    Json(HoppingStatusResponse {
        is_hopping: state.is_hopping,
        interface: state.interface.clone(),
        band: state.band.clone(),
    })
}

fn scan_channel_hop_loop(
    interface: String,
    channels: Vec<u8>,
    dwell_time: u64,
    stop_flag: Arc<AtomicBool>,
) {
    use std::process::Command;
    use std::time::Duration;

    tracing::info!(
        "Channel hopping started on {} with {} channels, {}ms dwell",
        interface,
        channels.len(),
        dwell_time
    );

    let mut idx = 0;
    while !stop_flag.load(Ordering::Relaxed) {
        let channel = channels[idx % channels.len()];

        let _ = Command::new("iw")
            .args(["dev", &interface, "set", "channel", &channel.to_string()])
            .output();

        thread::sleep(Duration::from_millis(dwell_time));
        idx += 1;
    }

    tracing::info!("Channel hopping stopped on {}", interface);

    // Update state
    if let Ok(mut state) = SCAN_HOP_STATE.lock() {
        state.is_hopping = false;
        state.interface = None;
        state.band = None;
    }
}

/// Stop scan hopping from outside this module (called by channel::stop_channel_hopping_internal)
pub(super) fn stop_scan_hopping() {
    if let Ok(mut state) = SCAN_HOP_STATE.lock()
        && state.is_hopping
    {
        state
            .stop_flag
            .store(true, std::sync::atomic::Ordering::Relaxed);
        state.is_hopping = false;
        state.interface = None;
        state.band = None;
    }
}
