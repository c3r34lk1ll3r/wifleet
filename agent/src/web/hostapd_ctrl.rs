use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use tokio::net::UnixDatagram;
use tokio::time::{Duration, timeout};

static SOCKET_COUNTER: AtomicU32 = AtomicU32::new(0);

const HOSTAPD_CTRL_DIR: &str = "/var/run/hostapd";
const RECV_TIMEOUT: Duration = Duration::from_secs(10);
const RECV_BUF_SIZE: usize = 8192;
/// [RF-A2] Hard cap on the dynamic loud-mode karma SSID list. Each newly-probed
/// SSID is appended to the list file + an in-memory set and triggers a full
/// `KARMA_RELOAD_SSIDS` (hostapd re-reads the whole file, O(n²) overall). The
/// probed SSID is attacker-controlled off the air, so without a cap a client
/// probing many unique SSIDs grows the file/set/CPU without bound. Once the cap
/// is hit, further new SSIDs are ignored (a few hundred spoof targets is already
/// far past the point of diminishing returns for an evil-twin).
const MAX_KARMA_SSIDS: usize = 512;

/// Client for communicating with hostapd via its Unix control socket.
///
/// Protocol: Unix datagram socket (SOCK_DGRAM).
/// Server socket: /var/run/hostapd/<interface>
/// Client socket: /tmp/hostapd_ctrl_agent_<pid>_<counter>
pub struct HostapdCtrl {
    socket: UnixDatagram,
    local_path: PathBuf,
}

impl HostapdCtrl {
    /// Connect to hostapd control interface for the given interface.
    pub async fn connect(interface: &str) -> Result<Self, String> {
        let server_path = format!("{}/{}", HOSTAPD_CTRL_DIR, interface);

        // Check that the server socket exists
        if !tokio::fs::try_exists(&server_path).await.unwrap_or(false) {
            return Err(format!(
                "hostapd control socket not found at {}",
                server_path
            ));
        }

        let counter = SOCKET_COUNTER.fetch_add(1, Ordering::Relaxed);
        let local_path = PathBuf::from(format!(
            "/tmp/hostapd_ctrl_agent_{}_{counter}",
            std::process::id()
        ));

        // Clean up stale socket file if it exists
        let _ = tokio::fs::remove_file(&local_path).await;

        let socket = UnixDatagram::bind(&local_path).map_err(|e| {
            format!(
                "Failed to bind local socket at {}: {}",
                local_path.display(),
                e
            )
        })?;

        socket.connect(&server_path).map_err(|e| {
            let _ = std::fs::remove_file(&local_path);
            format!("Failed to connect to hostapd at {}: {}", server_path, e)
        })?;

        Ok(Self { socket, local_path })
    }

    /// Send a command and wait for the response (up to 10s timeout).
    pub async fn request(&self, cmd: &str) -> Result<String, String> {
        self.socket
            .send(cmd.as_bytes())
            .await
            .map_err(|e| format!("Failed to send command '{}': {}", cmd, e))?;

        let mut buf = vec![0u8; RECV_BUF_SIZE];
        let n = timeout(RECV_TIMEOUT, self.socket.recv(&mut buf))
            .await
            .map_err(|_| format!("Timeout waiting for response to '{}'", cmd))?
            .map_err(|e| format!("Failed to receive response to '{}': {}", cmd, e))?;

        let resp = String::from_utf8_lossy(&buf[..n]).to_string();
        // Do NOT log the response body: STATUS/GET_CONFIG/KARMA-EAP replies can
        // carry captured credentials. Log only the command and byte count.
        tracing::trace!("hostapd cmd={} → {} bytes", cmd, n);
        if n == RECV_BUF_SIZE {
            tracing::warn!(
                "Response to '{}' filled the {}-byte buffer — likely truncated",
                cmd,
                RECV_BUF_SIZE
            );
        }
        Ok(resp)
    }

    /// Send PING and verify PONG response.
    pub async fn ping(&self) -> Result<bool, String> {
        let resp = self.request("PING").await?;
        Ok(resp.trim() == "PONG")
    }

    /// Get AP status (key=value pairs).
    pub async fn status(&self) -> Result<HostapdStatus, String> {
        let resp = self.request("STATUS").await?;
        Ok(HostapdStatus::parse(&resp))
    }

    /// Get running configuration.
    pub async fn get_config(&self) -> Result<std::collections::HashMap<String, String>, String> {
        let resp = self.request("GET_CONFIG").await?;
        Ok(parse_key_value_response(&resp))
    }

    /// Get all connected stations using STA-FIRST / STA-NEXT iteration.
    pub async fn all_sta(&self) -> Result<Vec<StationInfo>, String> {
        let mut stations = Vec::new();

        // STA-FIRST returns the first station's data (MAC on first line, then key=value)
        let first_resp = self.request("STA-FIRST").await?;
        let trimmed = first_resp.trim();
        if trimmed.is_empty() || trimmed == "FAIL" || trimmed == "UNKNOWN COMMAND" {
            return Ok(stations);
        }

        // Parse the first station and extract its MAC
        if let Some(sta) = StationInfo::parse_single(&first_resp) {
            let mac = sta.mac_address.clone();
            stations.push(sta);

            // Iterate with STA-NEXT <mac>
            let mut current_mac = mac;
            loop {
                let resp = self.request(&format!("STA-NEXT {}", current_mac)).await?;
                let trimmed = resp.trim();
                if trimmed.is_empty() || trimmed == "FAIL" || trimmed == "UNKNOWN COMMAND" {
                    break;
                }
                if let Some(sta) = StationInfo::parse_single(&resp) {
                    current_mac = sta.mac_address.clone();
                    stations.push(sta);
                } else {
                    break;
                }
            }
        }

        Ok(stations)
    }

    /// Get karma-specific status.
    pub async fn karma_status(&self) -> Result<KarmaStatus, String> {
        let resp = self.request("KARMA_STATUS").await?;
        Ok(KarmaStatus::parse(&resp))
    }

    /// Deauthenticate a station by MAC address.
    pub async fn deauthenticate(&self, mac: &str) -> Result<bool, String> {
        let resp = self.request(&format!("DEAUTHENTICATE {}", mac)).await?;
        Ok(resp.trim() == "OK")
    }

    /// Disassociate a station by MAC address.
    pub async fn disassociate(&self, mac: &str) -> Result<bool, String> {
        let resp = self.request(&format!("DISASSOCIATE {}", mac)).await?;
        Ok(resp.trim() == "OK")
    }

    /// Enable AP on the interface.
    pub async fn enable(&self) -> Result<bool, String> {
        let resp = self.request("ENABLE").await?;
        Ok(resp.trim() == "OK")
    }

    /// Disable AP on the interface (disconnects all stations).
    pub async fn disable(&self) -> Result<bool, String> {
        let resp = self.request("DISABLE").await?;
        Ok(resp.trim() == "OK")
    }

    /// Graceful shutdown of hostapd (same as SIGTERM).
    pub async fn terminate(&self) -> Result<bool, String> {
        let resp = self.request("TERMINATE").await?;
        Ok(resp.trim() == "OK")
    }

    /// Manage accept ACL. action: "ADD", "DEL", "SHOW", "CLEAR".
    pub async fn accept_acl(&self, action: &str, mac: Option<&str>) -> Result<String, String> {
        self.request(&build_acl_cmd("ACCEPT_ACL", action, mac)?)
            .await
    }

    /// Manage deny ACL. action: "ADD", "DEL", "SHOW", "CLEAR".
    pub async fn deny_acl(&self, action: &str, mac: Option<&str>) -> Result<String, String> {
        self.request(&build_acl_cmd("DENY_ACL", action, mac)?).await
    }

    /// Send a QoS-null frame to a station to check whether it is still responsive.
    pub async fn poll_sta(&self, mac: &str) -> Result<bool, String> {
        let resp = self.request(&format!("POLL_STA {}", mac)).await?;
        Ok(resp.trim() == "OK")
    }

    /// Stop AP operation on the interface (without terminating the daemon).
    pub async fn stop_ap(&self) -> Result<bool, String> {
        let resp = self.request("STOP_AP").await?;
        Ok(resp.trim() == "OK")
    }

    /// Add a WPS PIN enrollee.
    pub async fn wps_pin(&self, uuid: &str, pin: &str) -> Result<String, String> {
        self.request(&format!("WPS_PIN {} {}", uuid, pin)).await
    }

    /// Verify WPS PIN checksum.
    pub async fn wps_check_pin(&self, pin: &str) -> Result<String, String> {
        self.request(&format!("WPS_CHECK_PIN {}", pin)).await
    }

    /// Initiate WPS Push Button Configuration.
    pub async fn wps_pbc(&self) -> Result<bool, String> {
        let resp = self.request("WPS_PBC").await?;
        Ok(resp.trim() == "OK")
    }

    /// Cancel ongoing WPS operation.
    pub async fn wps_cancel(&self) -> Result<bool, String> {
        let resp = self.request("WPS_CANCEL").await?;
        Ok(resp.trim() == "OK")
    }

    /// Get WPS status.
    pub async fn wps_get_status(
        &self,
    ) -> Result<std::collections::HashMap<String, String>, String> {
        let resp = self.request("WPS_GET_STATUS").await?;
        Ok(parse_key_value_response(&resp))
    }
}

impl Drop for HostapdCtrl {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.local_path);
    }
}

// ==================== Parsed Response Types ====================

/// Parsed response from the STATUS command.
#[derive(Debug, Clone, Default, serde::Serialize)]
pub struct HostapdStatus {
    pub state: String,
    pub ssid: String,
    pub freq: u32,
    pub channel: u8,
    pub bssid: String,
    pub num_sta_associated: u32,
    pub num_sta_authenticated: u32,
    /// All raw key=value pairs from the response
    pub raw: std::collections::HashMap<String, String>,
}

impl HostapdStatus {
    fn parse(response: &str) -> Self {
        let raw = parse_key_value_response(response);
        Self {
            state: raw.get("state").cloned().unwrap_or_default(),
            ssid: raw
                .get("ssid[0]")
                .or_else(|| raw.get("ssid"))
                .cloned()
                .unwrap_or_default(),
            freq: raw.get("freq").and_then(|v| v.parse().ok()).unwrap_or(0),
            channel: raw.get("channel").and_then(|v| v.parse().ok()).unwrap_or(0),
            bssid: raw
                .get("bssid[0]")
                .or_else(|| raw.get("bssid"))
                .cloned()
                .unwrap_or_default(),
            num_sta_associated: raw
                .get("num_sta_associated")
                .and_then(|v| v.parse().ok())
                .unwrap_or(0),
            num_sta_authenticated: raw
                .get("num_sta_authenticated")
                .and_then(|v| v.parse().ok())
                .unwrap_or(0),
            raw,
        }
    }
}

/// Parsed station info from STA-FIRST / STA-NEXT responses.
#[derive(Debug, Clone, Default, serde::Serialize)]
pub struct StationInfo {
    pub mac_address: String,
    pub flags: String,
    pub aid: u32,
    pub capability: String,
    pub listen_interval: u32,
    pub signal: i32,
    pub connected_time: u64,
    pub inactive_msec: u64,
    pub rx_bytes: u64,
    pub tx_bytes: u64,
    pub rx_packets: u64,
    pub tx_packets: u64,
    pub tx_rate_info: String,
    pub rx_rate_info: String,
    pub raw: std::collections::HashMap<String, String>,
}

impl StationInfo {
    /// Parse a single station response from STA-FIRST or STA-NEXT.
    /// Format: MAC on first line, then key=value pairs.
    fn parse_single(response: &str) -> Option<Self> {
        Self::parse_all(response).into_iter().next()
    }

    fn parse_all(response: &str) -> Vec<Self> {
        let mut stations = Vec::new();
        let mut current_mac: Option<String> = None;
        let mut current_fields = std::collections::HashMap::new();

        for line in response.lines() {
            let line = line.trim();
            if line.is_empty() {
                // End of a station block
                if let Some(mac) = current_mac.take() {
                    stations.push(Self::from_fields(mac, &current_fields));
                    current_fields.clear();
                }
                continue;
            }

            if line.contains('=') {
                // Key=value pair for current station
                if let Some((key, value)) = line.split_once('=') {
                    current_fields.insert(key.to_string(), value.to_string());
                }
            } else if line.len() == 17 && line.chars().filter(|c| *c == ':').count() == 5 {
                // MAC address line — start of a new station block
                if let Some(mac) = current_mac.take() {
                    stations.push(Self::from_fields(mac, &current_fields));
                    current_fields.clear();
                }
                current_mac = Some(line.to_uppercase());
            }
        }

        // Don't forget the last station if no trailing empty line
        if let Some(mac) = current_mac {
            stations.push(Self::from_fields(mac, &current_fields));
        }

        stations
    }

    fn from_fields(mac: String, fields: &std::collections::HashMap<String, String>) -> Self {
        Self {
            mac_address: mac,
            flags: fields.get("flags").cloned().unwrap_or_default(),
            aid: fields.get("aid").and_then(|v| v.parse().ok()).unwrap_or(0),
            capability: fields.get("capability").cloned().unwrap_or_default(),
            listen_interval: fields
                .get("listen_interval")
                .and_then(|v| v.parse().ok())
                .unwrap_or(0),
            signal: fields
                .get("signal")
                .and_then(|v| v.parse().ok())
                .unwrap_or(0),
            connected_time: fields
                .get("connected_time")
                .and_then(|v| v.parse().ok())
                .unwrap_or(0),
            inactive_msec: fields
                .get("inactive_msec")
                .and_then(|v| v.parse().ok())
                .unwrap_or(0),
            rx_bytes: fields
                .get("rx_bytes")
                .and_then(|v| v.parse().ok())
                .unwrap_or(0),
            tx_bytes: fields
                .get("tx_bytes")
                .and_then(|v| v.parse().ok())
                .unwrap_or(0),
            rx_packets: fields
                .get("rx_packets")
                .and_then(|v| v.parse().ok())
                .unwrap_or(0),
            tx_packets: fields
                .get("tx_packets")
                .and_then(|v| v.parse().ok())
                .unwrap_or(0),
            tx_rate_info: fields.get("tx_rate_info").cloned().unwrap_or_default(),
            rx_rate_info: fields.get("rx_rate_info").cloned().unwrap_or_default(),
            raw: fields.clone(),
        }
    }
}

/// Parsed karma status from KARMA_STATUS command.
#[derive(Debug, Clone, Default, serde::Serialize)]
pub struct KarmaStatus {
    pub karma_enabled: bool,
    pub karma_loud: bool,
    pub karma_loud_interval: u32,
    /// Number of SSIDs currently loaded for loud-mode broadcast
    /// (from the fork's `karma_ssid_count` field).
    pub karma_ssid_count: u32,
    pub num_sta: u32,
    pub raw: std::collections::HashMap<String, String>,
}

impl KarmaStatus {
    fn parse(response: &str) -> Self {
        let raw = parse_key_value_response(response);
        Self {
            karma_enabled: raw.get("karma_enabled").is_some_and(|v| v == "1"),
            karma_loud: raw.get("karma_loud").is_some_and(|v| v == "1"),
            karma_loud_interval: raw
                .get("karma_loud_interval")
                .and_then(|v| v.parse().ok())
                .unwrap_or(500),
            karma_ssid_count: raw
                .get("karma_ssid_count")
                .and_then(|v| v.parse().ok())
                .unwrap_or(0),
            num_sta: raw.get("num_sta").and_then(|v| v.parse().ok()).unwrap_or(0),
            raw,
        }
    }
}

// ==================== Event Parsing ====================

/// Represents an event received from hostapd via the ATTACH mechanism.
#[derive(Debug, Clone, serde::Serialize)]
pub enum HostapdEvent {
    StaConnected {
        mac: String,
        ip_addr: Option<String>,
    },
    StaDisconnected {
        mac: String,
    },
    KarmaProbeResp {
        mac: String,
        spoofed_ssid: String,
        signal: i32,
    },
    KarmaAuth {
        mac: String,
    },
    KarmaAssoc {
        mac: String,
        ssid: String,
    },
    KarmaEapIdentity {
        mac: String,
        identity: String,
    },
    KarmaEapCred {
        mac: String,
        method: String,
        data: String,
    },
    Unknown(String),
}

impl HostapdEvent {
    /// Parse a raw event line from hostapd.
    /// Event lines may have a priority prefix like `<3>EVENT ...`
    pub fn parse(line: &str) -> Self {
        // Strip priority prefix if present (e.g., "<3>")
        let event_str = if line.starts_with('<') {
            line.find('>').map(|i| &line[i + 1..]).unwrap_or(line)
        } else {
            line
        };

        if let Some(rest) = event_str.strip_prefix("AP-STA-CONNECTED ") {
            let parts: Vec<&str> = rest.split_whitespace().collect();
            let mac = parts.first().unwrap_or(&"").to_uppercase();
            let ip_addr = parts
                .iter()
                .find_map(|p| p.strip_prefix("ip_addr=").map(|v| v.to_string()));
            Self::StaConnected { mac, ip_addr }
        } else if let Some(rest) = event_str.strip_prefix("AP-STA-DISCONNECTED ") {
            let mac = rest.split_whitespace().next().unwrap_or("").to_uppercase();
            Self::StaDisconnected { mac }
        } else if let Some(rest) = event_str.strip_prefix("KARMA-PROBE-RESP ") {
            let fields = parse_event_fields(rest);
            Self::KarmaProbeResp {
                mac: fields.get("sa").cloned().unwrap_or_default().to_uppercase(),
                spoofed_ssid: fields.get("spoofed_ssid").cloned().unwrap_or_default(),
                signal: fields
                    .get("signal")
                    .and_then(|v| v.parse().ok())
                    .unwrap_or(0),
            }
        } else if let Some(rest) = event_str.strip_prefix("KARMA-AUTH ") {
            let fields = parse_event_fields(rest);
            Self::KarmaAuth {
                mac: fields.get("sa").cloned().unwrap_or_default().to_uppercase(),
            }
        } else if let Some(rest) = event_str.strip_prefix("KARMA-ASSOC ") {
            let fields = parse_event_fields(rest);
            Self::KarmaAssoc {
                mac: fields.get("sa").cloned().unwrap_or_default().to_uppercase(),
                ssid: fields.get("ssid").cloned().unwrap_or_default(),
            }
        } else if let Some(rest) = event_str.strip_prefix("KARMA-EAP-IDENTITY ") {
            let fields = parse_event_fields(rest);
            Self::KarmaEapIdentity {
                mac: fields.get("sa").cloned().unwrap_or_default().to_uppercase(),
                identity: fields.get("identity").cloned().unwrap_or_default(),
            }
        } else if let Some(rest) = event_str.strip_prefix("KARMA-EAP-CRED ") {
            // Format: sa=aa:bb:cc:dd:ee:ff method=EAP-TTLS challenge=a1:b2:c3 response=d4:e5:f6...
            let fields = parse_event_fields(rest);
            let mac = fields.get("sa").cloned().unwrap_or_default().to_uppercase();
            let method = fields.get("method").cloned().unwrap_or_default();
            // Everything after method=... is the credential data
            let data = rest
                .find("method=")
                .and_then(|i| {
                    let after = &rest[i..];
                    after.find(' ').map(|j| after[j + 1..].to_string())
                })
                .unwrap_or_default();
            Self::KarmaEapCred { mac, method, data }
        } else {
            Self::Unknown(event_str.to_string())
        }
    }
}

// ==================== Helpers ====================

/// Build an `ACCEPT_ACL` / `DENY_ACL` control command, translating the generic
/// dashboard action verbs to the subcommands the hostapd fork expects.
///
/// The fork's `ctrl_iface.c` uses `ADD_MAC <mac>` / `DEL_MAC <mac>` (not the
/// bare `ADD` / `DEL` the dashboard sends), and `SHOW` / `CLEAR` take no MAC.
/// Returns an `Err` for an unrecognized action or a missing MAC on ADD/DEL so
/// the caller can report a clear failure instead of sending a malformed command.
fn build_acl_cmd(list: &str, action: &str, mac: Option<&str>) -> Result<String, String> {
    match action.to_uppercase().as_str() {
        "ADD" | "ADD_MAC" => {
            let m = mac.ok_or("ADD requires a MAC address")?;
            Ok(format!("{list} ADD_MAC {m}"))
        }
        "DEL" | "DEL_MAC" => {
            let m = mac.ok_or("DEL requires a MAC address")?;
            Ok(format!("{list} DEL_MAC {m}"))
        }
        "SHOW" => Ok(format!("{list} SHOW")),
        "CLEAR" => Ok(format!("{list} CLEAR")),
        other => Err(format!("Invalid ACL action '{other}'")),
    }
}

/// Parse key=value response lines into a HashMap.
fn parse_key_value_response(response: &str) -> std::collections::HashMap<String, String> {
    let mut map = std::collections::HashMap::new();
    for line in response.lines() {
        let line = line.trim();
        if let Some((key, value)) = line.split_once('=') {
            map.insert(key.to_string(), value.to_string());
        }
    }
    map
}

/// Parse space-separated key=value fields from an event line.
fn parse_event_fields(line: &str) -> std::collections::HashMap<String, String> {
    let mut map = std::collections::HashMap::new();
    for token in line.split_whitespace() {
        if let Some((key, value)) = token.split_once('=') {
            map.insert(key.to_string(), value.to_string());
        }
    }
    map
}

// ==================== Event Listener ====================

/// Spawn a background task that listens for hostapd events via a separate ATTACH connection.
/// Returns a handle that can be used to stop the listener.
///
/// When `loud_mode` is true and `ssid_list_path` is provided, the listener will
/// dynamically append newly-probed SSIDs to the list file and tell hostapd to
/// reload it via the `KARMA_RELOAD_SSIDS` control command.
pub fn spawn_event_listener(
    interface: String,
    loud_mode: bool,
    ssid_list_path: Option<String>,
) -> (
    tokio::task::JoinHandle<()>,
    tokio::sync::watch::Sender<bool>,
) {
    let (stop_tx, mut stop_rx) = tokio::sync::watch::channel(false);

    let handle = tokio::spawn(async move {
        // Wait briefly for the socket to appear
        tokio::time::sleep(Duration::from_millis(500)).await;

        let ctrl = match HostapdCtrl::connect(&interface).await {
            Ok(c) => c,
            Err(e) => {
                tracing::warn!("Event listener failed to connect for {}: {}", interface, e);
                return;
            }
        };

        // Send ATTACH to subscribe to events
        match ctrl.request("ATTACH").await {
            Ok(resp) if resp.trim() == "OK" => {
                tracing::info!("Event listener attached to hostapd on {}", interface);
            }
            Ok(resp) => {
                tracing::warn!(
                    "Event listener ATTACH rejected for {}: {}",
                    interface,
                    resp.trim()
                );
                return;
            }
            Err(e) => {
                tracing::warn!("Event listener ATTACH failed for {}: {}", interface, e);
                return;
            }
        }

        // Open a separate command connection for sending KARMA_RELOAD_SSIDS
        // (we can't reuse the ATTACH socket for commands while waiting for events)
        let cmd_ctrl = if loud_mode && ssid_list_path.is_some() {
            match HostapdCtrl::connect(&interface).await {
                Ok(c) => Some(c),
                Err(e) => {
                    tracing::warn!(
                        "Event listener: failed to open command socket for SSID reload: {}",
                        e
                    );
                    None
                }
            }
        } else {
            None
        };

        // Track known SSIDs so we only reload when something new appears
        let mut known_ssids: HashSet<String> = ssid_list_path
            .as_ref()
            .and_then(|p| std::fs::read_to_string(p).ok())
            .map(|content| {
                content
                    .lines()
                    .filter(|l| !l.is_empty())
                    .map(|s| s.to_string())
                    .collect()
            })
            .unwrap_or_default();
        // [RF-A2] Log only the first time we hit the SSID cap, not once per probe.
        let mut karma_cap_warned = false;

        let mut buf = vec![0u8; RECV_BUF_SIZE];

        loop {
            tokio::select! {
                _ = stop_rx.changed() => {
                    if *stop_rx.borrow() {
                        // Send DETACH before stopping
                        let _ = ctrl.request("DETACH").await;
                        tracing::info!("Event listener stopped for {}", interface);
                        return;
                    }
                }
                result = ctrl.socket.recv(&mut buf) => {
                    match result {
                        Ok(n) => {
                            let line = String::from_utf8_lossy(&buf[..n]).to_string();
                            let event = HostapdEvent::parse(&line);

                            // Log the event
                            let (etype, msg, details) = match &event {
                                HostapdEvent::StaConnected { mac, ip_addr } => {
                                    tracing::info!("[{}] STA connected: {}", interface, mac);
                                    crate::notifications::notify_rogue_ap_client_connected(
                                        interface.clone(), mac.to_string(), 0,
                                        chrono::Utc::now().to_rfc3339(),
                                    );
                                    ("sta_connected", format!("Client connected: {}", mac), ip_addr.clone())
                                }
                                HostapdEvent::StaDisconnected { mac } => {
                                    tracing::info!("[{}] STA disconnected: {}", interface, mac);
                                    ("sta_disconnected", format!("Client disconnected: {}", mac), None)
                                }
                                HostapdEvent::KarmaEapCred { mac, method, data } => {
                                    tracing::info!("[{}] EAP cred: {} {} {}", interface, mac, method, data);
                                    ("eap_credential", format!("EAP credential captured from {}", mac), Some(format!("{} {}", method, data)))
                                }
                                HostapdEvent::KarmaProbeResp { mac, spoofed_ssid, signal } => {
                                    tracing::debug!("[{}] Karma probe resp: {} -> {}", interface, mac, spoofed_ssid);

                                    // Dynamic loud-mode: append new SSID to list file and reload
                                    if loud_mode
                                        && let (Some(path), Some(cmd)) = (&ssid_list_path, &cmd_ctrl)
                                        && !known_ssids.contains(spoofed_ssid)
                                    {
                                        if known_ssids.len() >= MAX_KARMA_SSIDS {
                                            // [RF-A2] Cap reached — stop growing the list/file and
                                            // skip the reload so a flood of unique probed SSIDs
                                            // can't exhaust memory/disk/CPU. Warn once.
                                            if !karma_cap_warned {
                                                tracing::warn!(
                                                    "[{}] Karma SSID list hit cap ({}); ignoring further new SSIDs",
                                                    interface, MAX_KARMA_SSIDS
                                                );
                                                karma_cap_warned = true;
                                            }
                                        } else {
                                            // New SSID under the cap — record, append to file, reload.
                                            known_ssids.insert(spoofed_ssid.clone());
                                            use std::io::Write;
                                            if let Ok(mut f) = std::fs::OpenOptions::new()
                                                .create(true).append(true).open(path)
                                            {
                                                let _ = writeln!(f, "{}", spoofed_ssid);
                                            }
                                            match cmd.request("KARMA_RELOAD_SSIDS").await {
                                                Ok(resp) => tracing::info!(
                                                    "[{}] Reloaded SSID list after new probe '{}': {}",
                                                    interface, spoofed_ssid, resp.trim()
                                                ),
                                                Err(e) => tracing::warn!(
                                                    "[{}] Failed to reload SSID list: {}",
                                                    interface, e
                                                ),
                                            }
                                        }
                                    }

                                    ("karma_probe_resp", format!("Spoofed '{}' for {}", spoofed_ssid, mac), Some(format!("signal={}", signal)))
                                }
                                HostapdEvent::KarmaAuth { mac } => {
                                    tracing::debug!("[{}] Karma auth: {}", interface, mac);
                                    ("karma_auth", format!("Karma auth from {}", mac), None)
                                }
                                HostapdEvent::KarmaAssoc { mac, ssid } => {
                                    tracing::info!("[{}] Karma assoc: {} -> {}", interface, mac, ssid);
                                    // [D30] Record the assoc-request SSID so get_mana_status()
                                    // can decorate this client's ManaClientInfo with it.
                                    super::mana::record_karma_assoc_ssid(&interface, mac, ssid);
                                    ("karma_assoc", format!("Client {} associated (SSID: {})", mac, ssid), None)
                                }
                                HostapdEvent::KarmaEapIdentity { mac, identity } => {
                                    tracing::info!("[{}] EAP identity: {} = {}", interface, mac, identity);
                                    ("eap_identity", format!("EAP identity '{}' from {}", identity, mac), None)
                                }
                                HostapdEvent::Unknown(raw) => {
                                    tracing::debug!("[{}] Unknown event: {}", interface, raw);
                                    ("unknown", raw.clone(), None)
                                }
                            };
                            super::mana::push_event_log(&interface, etype, &msg, details);
                        }
                        Err(e) => {
                            tracing::warn!(
                                "Event listener recv error on {}: {}",
                                interface, e
                            );
                            break;
                        }
                    }
                }
            }
        }
    });

    (handle, stop_tx)
}

#[cfg(test)]
mod tests {
    use super::*;

    // RB2 regression: the fork's ctrl_iface expects ADD_MAC/DEL_MAC, not the
    // bare ADD/DEL the dashboard sends. A regression here silently no-ops the
    // ACL (hostapd returns FAIL / UNKNOWN COMMAND).
    #[test]
    fn acl_cmd_translates_add_del_to_mac_variants() {
        assert_eq!(
            build_acl_cmd("ACCEPT_ACL", "ADD", Some("00:11:22:33:44:55")).unwrap(),
            "ACCEPT_ACL ADD_MAC 00:11:22:33:44:55"
        );
        assert_eq!(
            build_acl_cmd("DENY_ACL", "del", Some("aa:bb:cc:dd:ee:ff")).unwrap(),
            "DENY_ACL DEL_MAC aa:bb:cc:dd:ee:ff"
        );
        // Already-correct verbs pass through.
        assert_eq!(
            build_acl_cmd("ACCEPT_ACL", "ADD_MAC", Some("00:11:22:33:44:55")).unwrap(),
            "ACCEPT_ACL ADD_MAC 00:11:22:33:44:55"
        );
    }

    #[test]
    fn acl_cmd_show_and_clear_take_no_mac() {
        assert_eq!(
            build_acl_cmd("ACCEPT_ACL", "SHOW", None).unwrap(),
            "ACCEPT_ACL SHOW"
        );
        assert_eq!(
            build_acl_cmd("DENY_ACL", "CLEAR", None).unwrap(),
            "DENY_ACL CLEAR"
        );
    }

    #[test]
    fn acl_cmd_rejects_bad_action_and_missing_mac() {
        assert!(build_acl_cmd("ACCEPT_ACL", "ADD", None).is_err());
        assert!(build_acl_cmd("ACCEPT_ACL", "bogus", Some("00:11:22:33:44:55")).is_err());
    }

    #[test]
    fn karma_status_parses_fork_fields() {
        let resp = "karma_enabled=1\nkarma_loud=1\nkarma_loud_interval=750\n\
                    karma_ssid_count=4\nnum_sta=2\n";
        let ks = KarmaStatus::parse(resp);
        assert!(ks.karma_enabled);
        assert!(ks.karma_loud);
        assert_eq!(ks.karma_loud_interval, 750);
        assert_eq!(ks.karma_ssid_count, 4);
        assert_eq!(ks.num_sta, 2);
    }

    #[test]
    fn status_reads_indexed_ssid_and_bssid() {
        let resp = "state=ENABLED\nssid[0]=FreeWiFi\nbssid[0]=00:11:22:33:44:55\n\
                    freq=2437\nchannel=6\nnum_sta_associated=3\n";
        let st = HostapdStatus::parse(resp);
        assert_eq!(st.state, "ENABLED");
        assert_eq!(st.ssid, "FreeWiFi");
        assert_eq!(st.bssid, "00:11:22:33:44:55");
        assert_eq!(st.channel, 6);
        assert_eq!(st.num_sta_associated, 3);
    }

    #[test]
    fn event_parses_karma_assoc_and_eap_cred() {
        match HostapdEvent::parse("<3>KARMA-ASSOC sa=aa:bb:cc:dd:ee:ff ssid=Starbucks") {
            HostapdEvent::KarmaAssoc { mac, ssid } => {
                assert_eq!(mac, "AA:BB:CC:DD:EE:FF");
                assert_eq!(ssid, "Starbucks");
            }
            other => panic!("expected KarmaAssoc, got {:?}", other),
        }
        match HostapdEvent::parse("KARMA-EAP-CRED sa=aa:bb:cc:dd:ee:ff method=EAP-TTLS foo=bar") {
            HostapdEvent::KarmaEapCred { mac, method, .. } => {
                assert_eq!(mac, "AA:BB:CC:DD:EE:FF");
                assert_eq!(method, "EAP-TTLS");
            }
            other => panic!("expected KarmaEapCred, got {:?}", other),
        }
    }
}
