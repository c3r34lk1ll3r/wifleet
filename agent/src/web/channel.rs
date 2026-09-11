use axum::{Json, extract::Path, http::StatusCode};
use once_cell::sync::Lazy;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;

// ==================== Channel Control APIs ====================

// Global state for channel hopping
static CHANNEL_HOP_STATE: Lazy<Mutex<ChannelHopState>> = Lazy::new(|| {
    Mutex::new(ChannelHopState {
        is_hopping: false,
        interface: None,
        stop_flag: Arc::new(AtomicBool::new(false)),
    })
});

struct ChannelHopState {
    is_hopping: bool,
    interface: Option<String>,
    stop_flag: Arc<AtomicBool>,
}

#[derive(Deserialize)]
pub struct SetChannelRequest {
    pub interface: String,
    pub channel: Option<u8>,     // Fixed channel (1-165)
    pub hopping: Option<bool>,   // Enable channel hopping
    pub band: Option<String>,    // "2.4ghz", "5ghz", "both" (for hopping)
    pub dwell_time: Option<u64>, // Milliseconds per channel (default: 250)
}

#[derive(Serialize)]
pub struct SetChannelResponse {
    pub success: bool,
    pub message: String,
    pub current_channel: Option<u8>,
    pub hopping: bool,
    pub band: Option<String>,
}

pub async fn set_channel(Json(payload): Json<SetChannelRequest>) -> Json<SetChannelResponse> {
    use std::process::Command;

    // Check if hopping mode requested
    if payload.hopping.unwrap_or(false) {
        return start_channel_hopping(payload).await;
    }

    // Fixed channel mode
    let channel = match payload.channel {
        Some(c) if (1..=165).contains(&c) => c,
        Some(_) => {
            return Json(SetChannelResponse {
                success: false,
                message: "Invalid channel (1-165)".to_string(),
                current_channel: None,
                hopping: false,
                band: None,
            });
        }
        None => {
            return Json(SetChannelResponse {
                success: false,
                message: "Must specify channel or enable hopping".to_string(),
                current_channel: None,
                hopping: false,
                band: None,
            });
        }
    };

    // Stop any ongoing channel hopping
    stop_channel_hopping_internal();
    // Also stop scan hopping
    super::scan::stop_scan_hopping();

    // Set the channel using iw
    tracing::debug!(
        "Executing: iw dev {} set channel {}",
        payload.interface,
        channel
    );
    let result = Command::new("iw")
        .args([
            "dev",
            &payload.interface,
            "set",
            "channel",
            &channel.to_string(),
        ])
        .output();

    match result {
        Ok(output) if output.status.success() => Json(SetChannelResponse {
            success: true,
            message: format!("Channel set to {} on {}", channel, payload.interface),
            current_channel: Some(channel),
            hopping: false,
            band: None,
        }),
        Ok(output) => {
            let stderr = String::from_utf8_lossy(&output.stderr);
            Json(SetChannelResponse {
                success: false,
                message: format!("Failed to set channel: {}", stderr.trim()),
                current_channel: None,
                hopping: false,
                band: None,
            })
        }
        Err(e) => Json(SetChannelResponse {
            success: false,
            message: format!("Failed to execute iw: {}", e),
            current_channel: None,
            hopping: false,
            band: None,
        }),
    }
}

async fn start_channel_hopping(payload: SetChannelRequest) -> Json<SetChannelResponse> {
    let mut state = match CHANNEL_HOP_STATE.lock() {
        Ok(s) => s,
        Err(_) => {
            return Json(SetChannelResponse {
                success: false,
                message: "Failed to acquire lock".to_string(),
                current_channel: None,
                hopping: false,
                band: None,
            });
        }
    };

    // Check if already hopping
    if state.is_hopping {
        return Json(SetChannelResponse {
            success: false,
            message: format!(
                "Already hopping on interface {}",
                state.interface.as_deref().unwrap_or("unknown")
            ),
            current_channel: None,
            hopping: true,
            band: None,
        });
    }

    let band = payload
        .band
        .clone()
        .unwrap_or_else(|| "both".to_string())
        .to_lowercase();
    let dwell_time = payload.dwell_time.unwrap_or(250);

    // Validate band
    if !["2.4ghz", "5ghz", "both"].contains(&band.as_str()) {
        return Json(SetChannelResponse {
            success: false,
            message: "Invalid band. Use '2.4ghz', '5ghz', or 'both'".to_string(),
            current_channel: None,
            hopping: false,
            band: None,
        });
    }

    // Create channels list based on band
    let channels = get_channels_for_band(&band);

    // Create new stop flag
    let stop_flag = Arc::new(AtomicBool::new(false));
    state.stop_flag = stop_flag.clone();
    state.is_hopping = true;
    state.interface = Some(payload.interface.clone());

    let interface = payload.interface.clone();
    let band_clone = band.clone();

    // Spawn channel hopping thread
    thread::spawn(move || {
        channel_hop_loop(interface, channels, dwell_time, stop_flag);
    });

    Json(SetChannelResponse {
        success: true,
        message: format!(
            "Channel hopping started on {} ({} band, {}ms dwell)",
            payload.interface, band_clone, dwell_time
        ),
        current_channel: None,
        hopping: true,
        band: Some(band_clone),
    })
}

pub fn get_channels_for_band(band: &str) -> Vec<u8> {
    // Common WiFi channels
    let channels_2_4: Vec<u8> = vec![1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];
    let channels_5: Vec<u8> = vec![
        36, 40, 44, 48, // UNII-1
        52, 56, 60, 64, // UNII-2A (DFS)
        100, 104, 108, 112, 116, 120, 124, 128, 132, 136, 140, 144, // UNII-2C (DFS)
        149, 153, 157, 161, 165, // UNII-3
    ];

    match band {
        "2.4ghz" => channels_2_4,
        "5ghz" => channels_5,
        _ => {
            let mut all = channels_2_4;
            all.extend(channels_5);
            all
        }
    }
}

fn channel_hop_loop(
    interface: String,
    channels: Vec<u8>,
    dwell_time: u64,
    stop_flag: Arc<AtomicBool>,
) {
    use std::process::Command;
    use std::time::Duration;

    tracing::info!(
        "Channel hopping started on {} with {} channels",
        interface,
        channels.len()
    );

    let mut idx = 0;
    while !stop_flag.load(Ordering::Relaxed) {
        let channel = channels[idx % channels.len()];

        let result = Command::new("iw")
            .args(["dev", &interface, "set", "channel", &channel.to_string()])
            .output();

        if let Err(e) = result {
            tracing::warn!("Failed to set channel {}: {}", channel, e);
        }

        thread::sleep(Duration::from_millis(dwell_time));
        idx += 1;
    }

    tracing::info!("Channel hopping stopped on {}", interface);

    // Update state
    if let Ok(mut state) = CHANNEL_HOP_STATE.lock() {
        state.is_hopping = false;
        state.interface = None;
    }
}

pub(super) fn stop_channel_hopping_internal() {
    // Stop old channel control hopping
    if let Ok(mut state) = CHANNEL_HOP_STATE.lock()
        && state.is_hopping
    {
        state.stop_flag.store(true, Ordering::Relaxed);
        state.is_hopping = false;
        state.interface = None;
    }
    // Stop scan hopping as well
    super::scan::stop_scan_hopping();
}

#[derive(Serialize)]
pub struct ChannelStatusResponse {
    pub interface: String,
    pub current_channel: u8,
    pub frequency: u32,
    pub band: String,
    pub is_hopping: bool,
}

pub async fn get_channel_status(
    Path(interface): Path<String>,
) -> Result<Json<ChannelStatusResponse>, StatusCode> {
    use std::process::Command;

    // Get current channel using iw
    let output = Command::new("iw")
        .args(["dev", &interface, "info"])
        .output();

    let (channel, frequency) = match output {
        Ok(output) if output.status.success() => {
            let stdout = String::from_utf8_lossy(&output.stdout);
            parse_channel_from_iw(&stdout)
        }
        _ => (0, 0),
    };

    if channel == 0 {
        return Err(StatusCode::NOT_FOUND);
    }

    let band = if frequency >= 5000 {
        "5GHz".to_string()
    } else if frequency >= 2400 {
        "2.4GHz".to_string()
    } else {
        "Unknown".to_string()
    };

    let is_hopping = CHANNEL_HOP_STATE
        .lock()
        .map(|s| s.is_hopping && s.interface.as_deref() == Some(&interface))
        .unwrap_or(false);

    Ok(Json(ChannelStatusResponse {
        interface,
        current_channel: channel,
        frequency,
        band,
        is_hopping,
    }))
}

fn parse_channel_from_iw(output: &str) -> (u8, u32) {
    let mut channel: u8 = 0;
    let mut frequency: u32 = 0;

    for line in output.lines() {
        let line = line.trim();
        if line.starts_with("channel") {
            // Format: "channel 6 (2437 MHz), width: 20 MHz"
            let parts: Vec<&str> = line.split_whitespace().collect();
            if parts.len() >= 2 {
                channel = parts[1].parse().unwrap_or(0);
            }
            if parts.len() >= 3 {
                let freq_str = parts[2].trim_start_matches('(');
                frequency = freq_str.parse().unwrap_or(0);
            }
            break;
        }
    }

    (channel, frequency)
}
