use axum::{
    Json,
    extract::{Path, Query},
    http::{
        StatusCode,
        header::{CONTENT_DISPOSITION, CONTENT_TYPE},
    },
    response::IntoResponse,
};
use once_cell::sync::Lazy;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use super::common::StopAttackResponse;
use super::hostapd_ctrl::HostapdCtrl;

// [P4.1] Concern-area submodules split out of the former monolithic mana.rs.
// All share the parent module's statics, structs and helpers via `use super::*`.
// mod.rs retains shared state/types, the core attack lifecycle (mana_attack,
// stop_mana_attack) and the client-control + WPS handlers.
mod config;
mod eap;
mod events;
mod logs;
mod status;

// Re-export the moved Axum handlers so `web::mana::<handler>` paths in web/mod.rs
// keep resolving unchanged.
pub use eap::clear_eap_credentials;
pub use events::{clear_event_log, get_event_log};
pub use logs::{download_handshake_file, get_mana_logs};
pub use status::{clear_historical_clients, get_mana_status, ping_hostapd};

// Global store for event listener stop handles, keyed by interface
static EVENT_LISTENERS: Lazy<Mutex<HashMap<String, tokio::sync::watch::Sender<bool>>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

// Global event log store: interface -> Vec<EventLogEntry>
static EVENT_LOG: Lazy<Mutex<HashMap<String, Vec<EventLogEntry>>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

// [D30] Live Karma SSID map: interface -> (client MAC -> last associated SSID).
// Populated from hostapd's KARMA-ASSOC control event (which carries the SSID
// that the client put in its Association Request's SSID IE). Consumed in
// get_mana_status() to decorate each ManaClientInfo with attempted_ssid.
static KARMA_CLIENT_SSIDS: Lazy<Mutex<HashMap<String, HashMap<String, String>>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

/// Record the SSID a client used in its Association Request. Called from the
/// hostapd event listener when a `KARMA-ASSOC sa=<mac> ssid=<ssid>` event arrives.
pub fn record_karma_assoc_ssid(interface: &str, mac: &str, ssid: &str) {
    if ssid.is_empty() {
        return;
    }
    if let Ok(mut map) = KARMA_CLIENT_SSIDS.lock() {
        map.entry(interface.to_string())
            .or_default()
            .insert(mac.to_uppercase(), ssid.to_string());
    }
}

fn get_karma_assoc_ssid(interface: &str, mac: &str) -> Option<String> {
    KARMA_CLIENT_SSIDS.lock().ok().and_then(|map| {
        map.get(interface)
            .and_then(|m| m.get(&mac.to_uppercase()).cloned())
    })
}

// [A5] Per-interface lock to prevent concurrent AP start/stop races.
// Two simultaneous mana_attack() calls on the same interface would otherwise
// race: both kill existing process, both configure the interface, both launch hostapd.
//
// [P3.2] Lock-ordering invariant: the outer `std::sync::Mutex` on INTERFACE_LOCKS is
// ONLY held inside `get_interface_lock` / `cleanup_interface_state`; it is dropped
// before any `.await` point. The Arc<tokio::sync::Mutex<()>> returned is what async
// handlers actually hold across awaits. Do not change this: holding the outer guard
// across `.await` would risk a runtime panic (Mutex is not Send when held) and is
// the deadlock the audit flagged. Use `crate::beacon::store::lock_or_recover` to
// avoid poison propagation, but never widen the scope of the outer guard.
static INTERFACE_LOCKS: Lazy<Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

// [A5] Get or create a per-interface lock. Outer std Mutex guard lives only for
// the duration of this function; caller receives a cloned Arc.
fn get_interface_lock(interface: &str) -> Arc<tokio::sync::Mutex<()>> {
    let mut locks = crate::beacon::store::lock_or_recover(&INTERFACE_LOCKS);
    locks
        .entry(interface.to_string())
        .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(())))
        .clone()
}

const WORK_DIR: &str = "/tmp/agent_mana";
const MAX_EVENT_LOG_SIZE: usize = 500;
// [A8] Global cap across all interfaces to bound total memory usage.
// With MAX_INTERFACES * MAX_EVENT_LOG_SIZE = 10 * 500 = 5000 entries max.
const MAX_EVENT_LOG_INTERFACES: usize = 10;

#[derive(Serialize, Clone)]
pub struct EventLogEntry {
    pub timestamp: String,
    pub event_type: String,
    pub message: String,
    pub details: Option<String>,
}

pub fn push_event_log(interface: &str, event_type: &str, message: &str, details: Option<String>) {
    if let Ok(mut logs) = EVENT_LOG.lock() {
        // [A8] If we've hit the global interface limit and this is a new interface,
        // evict the interface with the oldest latest entry (LRU).
        if !logs.contains_key(interface) && logs.len() >= MAX_EVENT_LOG_INTERFACES {
            let oldest = logs
                .iter()
                .filter_map(|(k, v)| v.last().map(|e| (k.clone(), e.timestamp.clone())))
                .min_by(|a, b| a.1.cmp(&b.1))
                .map(|(k, _)| k);
            if let Some(key) = oldest {
                tracing::warn!("Event log LRU eviction: removing interface '{}'", key);
                logs.remove(&key);
            }
        }

        let entry = EventLogEntry {
            timestamp: chrono::Utc::now().to_rfc3339(),
            event_type: event_type.to_string(),
            message: message.to_string(),
            details,
        };
        let log = logs.entry(interface.to_string()).or_default();
        log.push(entry);
        if log.len() > MAX_EVENT_LOG_SIZE {
            log.drain(..log.len() - MAX_EVENT_LOG_SIZE);
        }
    }
}

// [A8] Clean up event log and interface lock entries when an interface is stopped
fn cleanup_interface_state(interface: &str) {
    if let Ok(mut logs) = EVENT_LOG.lock() {
        logs.remove(interface);
        tracing::debug!("Cleaned up event log for interface '{}'", interface);
    }
    if let Ok(mut locks) = INTERFACE_LOCKS.lock() {
        locks.remove(interface);
    }
}

// [A10] RAII guard that deletes a file on drop unless disarmed.
// Used to clean up hostapd config files when startup fails.
struct FileCleanupGuard {
    path: Option<String>,
}

impl FileCleanupGuard {
    fn new(path: String) -> Self {
        Self { path: Some(path) }
    }
    /// Prevent the file from being deleted (call on successful hostapd start).
    fn disarm(&mut self) {
        self.path = None;
    }
}

impl Drop for FileCleanupGuard {
    fn drop(&mut self) {
        if let Some(ref path) = self.path {
            if let Err(e) = std::fs::remove_file(path) {
                tracing::warn!("[A10] Failed to clean up config file {}: {}", path, e);
            } else {
                tracing::debug!("[A10] Cleaned up config file on failure: {}", path);
            }
        }
    }
}

/// [compat] Verify the `hostapd` on `PATH` is actually the Karma-patched build
/// before we reconfigure the interface and launch it.
///
/// Unknown configuration directives are fatal in hostapd, so a stock build
/// rejects `karma` at config-parse time with the message
/// `unknown configuration item 'karma'` (and never touches the radio); the
/// patched build accepts it and then fails later for an unrelated reason (no
/// interface), which we ignore — we only look for that one signature. Returns
/// `Err(message)` if `hostapd` is missing or is not the patched build.
/// The exact message a *stock* hostapd prints when it reaches the `karma`
/// directive (unknown directives are fatal). Its presence in the probe output
/// means Karma is not supported.
const KARMA_UNSUPPORTED_MARKER: &str = "unknown configuration item 'karma'";

/// Decide, from a hostapd probe's combined stdout+stderr, whether it rejected
/// the `karma` directive (i.e. it is not the patched build).
fn probe_rejects_karma(output: &str) -> bool {
    output.contains(KARMA_UNSUPPORTED_MARKER)
}

fn check_hostapd_karma_support() -> Result<(), String> {
    use std::io::Write;
    use std::process::Command;

    let mut probe = std::env::temp_dir();
    probe.push(format!("wifleet_karma_probe_{}.conf", std::process::id()));
    {
        let mut f = std::fs::File::create(&probe)
            .map_err(|e| format!("could not create hostapd probe config: {e}"))?;
        f.write_all(b"karma=1\n")
            .map_err(|e| format!("could not write hostapd probe config: {e}"))?;
    }
    // Delete the probe config whatever happens below.
    let _probe_guard = FileCleanupGuard::new(probe.to_string_lossy().into_owned());

    match Command::new("hostapd").arg(&probe).output() {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Err(
            "`hostapd` was not found on PATH. The Karma rogue AP needs the patched \
             hostapd — build it with ./scripts/build-hostapd.sh --install (see \
             agent/DEPENDENCIES.md)."
                .to_string(),
        ),
        Err(e) => Err(format!("could not run hostapd to check Karma support: {e}")),
        Ok(out) => {
            let combined = format!(
                "{}{}",
                String::from_utf8_lossy(&out.stdout),
                String::from_utf8_lossy(&out.stderr)
            );
            if probe_rejects_karma(&combined) {
                Err(
                    "The installed `hostapd` does not support Karma (it rejects the \
                     `karma` directive). Build and install the patched hostapd from the \
                     third_party/hostapd-karma submodule: ./scripts/build-hostapd.sh \
                     --install (see agent/DEPENDENCIES.md)."
                        .to_string(),
                )
            } else {
                Ok(())
            }
        }
    }
}

// ==================== Request / Response Types ====================

#[derive(Deserialize)]
pub struct ManaRequest {
    pub interface: String,
    pub channel: u8,
    pub ssid: Option<String>,
    pub karma_enabled: Option<bool>,
    pub loud_mode: Option<bool>,
    pub karma_loud_interval: Option<u32>,
    pub karma_ssid_list: Option<Vec<String>>,
    pub bssid: Option<String>,
    pub security: Option<String>, // "open", "wpa", "wpa2", "wpa3", "wpa-eap"
    pub password: Option<String>,
    // EAP settings
    pub eap_enabled: Option<bool>,
    pub cert_name: Option<String>,
    pub eap_methods: Option<Vec<String>>,
    pub inner_auth_methods: Option<Vec<String>>,
    pub eap_users: Option<Vec<super::certs::EapUserEntry>>,
}

#[derive(Serialize)]
pub struct ManaResponse {
    pub success: bool,
    pub message: String,
    pub pid: Option<u32>,
    pub config_path: Option<String>,
    pub ssid_log_path: Option<String>,
}

#[derive(Deserialize)]
pub struct StopManaRequest {
    pub interface: Option<String>,
}

// ==================== EAP Credential Type ====================

#[derive(Serialize, Deserialize, Clone)]
pub struct EapCredential {
    pub identity: String,
    pub method: String,
    pub challenge: Option<String>,
    pub response: Option<String>,
    pub password: Option<String>,
    pub hashcat_cmd: Option<String>,
    pub client_mac: String,
    // [A13] None when epoch cannot be parsed — preserves forensic accuracy
    // instead of substituting Utc::now() which is misleading.
    pub timestamp: Option<String>,
}

// ==================== Start Attack ====================

pub async fn mana_attack(
    Json(payload): Json<ManaRequest>,
) -> Result<Json<ManaResponse>, StatusCode> {
    use std::fs::{self, File};
    use std::io::Write;
    use std::process::Command;

    // [A2] Validate interface name — prevents path traversal and regex injection
    if !super::common::is_valid_interface_name(&payload.interface) {
        return Ok(Json(ManaResponse {
            success: false,
            message:
                "Invalid interface name. Only alphanumeric, '-' and '_' allowed (max 15 chars)."
                    .to_string(),
            pid: None,
            config_path: None,
            ssid_log_path: None,
        }));
    }

    // [A5] Acquire per-interface lock to prevent concurrent start/stop races
    let iface_lock = get_interface_lock(&payload.interface);
    let _iface_guard = iface_lock.lock().await;

    // Validate channel
    if payload.channel == 0 || payload.channel > 165 {
        return Ok(Json(ManaResponse {
            success: false,
            message: "Invalid channel (1-165)".to_string(),
            pid: None,
            config_path: None,
            ssid_log_path: None,
        }));
    }

    // Validate password if security requires it
    let security = payload.security.as_deref().unwrap_or("open").to_lowercase();
    let eap_enabled = payload.eap_enabled.unwrap_or(false) || security == "wpa-eap";

    if !eap_enabled && security != "open" {
        if let Some(ref password) = payload.password {
            if security == "wep" {
                // WEP keys: 5 or 13 ASCII chars, or 10 or 26 hex digits
                let len = password.len();
                let is_hex = password.chars().all(|c| c.is_ascii_hexdigit());
                let valid = len == 5 || len == 13 || (is_hex && (len == 10 || len == 26));
                if !valid {
                    return Ok(Json(ManaResponse {
                        success: false,
                        message: "WEP key must be 5 or 13 ASCII characters, or 10 or 26 hex digits"
                            .to_string(),
                        pid: None,
                        config_path: None,
                        ssid_log_path: None,
                    }));
                }
            } else if password.len() < 8 || password.len() > 63 {
                return Ok(Json(ManaResponse {
                    success: false,
                    message: "Password must be 8-63 characters for WPA/WPA2/WPA3".to_string(),
                    pid: None,
                    config_path: None,
                    ssid_log_path: None,
                }));
            }
        } else {
            return Ok(Json(ManaResponse {
                success: false,
                message: "Password/key required for WEP/WPA/WPA2/WPA3 security".to_string(),
                pid: None,
                config_path: None,
                ssid_log_path: None,
            }));
        }

        if !["wep", "wpa", "wpa2", "wpa3"].contains(&security.as_str()) {
            return Ok(Json(ManaResponse {
                success: false,
                message: "Invalid security type. Use: open, wep, wpa, wpa2, wpa3, or wpa-eap"
                    .to_string(),
                pid: None,
                config_path: None,
                ssid_log_path: None,
            }));
        }
    }

    // Validate certificates exist when EAP is enabled
    if eap_enabled {
        let cert_name = payload.cert_name.as_deref().unwrap_or("default");
        if super::certs::get_cert_dir(cert_name).is_none() {
            return Ok(Json(ManaResponse {
                success: false,
                message: format!(
                    "Certificate set '{}' not found. Generate certificates first in Setup tab.",
                    cert_name
                ),
                pid: None,
                config_path: None,
                ssid_log_path: None,
            }));
        }
    }

    // [compat] Fail fast — and before we touch the interface — if the hostapd
    // on PATH isn't the Karma-patched build. Otherwise it would abort at config
    // parse with a fatal "unknown configuration item" after we'd already flipped
    // the interface into AP mode.
    if let Err(msg) = check_hostapd_karma_support() {
        return Ok(Json(ManaResponse {
            success: false,
            message: msg,
            pid: None,
            config_path: None,
            ssid_log_path: None,
        }));
    }

    // Create config directory
    if let Err(e) = fs::create_dir_all(WORK_DIR) {
        return Ok(Json(ManaResponse {
            success: false,
            message: format!("Failed to create config directory: {}", e),
            pid: None,
            config_path: None,
            ssid_log_path: None,
        }));
    }

    let ssid = payload
        .ssid
        .clone()
        .unwrap_or_else(|| "Free WiFi".to_string());
    let loud_mode = payload.loud_mode.unwrap_or(false);

    // Write SSID list file (or create empty one for dynamic population in loud mode)
    let ssid_list_path = format!("{}/karma_ssid_list_{}.txt", WORK_DIR, payload.interface);
    if let Some(ref ssid_list) = payload.karma_ssid_list {
        if !ssid_list.is_empty() {
            let content = ssid_list.join("\n");
            if let Err(e) = fs::write(&ssid_list_path, &content) {
                tracing::warn!("Failed to write SSID list file: {}", e);
            }
        } else if loud_mode {
            // Create empty file so hostapd recognizes the directive
            // [A3] Log error instead of silently discarding
            if let Err(e) = fs::write(&ssid_list_path, "") {
                tracing::warn!("Failed to create empty SSID list file: {}", e);
            }
        }
    } else if loud_mode {
        // Create empty file — will be populated dynamically from probe responses
        // [A3] Log error instead of silently discarding
        if let Err(e) = fs::write(&ssid_list_path, "") {
            tracing::warn!("Failed to create empty SSID list file: {}", e);
        }
    }

    // Write EAP users file if EAP is enabled
    if eap_enabled {
        let eap_users_path = format!("{}/eap_users_{}.conf", WORK_DIR, payload.interface);
        if let Err(e) = super::certs::write_eap_users_file(
            &eap_users_path,
            payload.eap_methods.as_deref(),
            payload.inner_auth_methods.as_deref(),
            payload.eap_users.as_deref(),
        )
        .await
        {
            tracing::warn!("Failed to write EAP users file: {}", e);
        }
    }

    // Generate hostapd config
    let config_path = format!("{}/hostapd_{}.conf", WORK_DIR, payload.interface);
    let config_content =
        config::generate_hostapd_config(&payload, &ssid, loud_mode, &ssid_list_path);

    let mut file = match File::create(&config_path) {
        Ok(f) => f,
        Err(e) => {
            return Ok(Json(ManaResponse {
                success: false,
                message: format!("Failed to create config file: {}", e),
                pid: None,
                config_path: None,
                ssid_log_path: None,
            }));
        }
    };

    if let Err(e) = file.write_all(config_content.as_bytes()) {
        return Ok(Json(ManaResponse {
            success: false,
            message: format!("Failed to write config: {}", e),
            pid: None,
            config_path: None,
            ssid_log_path: None,
        }));
    }

    // [A10] RAII guard: deletes config file if hostapd fails to start.
    // Disarmed on successful launch so the running hostapd can use it.
    let mut config_guard = FileCleanupGuard::new(config_path.clone());

    // Kill any existing hostapd on this interface.
    // [A3] Log errors on critical commands instead of silently discarding.
    // [P1.3] `payload.interface` is validated via is_valid_interface_name() at handler entry
    // (line 207), so regex metacharacters cannot reach the pattern. The previous wildcard
    // `hostapd.*{iface}` was over-broad (any cmdline containing "hostapd" then the iface
    // string would die). We anchor on the literal config-path the launcher writes below
    // (`hostapd_{iface}.conf`) — that string is unique per interface and only appears in
    // our own spawned hostapd argv. Defence-in-depth: re-assert the validator here.
    if !super::common::is_valid_interface_name(&payload.interface) {
        return Ok(Json(ManaResponse {
            success: false,
            message: format!("Invalid interface name: {}", payload.interface),
            pid: None,
            config_path: None,
            ssid_log_path: None,
        }));
    }
    let pkill_pattern = format!("hostapd_{}\\.conf", payload.interface);
    if let Err(e) = Command::new("pkill").args(["-f", &pkill_pattern]).output() {
        tracing::warn!(
            "Failed to pkill existing hostapd on {}: {}",
            payload.interface,
            e
        );
    }

    // Stop any existing event listener for this interface
    events::stop_event_listener(&payload.interface);

    // Set interface to AP mode
    // [A3] Log errors on interface configuration commands
    if let Err(e) = Command::new("ip")
        .args(["link", "set", &payload.interface, "down"])
        .output()
    {
        tracing::warn!("Failed to bring down {}: {}", payload.interface, e);
    }

    if let Err(e) = Command::new("iw")
        .args(["dev", &payload.interface, "set", "type", "__ap"])
        .output()
    {
        tracing::warn!("Failed to set {} to AP mode: {}", payload.interface, e);
    }

    if let Err(e) = Command::new("ip")
        .args(["link", "set", &payload.interface, "up"])
        .output()
    {
        tracing::warn!("Failed to bring up {}: {}", payload.interface, e);
    }

    // [D4] BSSID is set exclusively via hostapd's `bssid=` directive in
    // generate_hostapd_config(). The old `ip link set <iface> address` call
    // was removed because it fought with hostapd's own BSSID handling and
    // could leave the interface with a stale MAC if hostapd crashed.

    tracing::debug!("Executing: hostapd {}", config_path);
    match Command::new("hostapd")
        .args([&config_path])
        .stderr(std::process::Stdio::piped())
        .spawn()
    {
        Ok(mut child) => {
            // Wait briefly to detect early crashes
            std::thread::sleep(std::time::Duration::from_millis(500));
            match child.try_wait() {
                Ok(Some(status)) => {
                    let stderr_msg = child
                        .stderr
                        .take()
                        .and_then(|mut se| {
                            let mut buf = String::new();
                            std::io::Read::read_to_string(&mut se, &mut buf).ok()?;
                            Some(buf)
                        })
                        .unwrap_or_default();
                    let detail = if stderr_msg.trim().is_empty() {
                        format!("exit code: {}", status)
                    } else {
                        stderr_msg.lines().take(3).collect::<Vec<_>>().join("; ")
                    };
                    Ok(Json(ManaResponse {
                        success: false,
                        message: format!("hostapd exited immediately: {}", detail),
                        pid: None,
                        config_path: Some(config_path),
                        ssid_log_path: None,
                    }))
                }
                Ok(None) => {
                    // [A10] Hostapd started successfully — keep the config file
                    config_guard.disarm();
                    // Still running — start event listener
                    let interface_clone = payload.interface.clone();
                    let ssid_list_path_for_listener = if loud_mode {
                        Some(ssid_list_path.clone())
                    } else {
                        None
                    };
                    let (_handle, stop_tx) = super::hostapd_ctrl::spawn_event_listener(
                        interface_clone.clone(),
                        loud_mode,
                        ssid_list_path_for_listener,
                    );
                    if let Ok(mut listeners) = EVENT_LISTENERS.lock() {
                        listeners.insert(interface_clone, stop_tx);
                    }

                    let child_pid = child.id();
                    let karma_on = payload.karma_enabled.unwrap_or(false);
                    let attack_type = if karma_on {
                        super::attack_registry::ATTACK_MANA
                    } else {
                        super::attack_registry::ATTACK_EVIL_TWIN
                    };
                    let target = Some(format!("ssid={} iface={}", ssid, payload.interface));
                    let _attack_id = super::attack_registry::register(
                        attack_type,
                        child,
                        target,
                        Some(payload.interface.clone()),
                    );

                    let mode = if loud_mode { "loud" } else { "quiet" };
                    let eap_info = if eap_enabled {
                        " + EAP credential capture"
                    } else {
                        ""
                    };
                    Ok(Json(ManaResponse {
                        success: true,
                        message: format!(
                            "Rogue AP started ({} mode{}): SSID '{}' on {} channel {}",
                            mode, eap_info, ssid, payload.interface, payload.channel
                        ),
                        pid: Some(child_pid),
                        config_path: Some(config_path),
                        ssid_log_path: None,
                    }))
                }
                Err(e) => Ok(Json(ManaResponse {
                    success: false,
                    message: format!("Failed to check hostapd status: {}", e),
                    pid: None,
                    config_path: Some(config_path),
                    ssid_log_path: None,
                })),
            }
        }
        Err(e) => Ok(Json(ManaResponse {
            success: false,
            message: format!("Failed to start hostapd: {}", e),
            pid: None,
            config_path: None,
            ssid_log_path: None,
        })),
    }
}

// ==================== Stop Attack ====================

pub async fn stop_mana_attack(Json(payload): Json<StopManaRequest>) -> Json<StopAttackResponse> {
    use std::process::Command;

    // [A2] Validate interface name if provided
    if let Some(ref iface) = payload.interface
        && !super::common::is_valid_interface_name(iface)
    {
        return Json(StopAttackResponse {
            success: false,
            message:
                "Invalid interface name. Only alphanumeric, '-' and '_' allowed (max 15 chars)."
                    .to_string(),
        });
    }

    // [A5] Acquire per-interface lock to prevent concurrent start/stop races
    let iface_lock = payload
        .interface
        .as_ref()
        .map(|iface| get_interface_lock(iface));
    let _iface_guard = match &iface_lock {
        Some(lock) => Some(lock.lock().await),
        None => None,
    };

    // Stop event listener if we know the interface
    if let Some(ref iface) = payload.interface {
        events::stop_event_listener(iface);
    }

    // Try graceful shutdown via socket first
    let mut terminated_via_socket = false;
    if let Some(ref iface) = payload.interface
        && let Ok(ctrl) = HostapdCtrl::connect(iface).await
        && ctrl.terminate().await.unwrap_or(false)
    {
        terminated_via_socket = true;
        tracing::info!("Terminated hostapd via socket for {}", iface);
    }

    // If socket TERMINATE didn't work and we have a PID, try connecting by scanning interfaces
    if !terminated_via_socket {
        if let Some(ref iface) = payload.interface {
            tracing::warn!(
                "Socket TERMINATE failed for {}, hostapd may already be stopped",
                iface
            );
        } else {
            // No interface specified — collect interfaces, stop listeners, then terminate via socket
            let ifaces_to_terminate: Vec<String> = if let Ok(mut listeners) = EVENT_LISTENERS.lock()
            {
                listeners
                    .drain()
                    .map(|(iface, stop_tx)| {
                        // [A3] Log if stop signal fails to send
                        if let Err(e) = stop_tx.send(true) {
                            tracing::warn!(
                                "Failed to send stop signal for event listener on {}: {}",
                                iface,
                                e
                            );
                        }
                        iface
                    })
                    .collect()
            } else {
                vec![]
            };
            for iface in &ifaces_to_terminate {
                if let Ok(ctrl) = HostapdCtrl::connect(iface).await {
                    // [A3] Log termination result
                    if let Err(e) = ctrl.terminate().await {
                        tracing::warn!("Failed to terminate hostapd on {}: {}", iface, e);
                    }
                }
            }
        }
    }

    // Restore interface to monitor mode if we know the interface
    if let Some(ref iface) = payload.interface {
        // Give hostapd a moment to release the interface
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;

        // [A3] Log errors on interface restore commands
        if let Err(e) = Command::new("ip")
            .args(["link", "set", iface, "down"])
            .output()
        {
            tracing::warn!("Failed to bring down {} during restore: {}", iface, e);
        }
        if let Err(e) = Command::new("iw")
            .args(["dev", iface, "set", "type", "monitor"])
            .output()
        {
            tracing::warn!("Failed to restore {} to monitor mode: {}", iface, e);
        }
        if let Err(e) = Command::new("ip")
            .args(["link", "set", iface, "up"])
            .output()
        {
            tracing::warn!("Failed to bring up {} after restore: {}", iface, e);
        }
    }

    // Remove from attack registry — drops Child handles, zombie reaper cleans
    // up exit status. Also kills any dhcp_server or other attack tied to this
    // interface so the unified active-attacks listing stays accurate.
    let drained = if let Some(ref iface) = payload.interface {
        super::attack_registry::remove_by_interface(iface)
    } else if let Ok(map) = super::attack_registry::ATTACKS.lock() {
        let ids: Vec<String> = map
            .values()
            .filter(|r| {
                matches!(
                    r.attack_type,
                    super::attack_registry::ATTACK_MANA
                        | super::attack_registry::ATTACK_EVIL_TWIN
                        | super::attack_registry::ATTACK_DHCP_SERVER
                )
            })
            .map(|r| r.id.clone())
            .collect();
        drop(map);
        ids.into_iter()
            .filter_map(|id| super::attack_registry::remove(&id))
            .collect()
    } else {
        Vec::new()
    };
    for mut rec in drained {
        let _ = rec.child.kill();
        let _ = rec.child.try_wait();
    }

    // [A8] Clean up event log and lock entries for the stopped interface
    if let Some(ref iface) = payload.interface {
        cleanup_interface_state(iface);
        // Tear down the NAT/forwarding tunnel (D13) for this interface. The tcpdump
        // capture, being a tracked child, was already killed by remove_by_interface above.
        crate::web::network::teardown_for_interface(iface);
    }

    Json(StopAttackResponse {
        success: true,
        message: if terminated_via_socket {
            "Stopped Rogue AP gracefully via control socket".to_string()
        } else {
            "Stopped Rogue AP process".to_string()
        },
    })
}

// ==================== Logs ====================

#[derive(Serialize)]
pub struct ManaLogEntry {
    pub ssid: String,
    pub client_mac: String,
    pub timestamp: String,
}

// [A1] Per-event SSID probe-response entry, derived from the `karma_probe_resp`
// event log. Unlike `probed_ssids` (a deduplicated SSID list), this preserves
// the per-MAC, per-timestamp granularity needed to build a forensic timeline.
#[derive(Serialize)]
pub struct SsidProbeLogEntry {
    pub timestamp: String,
    pub ssid: String,
    pub client_mac: String,
}

#[derive(Serialize)]
pub struct ManaLogsResponse {
    pub probed_ssids: Vec<String>,
    pub connected_clients: Vec<ManaLogEntry>,
    // [A1] Detailed SSID probe-response timeline (timestamp + spoofed SSID + client MAC).
    pub ssid_probe_log: Vec<SsidProbeLogEntry>,
    // [A1] Handshake summary parsed from mana_wpa.hccapx.
    pub handshakes: Vec<CapturedHandshake>,
    pub handshakes_count: u32,
    pub handshake_file: Option<String>,
    pub handshake_file_size: Option<u64>,
    // [A1] EAP credentials parsed from karma_creds_<iface>.log.
    pub eap_credentials: Vec<EapCredential>,
    // [A1] Raw lines from legacy mana_creds.txt (plain-text WPA/WPA2 captures).
    // Capped at MAX_RAW_CRED_LINES to bound response size.
    pub raw_credentials: Vec<String>,
    pub raw_credentials_count: u32,
    pub raw_credentials_truncated: bool,
    pub credentials_file: Option<String>,
}

// [A1] Cap on raw mana_creds.txt lines returned in a single response, to
// keep the JSON payload bounded even if the file grows unexpectedly large.
const MAX_RAW_CRED_LINES: usize = 1000;

// [A2] Download the mana_wpa.hccapx capture file. Optional query parameters
// `bssid` and `client_mac` filter to lines matching either or both — useful
// for downloading the hashes for a single (BSSID, station) pair without
// pulling the whole capture. Both accept colon-separated MACs (case-insensitive)
// or bare hex; the comparison is normalized.
#[derive(Deserialize)]
pub struct DownloadHandshakesQuery {
    pub bssid: Option<String>,
    pub client_mac: Option<String>,
}

// ==================== Status ====================

#[derive(Serialize, Deserialize, Clone)]
pub struct ManaClientInfo {
    pub mac_address: String,
    pub signal_strength: i8,
    pub connected_time: String,
    pub disconnected_time: Option<String>,
    pub inactive_time: u32,
    pub rx_bytes: u64,
    pub tx_bytes: u64,
    pub rx_packets: u32,
    pub tx_packets: u32,
    pub vendor: String,
    pub is_connected: bool,
    // [D30] SSID the client used in its Association Request SSID IE, captured
    // from hostapd's KARMA-ASSOC control event. None when the AP isn't running
    // Karma, or before the first assoc event has arrived.
    #[serde(default)]
    pub attempted_ssid: Option<String>,
}

#[derive(Serialize, Clone)]
pub struct CapturedHandshake {
    pub bssid: String,
    pub client_mac: String,
    pub ssid: String,
    pub message_pair: String,
}

#[derive(Serialize)]
pub struct ManaCapturedData {
    pub handshakes_captured: u32,
    pub handshake_file: Option<String>,
    pub handshakes: Vec<CapturedHandshake>,
    pub credentials_captured: u32,
    pub credentials_file: Option<String>,
    pub probed_ssids: Vec<String>,
    pub eap_credentials: Vec<EapCredential>,
}

#[derive(Serialize)]
pub struct WpsStatusInfo {
    pub status: String,
    pub raw: std::collections::HashMap<String, String>,
}

#[derive(Serialize)]
pub struct ManaStatusResponse {
    pub running: bool,
    pub state: String,
    pub interface: String,
    pub ssid: Option<String>,
    pub bssid: Option<String>,
    pub channel: Option<u8>,
    pub frequency: Option<u32>,
    pub security: String,
    pub karma_enabled: bool,
    pub loud_mode: bool,
    pub karma_loud_interval: Option<u32>,
    pub karma_ssid_list: Vec<String>,
    /// SSIDs currently loaded in hostapd for loud-mode broadcast (from
    /// `KARMA_STATUS karma_ssid_count`). May differ from `karma_ssid_list.len()`
    /// if the file changed but `KARMA_RELOAD_SSIDS` hasn't run yet.
    pub karma_ssid_count: u32,
    pub eap_enabled: bool,
    pub num_sta_associated: u32,
    pub num_sta_authenticated: u32,
    pub connected_clients: Vec<ManaClientInfo>,
    pub client_count: u32,
    pub historical_clients: Vec<ManaClientInfo>,
    pub total_clients_seen: u32,
    pub captured_data: ManaCapturedData,
    pub event_log: Vec<EventLogEntry>,
    pub wps_status: Option<WpsStatusInfo>,
}

// ==================== Hostapd Control Handlers ====================

// ==================== Ping / Alive Check ====================

#[derive(Serialize)]
pub struct PingResponse {
    pub alive: bool,
    pub interface: String,
}

// ==================== Event Log ====================

#[derive(Serialize)]
pub struct EventLogResponse {
    pub events: Vec<EventLogEntry>,
}

// ==================== Clear Data Endpoints ====================

#[derive(Deserialize)]
pub struct ClearDataRequest {
    pub interface: String,
}

// ==================== Hostapd Control Handlers ====================

#[derive(Deserialize)]
pub struct ClientActionRequest {
    pub interface: String,
    pub mac: String,
}

#[derive(Serialize)]
pub struct ActionResponse {
    pub success: bool,
    pub message: String,
}

pub async fn deauth_client(Json(payload): Json<ClientActionRequest>) -> Json<ActionResponse> {
    // [A2] Validate interface name and MAC before they reach the control socket
    if !super::common::is_valid_interface_name(&payload.interface) {
        return Json(ActionResponse {
            success: false,
            message: "Invalid interface name".to_string(),
        });
    }
    if !super::common::is_valid_mac(&payload.mac) {
        return Json(ActionResponse {
            success: false,
            message: "Invalid MAC address".to_string(),
        });
    }
    match HostapdCtrl::connect(&payload.interface).await {
        Ok(ctrl) => match ctrl.deauthenticate(&payload.mac).await {
            Ok(true) => Json(ActionResponse {
                success: true,
                message: format!("Deauthenticated {}", payload.mac),
            }),
            _ => Json(ActionResponse {
                success: false,
                message: format!("Failed to deauthenticate {}", payload.mac),
            }),
        },
        Err(e) => Json(ActionResponse {
            success: false,
            message: format!("Cannot connect to hostapd: {}", e),
        }),
    }
}

pub async fn disassociate_client(Json(payload): Json<ClientActionRequest>) -> Json<ActionResponse> {
    // [A2] Validate interface name and MAC before they reach the control socket
    if !super::common::is_valid_interface_name(&payload.interface) {
        return Json(ActionResponse {
            success: false,
            message: "Invalid interface name".to_string(),
        });
    }
    if !super::common::is_valid_mac(&payload.mac) {
        return Json(ActionResponse {
            success: false,
            message: "Invalid MAC address".to_string(),
        });
    }
    match HostapdCtrl::connect(&payload.interface).await {
        Ok(ctrl) => match ctrl.disassociate(&payload.mac).await {
            Ok(true) => Json(ActionResponse {
                success: true,
                message: format!("Disassociated {}", payload.mac),
            }),
            _ => Json(ActionResponse {
                success: false,
                message: format!("Failed to disassociate {}", payload.mac),
            }),
        },
        Err(e) => Json(ActionResponse {
            success: false,
            message: format!("Cannot connect to hostapd: {}", e),
        }),
    }
}

/// Send a QoS-null frame to a client to check whether it is still responsive
/// (hostapd `POLL_STA`). Useful to prune stale associations from the UI.
pub async fn poll_client(Json(payload): Json<ClientActionRequest>) -> Json<ActionResponse> {
    // [A2] Validate interface name
    if !super::common::is_valid_interface_name(&payload.interface) {
        return Json(ActionResponse {
            success: false,
            message: "Invalid interface name".to_string(),
        });
    }
    if !super::common::is_valid_mac(&payload.mac) {
        return Json(ActionResponse {
            success: false,
            message: "Invalid MAC address".to_string(),
        });
    }
    match HostapdCtrl::connect(&payload.interface).await {
        Ok(ctrl) => match ctrl.poll_sta(&payload.mac).await {
            Ok(true) => Json(ActionResponse {
                success: true,
                message: format!("Polled {}", payload.mac),
            }),
            _ => Json(ActionResponse {
                success: false,
                message: format!("Failed to poll {}", payload.mac),
            }),
        },
        Err(e) => Json(ActionResponse {
            success: false,
            message: format!("Cannot connect to hostapd: {}", e),
        }),
    }
}

/// Stop AP operation on the interface via hostapd `STOP_AP` (beacons off,
/// clients disconnected) without terminating the daemon, so the control socket
/// stays up and the AP can be brought back with `enable_ap` (`ENABLE`).
pub async fn stop_ap(Json(payload): Json<InterfaceRequest>) -> Json<ActionResponse> {
    // [A2] Validate interface name
    if !super::common::is_valid_interface_name(&payload.interface) {
        return Json(ActionResponse {
            success: false,
            message: "Invalid interface name".to_string(),
        });
    }
    match HostapdCtrl::connect(&payload.interface).await {
        Ok(ctrl) => match ctrl.stop_ap().await {
            Ok(true) => Json(ActionResponse {
                success: true,
                message: "AP stopped".to_string(),
            }),
            _ => Json(ActionResponse {
                success: false,
                message: "Failed to stop AP".to_string(),
            }),
        },
        Err(e) => Json(ActionResponse {
            success: false,
            message: format!("Cannot connect to hostapd: {}", e),
        }),
    }
}

#[derive(Deserialize)]
pub struct AclRequest {
    pub interface: String,
    pub list_type: String, // "accept" or "deny"
    pub action: String,    // "ADD", "DEL", "SHOW", "CLEAR"
    pub mac: Option<String>,
}

#[derive(Serialize)]
pub struct AclResponse {
    pub success: bool,
    pub message: String,
    pub entries: Vec<String>,
}

pub async fn manage_acl(Json(payload): Json<AclRequest>) -> Json<AclResponse> {
    // [A2] Validate interface name
    if !super::common::is_valid_interface_name(&payload.interface) {
        return Json(AclResponse {
            success: false,
            message: "Invalid interface name".to_string(),
            entries: Vec::new(),
        });
    }
    // [A2] ADD/DEL carry a MAC that reaches the control socket — validate it.
    // (SHOW/CLEAR take no MAC.) Compared case-insensitively to match the
    // action verbs the dashboard sends.
    let action_upper = payload.action.to_uppercase();
    if matches!(action_upper.as_str(), "ADD" | "DEL" | "ADD_MAC" | "DEL_MAC")
        && !payload
            .mac
            .as_deref()
            .is_some_and(super::common::is_valid_mac)
    {
        return Json(AclResponse {
            success: false,
            message: "Invalid or missing MAC address".to_string(),
            entries: Vec::new(),
        });
    }
    match HostapdCtrl::connect(&payload.interface).await {
        Ok(ctrl) => {
            let result = match payload.list_type.as_str() {
                "accept" => {
                    ctrl.accept_acl(&payload.action, payload.mac.as_deref())
                        .await
                }
                "deny" => ctrl.deny_acl(&payload.action, payload.mac.as_deref()).await,
                _ => Err("Invalid list_type. Use 'accept' or 'deny'.".to_string()),
            };

            match result {
                Ok(resp) => {
                    let is_show = action_upper == "SHOW";
                    let entries: Vec<String> = if is_show {
                        resp.lines()
                            .map(|l| l.trim().to_string())
                            .filter(|l| !l.is_empty() && l != "OK")
                            .collect()
                    } else {
                        Vec::new()
                    };
                    Json(AclResponse {
                        // [A9] Use exact match instead of contains() to avoid false positives
                        success: resp.trim() == "OK" || is_show,
                        message: resp.trim().to_string(),
                        entries,
                    })
                }
                Err(e) => Json(AclResponse {
                    success: false,
                    message: e,
                    entries: Vec::new(),
                }),
            }
        }
        Err(e) => Json(AclResponse {
            success: false,
            message: format!("Cannot connect to hostapd: {}", e),
            entries: Vec::new(),
        }),
    }
}

#[derive(Deserialize)]
pub struct InterfaceRequest {
    pub interface: String,
}

pub async fn enable_ap(Json(payload): Json<InterfaceRequest>) -> Json<ActionResponse> {
    // [A2] Validate interface name
    if !super::common::is_valid_interface_name(&payload.interface) {
        return Json(ActionResponse {
            success: false,
            message: "Invalid interface name".to_string(),
        });
    }
    match HostapdCtrl::connect(&payload.interface).await {
        Ok(ctrl) => match ctrl.enable().await {
            Ok(true) => Json(ActionResponse {
                success: true,
                message: "AP enabled".to_string(),
            }),
            _ => Json(ActionResponse {
                success: false,
                message: "Failed to enable AP".to_string(),
            }),
        },
        Err(e) => Json(ActionResponse {
            success: false,
            message: format!("Cannot connect to hostapd: {}", e),
        }),
    }
}

pub async fn disable_ap(Json(payload): Json<InterfaceRequest>) -> Json<ActionResponse> {
    // [A2] Validate interface name
    if !super::common::is_valid_interface_name(&payload.interface) {
        return Json(ActionResponse {
            success: false,
            message: "Invalid interface name".to_string(),
        });
    }
    match HostapdCtrl::connect(&payload.interface).await {
        Ok(ctrl) => match ctrl.disable().await {
            Ok(true) => Json(ActionResponse {
                success: true,
                message: "AP disabled".to_string(),
            }),
            _ => Json(ActionResponse {
                success: false,
                message: "Failed to disable AP".to_string(),
            }),
        },
        Err(e) => Json(ActionResponse {
            success: false,
            message: format!("Cannot connect to hostapd: {}", e),
        }),
    }
}

// ==================== WPS Handlers ====================

#[derive(Deserialize)]
pub struct WpsPinRequest {
    pub interface: String,
    pub uuid: String,
    pub pin: String,
}

pub async fn wps_pin(Json(payload): Json<WpsPinRequest>) -> Json<ActionResponse> {
    // [A2] Validate interface name
    if !super::common::is_valid_interface_name(&payload.interface) {
        return Json(ActionResponse {
            success: false,
            message: "Invalid interface name".to_string(),
        });
    }
    match HostapdCtrl::connect(&payload.interface).await {
        Ok(ctrl) => match ctrl.wps_pin(&payload.uuid, &payload.pin).await {
            Ok(resp) => Json(ActionResponse {
                success: !resp.contains("FAIL"),
                message: resp.trim().to_string(),
            }),
            Err(e) => Json(ActionResponse {
                success: false,
                message: e,
            }),
        },
        Err(e) => Json(ActionResponse {
            success: false,
            message: format!("Cannot connect to hostapd: {}", e),
        }),
    }
}

#[derive(Deserialize)]
pub struct WpsCheckPinRequest {
    pub interface: String,
    pub pin: String,
}

pub async fn wps_check_pin(Json(payload): Json<WpsCheckPinRequest>) -> Json<ActionResponse> {
    // [A2] Validate interface name
    if !super::common::is_valid_interface_name(&payload.interface) {
        return Json(ActionResponse {
            success: false,
            message: "Invalid interface name".to_string(),
        });
    }
    match HostapdCtrl::connect(&payload.interface).await {
        Ok(ctrl) => match ctrl.wps_check_pin(&payload.pin).await {
            Ok(resp) => Json(ActionResponse {
                success: !resp.contains("FAIL"),
                message: resp.trim().to_string(),
            }),
            Err(e) => Json(ActionResponse {
                success: false,
                message: e,
            }),
        },
        Err(e) => Json(ActionResponse {
            success: false,
            message: format!("Cannot connect to hostapd: {}", e),
        }),
    }
}

pub async fn wps_pbc(Json(payload): Json<InterfaceRequest>) -> Json<ActionResponse> {
    // [A2] Validate interface name
    if !super::common::is_valid_interface_name(&payload.interface) {
        return Json(ActionResponse {
            success: false,
            message: "Invalid interface name".to_string(),
        });
    }
    match HostapdCtrl::connect(&payload.interface).await {
        Ok(ctrl) => match ctrl.wps_pbc().await {
            Ok(true) => Json(ActionResponse {
                success: true,
                message: "WPS PBC initiated".to_string(),
            }),
            _ => Json(ActionResponse {
                success: false,
                message: "WPS PBC failed".to_string(),
            }),
        },
        Err(e) => Json(ActionResponse {
            success: false,
            message: format!("Cannot connect to hostapd: {}", e),
        }),
    }
}

pub async fn wps_cancel(Json(payload): Json<InterfaceRequest>) -> Json<ActionResponse> {
    // [A2] Validate interface name
    if !super::common::is_valid_interface_name(&payload.interface) {
        return Json(ActionResponse {
            success: false,
            message: "Invalid interface name".to_string(),
        });
    }
    match HostapdCtrl::connect(&payload.interface).await {
        Ok(ctrl) => match ctrl.wps_cancel().await {
            Ok(true) => Json(ActionResponse {
                success: true,
                message: "WPS cancelled".to_string(),
            }),
            _ => Json(ActionResponse {
                success: false,
                message: "WPS cancel failed".to_string(),
            }),
        },
        Err(e) => Json(ActionResponse {
            success: false,
            message: format!("Cannot connect to hostapd: {}", e),
        }),
    }
}

pub async fn wps_get_status(Path(interface): Path<String>) -> Json<ActionResponse> {
    // [A2] Validate interface name from path parameter
    if !super::common::is_valid_interface_name(&interface) {
        return Json(ActionResponse {
            success: false,
            message: "Invalid interface name".to_string(),
        });
    }
    match HostapdCtrl::connect(&interface).await {
        Ok(ctrl) => match ctrl.wps_get_status().await {
            Ok(status) => {
                let status_str = status
                    .iter()
                    .map(|(k, v)| format!("{}={}", k, v))
                    .collect::<Vec<_>>()
                    .join(", ");
                Json(ActionResponse {
                    success: true,
                    message: status_str,
                })
            }
            Err(e) => Json(ActionResponse {
                success: false,
                message: e,
            }),
        },
        Err(e) => Json(ActionResponse {
            success: false,
            message: format!("Cannot connect to hostapd: {}", e),
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::{KARMA_UNSUPPORTED_MARKER, probe_rejects_karma};

    #[test]
    fn detects_stock_hostapd_rejecting_karma() {
        // What a stock hostapd prints when it hits the `karma` directive.
        let stock = format!(
            "Line 1: {}\nErrors found in configuration file 'probe.conf'\n",
            KARMA_UNSUPPORTED_MARKER
        );
        assert!(probe_rejects_karma(&stock));
    }

    #[test]
    fn accepts_patched_hostapd_output() {
        // Patched build accepts `karma`, then fails later for an unrelated
        // reason (no/invalid interface) — no "unknown ... 'karma'" line.
        let patched = "nl80211: Could not read interface '' flags: No such device\n\
                       Could not read interface information.\n";
        assert!(!probe_rejects_karma(patched));
        // Clean run with no complaint about karma at all.
        assert!(!probe_rejects_karma(""));
    }
}
