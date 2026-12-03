use super::common::get_interface_mode;
use axum::{Json, http::StatusCode};
use serde::{Deserialize, Serialize};

pub async fn health_check() -> StatusCode {
    StatusCode::OK
}

#[derive(Serialize)]
pub struct InterfaceInfo {
    name: String,
    mac_address: String,
    mode: String,
    driver: String,
    chipset: String,
    tx_power: i32,
    supports_monitor: bool,
}

#[derive(Serialize)]
pub struct SystemInfo {
    interfaces: Vec<InterfaceInfo>,
    ip_address: String,
    current_channel: u8,
    frequency_band: String,
    scanning: bool,
    hostname: String,
    uptime: u64,
    /// [U4] Crate version, shown by the dashboard's "Test connection".
    agent_version: &'static str,
}

pub async fn get_system_info() -> Json<SystemInfo> {
    let interfaces = get_wireless_interfaces();
    let ip_address = get_ip_address();
    let hostname = get_hostname();
    let uptime = get_uptime();

    // Get current channel from first monitor mode interface or default to 0
    let (current_channel, frequency_band) = interfaces
        .iter()
        .find(|i| i.mode == "monitor")
        .map(|i| get_channel_info(&i.name))
        .unwrap_or((0, "Unknown".to_string()));

    // Get actual scanning state
    let is_scanning = super::scan::is_scanning();

    Json(SystemInfo {
        interfaces,
        ip_address,
        current_channel,
        frequency_band,
        scanning: is_scanning,
        hostname,
        uptime,
        agent_version: env!("CARGO_PKG_VERSION"),
    })
}

// ==================== Interface Mode Control ====================

#[derive(Deserialize)]
pub struct InterfaceModeRequest {
    pub interface: String,
    pub mode: String, // "monitor" or "managed"
}

#[derive(Serialize)]
pub struct InterfaceModeResponse {
    pub success: bool,
    pub message: String,
    pub interface: String,
    pub mode: String,
    pub previous_mode: Option<String>,
}

pub async fn set_interface_mode(
    Json(payload): Json<InterfaceModeRequest>,
) -> Result<Json<InterfaceModeResponse>, StatusCode> {
    use std::process::Command;

    let mode = payload.mode.to_lowercase();

    // Validate mode
    if mode != "monitor" && mode != "managed" {
        return Ok(Json(InterfaceModeResponse {
            success: false,
            message: format!(
                "Invalid mode '{}'. Use 'monitor' or 'managed'.",
                payload.mode
            ),
            interface: payload.interface,
            mode: payload.mode,
            previous_mode: None,
        }));
    }

    // Check if interface exists
    let iface_path = format!("/sys/class/net/{}", payload.interface);
    if !std::path::Path::new(&iface_path).exists() {
        return Ok(Json(InterfaceModeResponse {
            success: false,
            message: format!("Interface '{}' not found", payload.interface),
            interface: payload.interface,
            mode: payload.mode,
            previous_mode: None,
        }));
    }

    // Get current mode
    let previous_mode = get_interface_mode(&payload.interface);

    // If already in requested mode, return success
    if previous_mode == mode {
        return Ok(Json(InterfaceModeResponse {
            success: true,
            message: format!(
                "Interface {} is already in {} mode",
                payload.interface, mode
            ),
            interface: payload.interface,
            mode,
            previous_mode: Some(previous_mode),
        }));
    }

    // Use airmon-ng to change mode
    let (command, action) = if mode == "monitor" {
        ("start", "monitor")
    } else {
        ("stop", "managed")
    };

    tracing::debug!("Executing: airmon-ng {} {}", command, payload.interface);
    let airmon_result = Command::new("airmon-ng")
        .args([command, &payload.interface])
        .output();

    match airmon_result {
        Ok(output) => {
            if !output.status.success() {
                let stderr = String::from_utf8_lossy(&output.stderr);
                let stdout = String::from_utf8_lossy(&output.stdout);
                return Ok(Json(InterfaceModeResponse {
                    success: false,
                    message: format!("airmon-ng failed: {}\n{}", stderr.trim(), stdout.trim()),
                    interface: payload.interface.clone(),
                    mode: payload.mode,
                    previous_mode: Some(previous_mode),
                }));
            }

            // airmon-ng often creates a new interface (e.g., wlan0 -> wlan0mon)
            // Wait a moment for interface to be ready
            std::thread::sleep(std::time::Duration::from_millis(500));

            // Try to determine the new interface name
            let output_str = String::from_utf8_lossy(&output.stdout);
            tracing::debug!("airmon-ng output: {}", output_str);

            // Extract new interface name if created (airmon-ng typically outputs it)
            let final_interface = if mode == "monitor" && output_str.contains("mon") {
                // Try to find the monitor interface name (e.g., wlan0mon)
                if let Some(line) = output_str
                    .lines()
                    .find(|l| l.contains("monitor mode") || l.contains("enabled"))
                {
                    // airmon-ng output format varies, try to extract interface
                    if line.contains(&format!("{}mon", payload.interface)) {
                        format!("{}mon", payload.interface)
                    } else {
                        payload.interface.clone()
                    }
                } else {
                    payload.interface.clone()
                }
            } else {
                payload.interface.clone()
            };

            Ok(Json(InterfaceModeResponse {
                success: true,
                message: format!(
                    "Interface {} set to {} mode successfully",
                    final_interface, action
                ),
                interface: final_interface,
                mode: mode.clone(),
                previous_mode: Some(previous_mode),
            }))
        }
        Err(e) => Ok(Json(InterfaceModeResponse {
            success: false,
            message: format!(
                "Failed to execute airmon-ng: {}. Make sure airmon-ng is installed.",
                e
            ),
            interface: payload.interface,
            mode: payload.mode,
            previous_mode: Some(previous_mode),
        })),
    }
}

// ==================== Helper Functions ====================

fn get_wireless_interfaces() -> Vec<InterfaceInfo> {
    use std::fs;
    use std::process::Command;

    let mut interfaces = Vec::new();

    // Read /sys/class/net to find all network interfaces
    if let Ok(entries) = fs::read_dir("/sys/class/net") {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();

            // Check if it's a wireless interface
            let wireless_path = format!("/sys/class/net/{}/wireless", name);
            if !std::path::Path::new(&wireless_path).exists() {
                continue;
            }

            // Get MAC address
            let mac_address = fs::read_to_string(format!("/sys/class/net/{}/address", name))
                .map(|s| s.trim().to_uppercase())
                .unwrap_or_else(|_| "00:00:00:00:00:00".to_string());

            // Get driver name
            let driver_link = format!("/sys/class/net/{}/device/driver", name);
            let driver = fs::read_link(&driver_link)
                .ok()
                .and_then(|p| p.file_name().map(|s| s.to_string_lossy().to_string()))
                .unwrap_or_else(|| "unknown".to_string());

            // Get mode and TX power from a single iwconfig call
            let iwconfig_output = Command::new("iwconfig")
                .arg(&name)
                .output()
                .ok()
                .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
                .unwrap_or_default();

            let mode = if iwconfig_output.contains("Mode:Monitor") {
                "monitor"
            } else if iwconfig_output.contains("Mode:Managed") {
                "managed"
            } else if iwconfig_output.contains("Mode:Master") {
                "master"
            } else {
                "unknown"
            }
            .to_string();

            let tx_power = iwconfig_output
                .split_whitespace()
                .find(|s| s.starts_with("Tx-Power"))
                .and_then(|s| {
                    s.split(['=', ':'])
                        .nth(1)
                        .and_then(|v| v.parse::<i32>().ok())
                })
                .unwrap_or(0);

            // Get chipset info from modalias or lsusb/lspci
            let chipset = get_chipset_info(&name, &driver);

            // Check if interface supports monitor mode via phy capabilities
            let supports_monitor = mode == "monitor" || {
                // Read the phy name from /sys, then query its capabilities
                let phy_path = format!("/sys/class/net/{}/phy80211/name", name);
                fs::read_to_string(&phy_path)
                    .ok()
                    .and_then(|phy_name| {
                        Command::new("iw")
                            .args(["phy", phy_name.trim(), "info"])
                            .output()
                            .ok()
                    })
                    .map(|o| String::from_utf8_lossy(&o.stdout).contains("* monitor"))
                    .unwrap_or(false)
            };

            interfaces.push(InterfaceInfo {
                name,
                mac_address,
                mode,
                driver,
                chipset,
                tx_power,
                supports_monitor,
            });
        }
    }

    interfaces
}

fn get_chipset_info(interface: &str, driver: &str) -> String {
    use std::fs;
    use std::process::Command;

    // Try to get device info from modalias
    let modalias_path = format!("/sys/class/net/{}/device/modalias", interface);
    if let Ok(modalias) = fs::read_to_string(&modalias_path) {
        let modalias = modalias.trim();

        // USB device
        if modalias.starts_with("usb:") {
            // Extract vendor and product ID
            if let Some(ids) = extract_usb_ids(modalias) {
                // Try lsusb to get device name
                if let Ok(output) = Command::new("lsusb").output() {
                    let stdout = String::from_utf8_lossy(&output.stdout);
                    for line in stdout.lines() {
                        if line.to_lowercase().contains(&ids.to_lowercase()) {
                            // Extract device name after ID
                            if let Some(pos) = line.find(&ids) {
                                let name = line[pos + ids.len()..].trim();
                                if !name.is_empty() {
                                    return name.to_string();
                                }
                            }
                        }
                    }
                }
            }
        }
        // PCI device
        else if modalias.starts_with("pci:")
            && let Ok(output) = Command::new("lspci").arg("-k").output()
        {
            let stdout = String::from_utf8_lossy(&output.stdout);
            for line in stdout.lines() {
                if line.to_lowercase().contains("network")
                    || line.to_lowercase().contains("wireless")
                {
                    return line.trim().to_string();
                }
            }
        }
    }

    // Fallback: return driver-based description
    match driver {
        "ath9k_htc" => "Atheros AR9271".to_string(),
        "ath9k" => "Atheros AR9xxx".to_string(),
        "rtl8812au" | "88XXau" => "Realtek RTL8812AU".to_string(),
        "rtl8814au" => "Realtek RTL8814AU".to_string(),
        "rt2800usb" => "Ralink RT2800".to_string(),
        "mt76x2u" => "MediaTek MT76x2".to_string(),
        _ => format!("{} chipset", driver),
    }
}

fn extract_usb_ids(modalias: &str) -> Option<String> {
    // modalias format: usb:vXXXXpYYYY...
    // Extract vendor (v) and product (p) IDs
    let v_pos = modalias.find('v')?;
    let p_pos = modalias.find('p')?;

    if p_pos > v_pos + 1 {
        let vendor = &modalias[v_pos + 1..p_pos];
        // Find end of product ID (next letter or end)
        let p_end = modalias[p_pos + 1..]
            .find(|c: char| c.is_alphabetic())
            .map(|i| p_pos + 1 + i)
            .unwrap_or(modalias.len());
        let product = &modalias[p_pos + 1..p_end];

        // Format as XXXX:YYYY for lsusb matching
        Some(format!(
            "{}:{}",
            vendor.to_lowercase(),
            product.to_lowercase()
        ))
    } else {
        None
    }
}

fn get_ip_address() -> String {
    use std::process::Command;

    // Try to get IP from common interfaces
    Command::new("hostname")
        .arg("-I")
        .output()
        .ok()
        .and_then(|output| {
            let stdout = String::from_utf8_lossy(&output.stdout);
            stdout.split_whitespace().next().map(|s| s.to_string())
        })
        .unwrap_or_else(|| "127.0.0.1".to_string())
}

fn get_hostname() -> String {
    use std::fs;

    fs::read_to_string("/etc/hostname")
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|_| "unknown".to_string())
}

fn get_uptime() -> u64 {
    use std::fs;

    fs::read_to_string("/proc/uptime")
        .ok()
        .and_then(|s| {
            s.split_whitespace()
                .next()
                .and_then(|v| v.parse::<f64>().ok())
                .map(|v| v as u64)
        })
        .unwrap_or(0)
}

fn get_channel_info(interface: &str) -> (u8, String) {
    use std::process::Command;

    // Use iw to get current channel/frequency
    let output = Command::new("iw").args(["dev", interface, "info"]).output();

    if let Ok(output) = output {
        let stdout = String::from_utf8_lossy(&output.stdout);

        let mut channel: u8 = 0;
        let mut frequency: u32 = 0;

        for line in stdout.lines() {
            let line = line.trim();
            if line.starts_with("channel") {
                // Format: "channel 6 (2437 MHz), width: 20 MHz, center1: 2437 MHz"
                let parts: Vec<&str> = line.split_whitespace().collect();
                if parts.len() >= 2 {
                    channel = parts[1].parse().unwrap_or(0);
                }
                if parts.len() >= 3 {
                    // Extract frequency from "(2437"
                    let freq_str = parts[2].trim_start_matches('(');
                    frequency = freq_str.parse().unwrap_or(0);
                }
            }
        }

        let band = if frequency >= 5000 {
            "5GHz".to_string()
        } else if frequency >= 2400 {
            "2.4GHz".to_string()
        } else {
            "Unknown".to_string()
        };

        return (channel, band);
    }

    (0, "Unknown".to_string())
}
