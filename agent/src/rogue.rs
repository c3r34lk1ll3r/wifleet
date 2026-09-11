use chrono::Utc;
use once_cell::sync::Lazy;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use uuid::Uuid;

use crate::beacon::store::lock_or_recover;

// ---------------------------------------------------------------------------
// Data structures
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WhitelistEntry {
    pub id: String,
    /// The SSID that is considered legitimate.
    pub ssid: String,
    /// Specific BSSID of the legitimate AP. Empty string = "any BSSID for this SSID".
    pub bssid: String,
    /// Expected security type, e.g. "WPA2-PSK/CCMP". Empty = do not check security.
    pub security: String,
    /// Expected channel. None = do not check channel.
    pub channel: Option<u8>,
    pub added_at: String,
    pub notes: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RogueAlert {
    pub id: String,
    /// One of: "evil_twin", "downgrade_attack", "suspicious_channel",
    ///          "unknown_ssid", "karma_attack"
    pub alert_type: String,
    pub ssid: String,
    pub bssid: String,
    pub details: String,
    /// "high", "medium", or "low"
    pub severity: String,
    pub timestamp: String,
    pub dismissed: bool,
    pub extra: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DetectionConfig {
    /// Fire "unknown_ssid" alerts when a non-whitelisted SSID is seen
    /// (only effective when the whitelist is non-empty).
    #[serde(default)]
    pub alert_unknown_ssids: bool,
    /// Number of distinct SSIDs a single BSSID must respond to before a
    /// karma/MANA alert is fired.
    #[serde(default = "default_karma_threshold")]
    pub karma_threshold: usize,

    // Per-attack enable/disable toggles
    #[serde(default = "default_true")]
    pub detect_evil_twin: bool,
    #[serde(default = "default_true")]
    pub detect_downgrade: bool,
    #[serde(default = "default_true")]
    pub detect_suspicious_channel: bool,
    #[serde(default = "default_true")]
    pub detect_karma: bool,
    #[serde(default = "default_true")]
    pub detect_deauth_flood: bool,
    #[serde(default = "default_true")]
    pub detect_beacon_flood: bool,
    #[serde(default = "default_true")]
    pub detect_auth_flood: bool,
    #[serde(default = "default_true")]
    pub detect_wps_bruteforce: bool,
    #[serde(default = "default_true")]
    pub detect_disassoc_flood: bool,
    #[serde(default = "default_true")]
    pub detect_probe_flood: bool,
    #[serde(default = "default_true")]
    pub detect_ssid_spoofing: bool,
    #[serde(default = "default_true")]
    pub detect_rapid_bssid_change: bool,
    #[serde(default = "default_true")]
    pub detect_null_probe_resp: bool,
    #[serde(default = "default_true")]
    pub detect_assoc_flood: bool,
    #[serde(default = "default_true")]
    pub detect_rts_cts_abuse: bool,
    #[serde(default = "default_true")]
    pub detect_pmkid_attack: bool,
    #[serde(default = "default_true")]
    pub detect_client_targeted_deauth: bool,
    #[serde(default = "default_true")]
    pub detect_probe_resp_flood: bool,
    #[serde(default = "default_true")]
    pub detect_hidden_ssid_enum: bool,
    #[serde(default = "default_true")]
    pub detect_signal_anomaly: bool,

    // Configurable thresholds
    #[serde(default = "default_deauth_threshold")]
    pub deauth_threshold: usize,
    #[serde(default = "default_deauth_window")]
    pub deauth_window_secs: i64,
    #[serde(default = "default_beacon_flood_threshold")]
    pub beacon_flood_threshold: usize,
    #[serde(default = "default_beacon_flood_window")]
    pub beacon_flood_window_secs: i64,
    #[serde(default = "default_auth_flood_threshold")]
    pub auth_flood_threshold: usize,
    #[serde(default = "default_auth_flood_window")]
    pub auth_flood_window_secs: i64,
    #[serde(default = "default_wps_threshold")]
    pub wps_threshold: usize,
    #[serde(default = "default_wps_window")]
    pub wps_window_secs: i64,
    #[serde(default = "default_disassoc_threshold")]
    pub disassoc_threshold: usize,
    #[serde(default = "default_disassoc_window")]
    pub disassoc_window_secs: i64,
    #[serde(default = "default_probe_flood_threshold")]
    pub probe_flood_threshold: usize,
    #[serde(default = "default_probe_flood_window")]
    pub probe_flood_window_secs: i64,
    #[serde(default = "default_rapid_bssid_threshold")]
    pub rapid_bssid_threshold: usize,
    #[serde(default = "default_rapid_bssid_window")]
    pub rapid_bssid_window_secs: i64,
    #[serde(default = "default_null_probe_resp_threshold")]
    pub null_probe_resp_threshold: usize,
    #[serde(default = "default_null_probe_resp_window")]
    pub null_probe_resp_window_secs: i64,
    #[serde(default = "default_assoc_flood_threshold")]
    pub assoc_flood_threshold: usize,
    #[serde(default = "default_assoc_flood_window")]
    pub assoc_flood_window_secs: i64,
    #[serde(default = "default_rts_cts_threshold")]
    pub rts_cts_threshold: usize,
    #[serde(default = "default_rts_cts_window")]
    pub rts_cts_window_secs: i64,
    #[serde(default = "default_pmkid_threshold")]
    pub pmkid_threshold: usize,
    #[serde(default = "default_pmkid_window")]
    pub pmkid_window_secs: i64,
    #[serde(default = "default_client_deauth_threshold")]
    pub client_deauth_threshold: usize,
    #[serde(default = "default_client_deauth_window")]
    pub client_deauth_window_secs: i64,
    #[serde(default = "default_probe_resp_flood_threshold")]
    pub probe_resp_flood_threshold: usize,
    #[serde(default = "default_probe_resp_flood_window")]
    pub probe_resp_flood_window_secs: i64,
    #[serde(default = "default_hidden_ssid_enum_threshold")]
    pub hidden_ssid_enum_threshold: usize,
    #[serde(default = "default_hidden_ssid_enum_window")]
    pub hidden_ssid_enum_window_secs: i64,
    /// RSSI deviation in dBm from baseline median to consider anomalous.
    #[serde(default = "default_signal_anomaly_deviation")]
    pub signal_anomaly_deviation: i8,
    /// Minimum number of signal history samples required before baseline is valid.
    #[serde(default = "default_signal_anomaly_min_samples")]
    pub signal_anomaly_min_samples: usize,
    /// Number of consecutive anomalous readings before firing an alert.
    #[serde(default = "default_signal_anomaly_consecutive")]
    pub signal_anomaly_consecutive: usize,
}

fn default_true() -> bool {
    true
}
fn default_karma_threshold() -> usize {
    3
}
fn default_deauth_threshold() -> usize {
    10
}
fn default_deauth_window() -> i64 {
    10
}
fn default_beacon_flood_threshold() -> usize {
    20
}
fn default_beacon_flood_window() -> i64 {
    10
}
fn default_auth_flood_threshold() -> usize {
    15
}
fn default_auth_flood_window() -> i64 {
    10
}
fn default_wps_threshold() -> usize {
    5
}
fn default_wps_window() -> i64 {
    30
}
fn default_disassoc_threshold() -> usize {
    10
}
fn default_disassoc_window() -> i64 {
    10
}
fn default_probe_flood_threshold() -> usize {
    50
}
fn default_probe_flood_window() -> i64 {
    10
}
fn default_rapid_bssid_threshold() -> usize {
    5
}
fn default_rapid_bssid_window() -> i64 {
    30
}
fn default_null_probe_resp_threshold() -> usize {
    3
}
fn default_null_probe_resp_window() -> i64 {
    30
}
fn default_assoc_flood_threshold() -> usize {
    15
}
fn default_assoc_flood_window() -> i64 {
    10
}
fn default_rts_cts_threshold() -> usize {
    100
}
fn default_rts_cts_window() -> i64 {
    5
}
fn default_pmkid_threshold() -> usize {
    3
}
fn default_pmkid_window() -> i64 {
    60
}
fn default_client_deauth_threshold() -> usize {
    5
}
fn default_client_deauth_window() -> i64 {
    15
}
fn default_probe_resp_flood_threshold() -> usize {
    50
}
fn default_probe_resp_flood_window() -> i64 {
    10
}
fn default_hidden_ssid_enum_threshold() -> usize {
    10
}
fn default_hidden_ssid_enum_window() -> i64 {
    30
}
fn default_signal_anomaly_deviation() -> i8 {
    15
}
fn default_signal_anomaly_min_samples() -> usize {
    10
}
fn default_signal_anomaly_consecutive() -> usize {
    3
}

impl Default for DetectionConfig {
    fn default() -> Self {
        DetectionConfig {
            alert_unknown_ssids: false,
            karma_threshold: 3,
            detect_evil_twin: true,
            detect_downgrade: true,
            detect_suspicious_channel: true,
            detect_karma: true,
            detect_deauth_flood: true,
            detect_beacon_flood: true,
            detect_auth_flood: true,
            detect_wps_bruteforce: true,
            detect_disassoc_flood: true,
            detect_probe_flood: true,
            detect_ssid_spoofing: true,
            detect_rapid_bssid_change: true,
            deauth_threshold: 10,
            deauth_window_secs: 10,
            beacon_flood_threshold: 20,
            beacon_flood_window_secs: 10,
            auth_flood_threshold: 15,
            auth_flood_window_secs: 10,
            wps_threshold: 5,
            wps_window_secs: 30,
            disassoc_threshold: 10,
            disassoc_window_secs: 10,
            probe_flood_threshold: 50,
            probe_flood_window_secs: 10,
            rapid_bssid_threshold: 5,
            rapid_bssid_window_secs: 30,
            detect_null_probe_resp: true,
            null_probe_resp_threshold: 3,
            null_probe_resp_window_secs: 30,
            detect_assoc_flood: true,
            assoc_flood_threshold: 15,
            assoc_flood_window_secs: 10,
            detect_rts_cts_abuse: true,
            rts_cts_threshold: 100,
            rts_cts_window_secs: 5,
            detect_pmkid_attack: true,
            pmkid_threshold: 3,
            pmkid_window_secs: 60,
            detect_client_targeted_deauth: true,
            client_deauth_threshold: 5,
            client_deauth_window_secs: 15,
            detect_probe_resp_flood: true,
            probe_resp_flood_threshold: 50,
            probe_resp_flood_window_secs: 10,
            detect_hidden_ssid_enum: true,
            hidden_ssid_enum_threshold: 10,
            hidden_ssid_enum_window_secs: 30,
            detect_signal_anomaly: true,
            signal_anomaly_deviation: 15,
            signal_anomaly_min_samples: 10,
            signal_anomaly_consecutive: 3,
        }
    }
}

// ---------------------------------------------------------------------------
// Global state
// ---------------------------------------------------------------------------

pub static WHITELIST: Lazy<Mutex<Vec<WhitelistEntry>>> = Lazy::new(|| Mutex::new(Vec::new()));

pub static ROGUE_ALERTS: Lazy<Mutex<Vec<RogueAlert>>> = Lazy::new(|| Mutex::new(Vec::new()));

/// BSSID → set of SSIDs it was seen responding to (probe responses).
/// Used to detect Karma/MANA attacks.
pub static KARMA_TRACKER: Lazy<Mutex<HashMap<String, HashSet<String>>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

pub static DETECTION_CONFIG: Lazy<Mutex<DetectionConfig>> =
    Lazy::new(|| Mutex::new(DetectionConfig::default()));

// ---------------------------------------------------------------------------
// Attack detection tracking state
// ---------------------------------------------------------------------------

/// Tracks timestamped events for flood/brute-force detection.
/// Key = BSSID (target), Value = list of timestamps (seconds since epoch).
static DEAUTH_TRACKER: Lazy<Mutex<HashMap<String, Vec<i64>>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

/// Tracks timestamps of new AP appearances for beacon flood detection.
/// Each entry is a timestamp when a new (previously unseen) AP was observed.
static BEACON_FLOOD_TRACKER: Lazy<Mutex<Vec<i64>>> = Lazy::new(|| Mutex::new(Vec::new()));

/// When beacon flood is active, this flag suppresses new AP insertion globally.
/// Reset when the new-AP rate drops below threshold.
static BEACON_FLOOD_ACTIVE: Lazy<Mutex<bool>> = Lazy::new(|| Mutex::new(false));

/// Timestamp when the sniffer was last started. Used to implement a grace period
/// during which beacon flood detection is suppressed (allowing legitimate AP discovery).
static SNIFFER_START_TIME: Lazy<Mutex<i64>> = Lazy::new(|| Mutex::new(0));

/// Tracks auth frame counts per target BSSID for auth flood detection.
/// Key = target BSSID, Value = list of (source_mac, timestamp).
type AuthFloodEntry = (String, i64);
static AUTH_FLOOD_TRACKER: Lazy<Mutex<HashMap<String, Vec<AuthFloodEntry>>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

/// Tracks EAP/WPS attempts per BSSID for WPS brute-force detection.
/// Key = target BSSID, Value = list of timestamps.
static WPS_TRACKER: Lazy<Mutex<HashMap<String, Vec<i64>>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

/// Tracks disassociation frames per target BSSID.
/// Key = target BSSID, Value = list of timestamps.
/// Note: not yet called — libwifi 0.4.6 doesn't expose Frame::Disassociation.
#[allow(dead_code)]
static DISASSOC_TRACKER: Lazy<Mutex<HashMap<String, Vec<i64>>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

/// Tracks probe request frames per source MAC.
/// Key = source MAC, Value = list of timestamps.
static PROBE_FLOOD_TRACKER: Lazy<Mutex<HashMap<String, Vec<i64>>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

/// Tracks SSID→BSSIDs for rapid BSSID change detection.
/// Key = SSID, Value = map of BSSID → first-seen timestamp in current window.
static RAPID_BSSID_TRACKER: Lazy<Mutex<HashMap<String, HashMap<String, i64>>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

/// Tracks null probe responses per BSSID for reconnaissance detection.
/// Key = BSSID, Value = list of timestamps.
static NULL_PROBE_RESP_TRACKER: Lazy<Mutex<HashMap<String, Vec<i64>>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

/// Tracks association request frames per target BSSID for association flood detection.
/// Key = target BSSID, Value = list of (source_mac, timestamp).
type AssocFloodEntry = (String, i64);
static ASSOC_FLOOD_TRACKER: Lazy<Mutex<HashMap<String, Vec<AssocFloodEntry>>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

/// Tracks EAPOL M1 frames with PMKID per target AP for PMKID attack detection.
/// Key = AP BSSID, Value = list of (client_mac, timestamp) for unanswered M1s.
/// When M2 is received from the same (client, AP) pair, entries are removed.
type PmkidEntry = (String, i64);
static PMKID_TRACKER: Lazy<Mutex<HashMap<String, Vec<PmkidEntry>>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

/// Tracks RTS frames per source MAC for RTS flood detection.
/// Key = source MAC, Value = list of timestamps.
static RTS_FLOOD_TRACKER: Lazy<Mutex<HashMap<String, Vec<i64>>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

/// Tracks CTS frames per destination MAC for CTS flood detection.
/// Key = destination MAC (the MAC being "granted" channel access), Value = list of timestamps.
static CTS_FLOOD_TRACKER: Lazy<Mutex<HashMap<String, Vec<i64>>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

/// Tracks deauth frames per target CLIENT MAC for client-targeted deauth detection.
/// Key = client MAC (target), Value = list of timestamps.
static CLIENT_DEAUTH_TRACKER: Lazy<Mutex<HashMap<String, Vec<i64>>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

/// Tracks probe responses per source BSSID for probe response flood detection.
/// Key = source BSSID, Value = list of timestamps.
static PROBE_RESP_FLOOD_TRACKER: Lazy<Mutex<HashMap<String, Vec<i64>>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

/// Tracks unique SSIDs in directed probe requests per target BSSID for hidden SSID enumeration detection.
/// Key = target BSSID, Value = map of SSID → first-seen timestamp in current window.
static HIDDEN_SSID_ENUM_TRACKER: Lazy<Mutex<HashMap<String, HashMap<String, i64>>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

/// Tracks consecutive anomalous signal readings per BSSID for signal strength anomaly detection.
/// Key = BSSID, Value = count of consecutive anomalous readings.
/// Reset to 0 when a normal reading is observed.
static SIGNAL_ANOMALY_TRACKER: Lazy<Mutex<HashMap<String, usize>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

// ---------------------------------------------------------------------------
// Public entry points called from beacon.rs
// ---------------------------------------------------------------------------

/// Call when the sniffer starts to set the grace period start time.
/// During the grace period, beacon flood detection is suppressed to allow
/// legitimate AP discovery without false positives in dense environments.
pub fn notify_sniffer_started() {
    let now = Utc::now().timestamp();
    *lock_or_recover(&SNIFFER_START_TIME) = now;
    // Also reset flood state from any previous scan session
    *lock_or_recover(&BEACON_FLOOD_ACTIVE) = false;
    lock_or_recover(&BEACON_FLOOD_TRACKER).clear();
    tracing::info!("[ROGUE] Sniffer started, beacon flood detection grace period active (30s)");
}

/// Run all rogue-AP checks for a newly seen or updated beacon.
/// Called on every beacon frame; deduplication happens inside fire_alert.
pub fn check_for_rogue_ap(
    ssid: &str,
    bssid: &str,
    security: &str,
    channel: u8,
    vendor: Option<&str>,
) {
    if ssid.is_empty() {
        return;
    }

    let config = lock_or_recover(&DETECTION_CONFIG).clone();
    let whitelist = lock_or_recover(&WHITELIST);

    let ssid_entries: Vec<&WhitelistEntry> = whitelist
        .iter()
        .filter(|e| e.ssid.eq_ignore_ascii_case(ssid))
        .collect();

    if ssid_entries.is_empty() {
        // SSID not in whitelist at all
        if !whitelist.is_empty() {
            if config.detect_ssid_spoofing {
                check_ssid_spoofing(ssid, bssid, &whitelist);
            }
            if config.alert_unknown_ssids {
                drop(whitelist);
                fire_alert(
                    "unknown_ssid",
                    ssid,
                    bssid,
                    &format!("SSID '{}' is not present in the whitelist", ssid),
                    "low",
                    None,
                );
            }
        }
        return;
    }

    // -----------------------------------------------------------------------
    // Evil Twin check
    // -----------------------------------------------------------------------
    if config.detect_evil_twin {
        let bssid_specific: Vec<&&WhitelistEntry> = ssid_entries
            .iter()
            .filter(|e| !e.bssid.is_empty())
            .collect();

        if !bssid_specific.is_empty() {
            let bssid_known = bssid_specific
                .iter()
                .any(|e| e.bssid.eq_ignore_ascii_case(bssid));

            if !bssid_known {
                let known_bssids: Vec<String> =
                    bssid_specific.iter().map(|e| e.bssid.clone()).collect();
                let details = format!(
                    "BSSID {} is not a known legitimate AP for SSID '{}'. Known BSSIDs: {}",
                    bssid,
                    ssid,
                    known_bssids.join(", ")
                );
                drop(whitelist);
                fire_alert(
                    "evil_twin",
                    ssid,
                    bssid,
                    &details,
                    "high",
                    Some(serde_json::json!({
                        "observed_bssid": bssid,
                        "known_bssids": known_bssids,
                        "security": security,
                        "channel": channel,
                        "vendor": vendor
                    })),
                );
                return;
            }
        }
    }

    // Find best matching entry: prefer SSID+BSSID, fall back to SSID-only
    let matching = ssid_entries
        .iter()
        .find(|e| !e.bssid.is_empty() && e.bssid.eq_ignore_ascii_case(bssid))
        .or_else(|| ssid_entries.iter().find(|e| e.bssid.is_empty()));

    if let Some(entry) = matching {
        // -----------------------------------------------------------------------
        // Downgrade attack check
        // -----------------------------------------------------------------------
        if config.detect_downgrade && !entry.security.is_empty() {
            let expected_sec = entry.security.clone();
            let expected = security_level(&expected_sec);
            let observed = security_level(security);
            if observed < expected {
                let details = format!(
                    "Expected security '{}' (level {}), observed '{}' (level {})",
                    expected_sec, expected, security, observed
                );
                drop(whitelist);
                fire_alert(
                    "downgrade_attack",
                    ssid,
                    bssid,
                    &details,
                    "high",
                    Some(serde_json::json!({
                        "expected_security": expected_sec,
                        "observed_security": security
                    })),
                );
                return;
            }
        }

        // -----------------------------------------------------------------------
        // Suspicious channel check
        // -----------------------------------------------------------------------
        if config.detect_suspicious_channel
            && let Some(expected_ch) = entry.channel
            && channel != 0
            && channel != expected_ch
        {
            let details = format!(
                "Expected channel {}, observed channel {}. Vendor: {}",
                expected_ch,
                channel,
                vendor.unwrap_or("unknown")
            );
            drop(whitelist);
            fire_alert(
                "suspicious_channel",
                ssid,
                bssid,
                &details,
                "medium",
                Some(serde_json::json!({
                    "expected_channel": expected_ch,
                    "observed_channel": channel,
                    "vendor": vendor.unwrap_or("unknown")
                })),
            );
        }
    }
}

/// Track a probe response and detect Karma/MANA attacks.
/// Called from parsing_probe_response for every probe-response frame.
pub fn track_probe_response(bssid: &str, ssid: &str) {
    if bssid.is_empty() || ssid.is_empty() {
        return;
    }

    let config = lock_or_recover(&DETECTION_CONFIG).clone();
    if !config.detect_karma {
        return;
    }
    let threshold = config.karma_threshold;

    let mut tracker = lock_or_recover(&KARMA_TRACKER);
    let ssids = tracker.entry(bssid.to_string()).or_default();
    ssids.insert(ssid.to_string());
    let count = ssids.len();
    let ssids_cloned: Vec<String> = ssids.iter().cloned().collect();
    drop(tracker);

    if count >= threshold {
        fire_alert(
            "karma_attack",
            "<multiple>",
            bssid,
            &format!(
                "BSSID {} has responded to {} different SSIDs — likely a Karma/MANA attack",
                bssid, count
            ),
            "high",
            Some(serde_json::json!({
                "bssid": bssid,
                "ssid_count": count,
                "ssids": ssids_cloned,
                "threshold": threshold
            })),
        );
    }
}

// ---------------------------------------------------------------------------
// Attack detection entry points (called from sniffer/parser)
// ---------------------------------------------------------------------------

/// Called for every Deauthentication frame observed.
/// Detects deauth flood attacks by counting deauth frames targeting the same BSSID.
pub fn track_deauth_frame(source: &str, target: &str, reason: &str) {
    if source.is_empty() || target.is_empty() {
        return;
    }

    let config = lock_or_recover(&DETECTION_CONFIG).clone();
    if !config.detect_deauth_flood {
        return;
    }

    let count = sliding_window_push(&DEAUTH_TRACKER, target, config.deauth_window_secs);
    if count >= config.deauth_threshold {
        fire_alert(
            "deauth_flood",
            "",
            &target.to_uppercase(),
            &format!(
                "Deauthentication flood detected: {} deauth frames targeting {} in {}s (source: {}, reason: {})",
                count,
                target.to_uppercase(),
                config.deauth_window_secs,
                source.to_uppercase(),
                reason
            ),
            "high",
            Some(serde_json::json!({
                "source_mac": source.to_uppercase(),
                "target_mac": target.to_uppercase(),
                "reason_code": reason,
                "frame_count": count,
                "window_secs": config.deauth_window_secs,
                "threshold": config.deauth_threshold
            })),
        );
    }
}

/// Grace period in seconds after sniffer start during which beacon flood
/// detection is suppressed. In dense environments, many real APs are discovered
/// in the first seconds of scanning — this prevents false positives.
const BEACON_FLOOD_GRACE_PERIOD_SECS: i64 = 30;

/// Called for every NEW AP (not existing updates) to detect beacon flood attacks.
/// Tracks the global rate of new AP appearances. When too many new unique BSSIDs
/// appear in a short window, it triggers flood mode which blocks further insertions.
///
/// Must be called BEFORE inserting the station into STATIONS — if it returns true,
/// the caller should skip insertion entirely.
///
/// On first detection, purges recently-stored single-beacon APs (likely fakes)
/// while keeping APs that have been seen multiple times (likely real).
pub fn track_new_ap_for_flood(bssid: &str) -> bool {
    let config = lock_or_recover(&DETECTION_CONFIG).clone();
    if !config.detect_beacon_flood {
        return false;
    }

    let now = Utc::now().timestamp();

    // During grace period after sniffer start, skip flood detection entirely.
    // This allows legitimate AP discovery in dense environments.
    let sniffer_start = *lock_or_recover(&SNIFFER_START_TIME);
    if sniffer_start > 0 && (now - sniffer_start) < BEACON_FLOOD_GRACE_PERIOD_SECS {
        return false;
    }

    let cutoff = now - config.beacon_flood_window_secs;
    let mut flood_active = lock_or_recover(&BEACON_FLOOD_ACTIVE);

    if *flood_active {
        // Flood mode is active — do NOT push new entries to the tracker.
        // Only check if the existing burst entries have aged out (attack ended).
        let mut tracker = lock_or_recover(&BEACON_FLOOD_TRACKER);
        tracker.retain(|ts| *ts > cutoff);
        let remaining = tracker.len();
        drop(tracker);

        if remaining < config.beacon_flood_threshold {
            // Attack has ended — burst entries aged out. Resume normal operation.
            *flood_active = false;
            drop(flood_active);
            tracing::info!("[ROGUE] Beacon flood ended, new AP insertion resumed");
            return false;
        }
        // Still flooded — reject this AP
        return true;
    }

    // Normal mode — track new AP rate for flood detection
    let mut tracker = lock_or_recover(&BEACON_FLOOD_TRACKER);
    tracker.push(now);
    tracker.retain(|ts| *ts > cutoff);
    let new_ap_count = tracker.len();
    drop(tracker);

    if new_ap_count >= config.beacon_flood_threshold {
        // Threshold crossed — activate flood mode
        *flood_active = true;
        drop(flood_active);

        fire_alert(
            "beacon_flood",
            "",
            bssid,
            &format!(
                "Beacon flood detected: {} new APs in {}s window — blocking new AP insertion, purging single-beacon fakes",
                new_ap_count, config.beacon_flood_window_secs
            ),
            "high",
            Some(serde_json::json!({
                "new_ap_count": new_ap_count,
                "window_secs": config.beacon_flood_window_secs,
                "threshold": config.beacon_flood_threshold
            })),
        );

        // Purge APs that have only been seen once (beacon_count == 1).
        // Real APs will have accumulated multiple beacons by now.
        // Flood fakes are random one-shot BSSIDs that appear exactly once.
        purge_single_beacon_stations();
        return true;
    }

    false
}

/// Purge stations that have only been seen once (beacon_count == 1).
/// During a beacon flood, real APs will have received many beacon updates
/// (incrementing beacon_count), while flood fakes use random BSSIDs
/// that each appear exactly once.
fn purge_single_beacon_stations() {
    let mut stations = lock_or_recover(&crate::beacon::store::STATIONS);

    let keys_to_remove: Vec<String> = stations
        .iter()
        .filter(|(_, s)| s.beacon_count <= 1)
        .map(|(k, _)| k.clone())
        .collect();

    let count = keys_to_remove.len();
    for key in &keys_to_remove {
        stations.remove(key);
        crate::db::delete_station(key);
    }

    if count > 0 {
        tracing::warn!(
            "[ROGUE] Purged {} single-beacon APs (likely fakes from beacon flood)",
            count
        );
    }
}

/// Called for every Authentication frame to detect auth flood attacks.
/// Detects when many sources send auth frames to the same target BSSID rapidly.
pub fn track_auth_frame(source: &str, target_bssid: &str) {
    if source.is_empty() || target_bssid.is_empty() {
        return;
    }

    let config = lock_or_recover(&DETECTION_CONFIG).clone();
    if !config.detect_auth_flood {
        return;
    }

    let now = Utc::now().timestamp();
    let cutoff = now - config.auth_flood_window_secs;

    let mut tracker = lock_or_recover(&AUTH_FLOOD_TRACKER);
    let entries = tracker.entry(target_bssid.to_uppercase()).or_default();
    entries.push((source.to_uppercase(), now));
    entries.retain(|(_, t)| *t > cutoff);
    let count = entries.len();
    let unique_sources: HashSet<&str> = entries.iter().map(|(s, _)| s.as_str()).collect();
    let unique_count = unique_sources.len();
    drop(tracker);

    if count >= config.auth_flood_threshold {
        fire_alert(
            "auth_flood",
            "",
            &target_bssid.to_uppercase(),
            &format!(
                "Authentication flood detected: {} auth frames from {} unique sources targeting {} in {}s",
                count,
                unique_count,
                target_bssid.to_uppercase(),
                config.auth_flood_window_secs
            ),
            "high",
            Some(serde_json::json!({
                "target_bssid": target_bssid.to_uppercase(),
                "unique_source_count": unique_count,
                "total_frame_count": count,
                "window_secs": config.auth_flood_window_secs,
                "threshold": config.auth_flood_threshold
            })),
        );
    }
}

/// Called when a WPS-related EAP frame is detected.
/// Detects brute-force WPS PIN attacks by counting attempts per target BSSID.
pub fn track_wps_attempt(target_bssid: &str, source: &str) {
    if target_bssid.is_empty() {
        return;
    }

    let config = lock_or_recover(&DETECTION_CONFIG).clone();
    if !config.detect_wps_bruteforce {
        return;
    }

    let count = sliding_window_push(&WPS_TRACKER, target_bssid, config.wps_window_secs);
    if count >= config.wps_threshold {
        fire_alert(
            "wps_bruteforce",
            "",
            &target_bssid.to_uppercase(),
            &format!(
                "WPS brute-force detected: {} WPS attempts targeting {} in {}s (source: {})",
                count,
                target_bssid.to_uppercase(),
                config.wps_window_secs,
                source.to_uppercase()
            ),
            "high",
            Some(serde_json::json!({
                "source_client_mac": source.to_uppercase(),
                "attempt_count": count,
                "window_secs": config.wps_window_secs,
                "threshold": config.wps_threshold
            })),
        );
    }
}

/// Called for every Disassociation frame observed.
/// Detects disassociation flood attacks (same pattern as deauth flood).
/// Note: not yet called — libwifi 0.4.6 doesn't expose Frame::Disassociation.
#[allow(dead_code)]
pub fn track_disassoc_frame(source: &str, target: &str, reason: &str) {
    if source.is_empty() || target.is_empty() {
        return;
    }

    let config = lock_or_recover(&DETECTION_CONFIG).clone();
    if !config.detect_disassoc_flood {
        return;
    }

    let count = sliding_window_push(&DISASSOC_TRACKER, target, config.disassoc_window_secs);
    if count >= config.disassoc_threshold {
        fire_alert(
            "disassoc_flood",
            "",
            &target.to_uppercase(),
            &format!(
                "Disassociation flood detected: {} disassoc frames targeting {} in {}s (source: {}, reason: {})",
                count,
                target.to_uppercase(),
                config.disassoc_window_secs,
                source.to_uppercase(),
                reason
            ),
            "high",
            Some(serde_json::json!({
                "source_mac": source.to_uppercase(),
                "target_mac": target.to_uppercase(),
                "frame_count": count,
                "window_secs": config.disassoc_window_secs,
                "threshold": config.disassoc_threshold
            })),
        );
    }
}

/// Called for every Probe Request frame observed.
/// Detects probe request floods indicating active reconnaissance.
pub fn track_probe_request_flood(source_mac: &str) {
    if source_mac.is_empty() {
        return;
    }

    let config = lock_or_recover(&DETECTION_CONFIG).clone();
    if !config.detect_probe_flood {
        return;
    }

    let count = sliding_window_push(
        &PROBE_FLOOD_TRACKER,
        source_mac,
        config.probe_flood_window_secs,
    );
    if count >= config.probe_flood_threshold {
        fire_alert(
            "probe_flood",
            "",
            &source_mac.to_uppercase(),
            &format!(
                "Probe request flood detected: {} probe requests from {} in {}s — likely active reconnaissance",
                count,
                source_mac.to_uppercase(),
                config.probe_flood_window_secs
            ),
            "medium",
            Some(serde_json::json!({
                "source_mac": source_mac.to_uppercase(),
                "frame_count": count,
                "window_secs": config.probe_flood_window_secs,
                "threshold": config.probe_flood_threshold
            })),
        );
    }
}

/// Check an SSID against the whitelist for homoglyph/spoofing attacks.
/// Called from check_for_rogue_ap when an SSID is NOT in the whitelist.
fn check_ssid_spoofing(ssid: &str, bssid: &str, whitelist: &[WhitelistEntry]) {
    for entry in whitelist {
        if entry.ssid.eq_ignore_ascii_case(ssid) {
            continue; // exact match, not spoofing
        }
        let similarity = visual_similarity(&entry.ssid, ssid);
        if similarity >= 0.8 {
            fire_alert(
                "ssid_spoofing",
                ssid,
                bssid,
                &format!(
                    "SSID '{}' is visually similar to whitelisted '{}' (similarity: {:.0}%) — possible homoglyph/spoofing attack",
                    ssid,
                    entry.ssid,
                    similarity * 100.0
                ),
                "high",
                Some(serde_json::json!({
                    "legitimate_ssid": entry.ssid,
                    "spoofed_ssid": ssid,
                    "bssid": bssid
                })),
            );
            return;
        }
    }
}

/// Called for every beacon frame to detect rapid BSSID changes for the same SSID.
/// Indicates automated evil twin rotation or beacon flood with real SSID names.
pub fn track_bssid_for_ssid(ssid: &str, bssid: &str) {
    if ssid.is_empty() || bssid.is_empty() {
        return;
    }

    let config = lock_or_recover(&DETECTION_CONFIG).clone();
    if !config.detect_rapid_bssid_change {
        return;
    }

    let now = Utc::now().timestamp();
    let cutoff = now - config.rapid_bssid_window_secs;

    let mut tracker = lock_or_recover(&RAPID_BSSID_TRACKER);
    let bssid_map = tracker.entry(ssid.to_string()).or_default();

    bssid_map.insert(bssid.to_uppercase(), now);
    bssid_map.retain(|_, ts| *ts > cutoff);

    let unique_count = bssid_map.len();
    let bssid_list: Vec<String> = bssid_map.keys().cloned().collect();
    drop(tracker);

    if unique_count >= config.rapid_bssid_threshold {
        fire_alert(
            "rapid_bssid_change",
            ssid,
            bssid,
            &format!(
                "Rapid BSSID change detected: {} different BSSIDs advertising SSID '{}' in {}s — possible evil twin rotation",
                unique_count, ssid, config.rapid_bssid_window_secs
            ),
            "high",
            Some(serde_json::json!({
                "ssid": ssid,
                "unique_bssid_count": unique_count,
                "bssids": bssid_list,
                "window_secs": config.rapid_bssid_window_secs,
                "threshold": config.rapid_bssid_threshold
            })),
        );
    }
}

/// Called from parsing_probe_response when the SSID in a probe response is
/// empty, null-byte-only, whitespace-only, or contains only non-printable chars.
/// A normal probe response always includes the real SSID — an empty one indicates
/// either a misconfigured AP or active hidden-network reconnaissance.
///
/// Tracks per-BSSID count in a sliding window. Alerts when a BSSID sends
/// multiple null probe responses (threshold configurable, default 3 in 30s).
pub fn track_null_probe_response(bssid: &str, dest_mac: &str) {
    if bssid.is_empty() {
        return;
    }

    let config = lock_or_recover(&DETECTION_CONFIG).clone();
    if !config.detect_null_probe_resp {
        return;
    }

    let count = sliding_window_push(
        &NULL_PROBE_RESP_TRACKER,
        bssid,
        config.null_probe_resp_window_secs,
    );
    if count >= config.null_probe_resp_threshold {
        fire_alert(
            "null_probe_resp",
            "",
            bssid,
            &format!(
                "Null probe response detected: AP {} sent {} probe responses with empty/null SSID in {}s to {} — possible hidden network reconnaissance",
                bssid, count, config.null_probe_resp_window_secs, dest_mac
            ),
            "low",
            Some(serde_json::json!({
                "bssid": bssid,
                "dest_mac": dest_mac,
                "frame_count": count,
                "window_secs": config.null_probe_resp_window_secs,
                "threshold": config.null_probe_resp_threshold
            })),
        );
    }
}

/// Called for every Association Request frame to detect association flood attacks.
/// An association flood exhausts the AP's association table, causing DoS for
/// legitimate clients. Tracks per-target-BSSID the number of unique source MACs
/// sending association requests in a sliding window.
pub fn track_assoc_request(source: &str, target_bssid: &str) {
    if source.is_empty() || target_bssid.is_empty() {
        return;
    }

    let config = lock_or_recover(&DETECTION_CONFIG).clone();
    if !config.detect_assoc_flood {
        return;
    }

    let now = Utc::now().timestamp();
    let cutoff = now - config.assoc_flood_window_secs;

    let mut tracker = lock_or_recover(&ASSOC_FLOOD_TRACKER);
    let entries = tracker.entry(target_bssid.to_uppercase()).or_default();
    entries.push((source.to_uppercase(), now));
    entries.retain(|(_, ts)| *ts > cutoff);

    // Count unique source MACs in window
    let unique_sources: HashSet<&str> = entries.iter().map(|(mac, _)| mac.as_str()).collect();
    let count = unique_sources.len();
    let entries_len = entries.len();
    drop(tracker);

    if count >= config.assoc_flood_threshold {
        fire_alert(
            "assoc_flood",
            "",
            target_bssid,
            &format!(
                "Association flood detected: {} unique MACs sent assoc requests to {} in {}s — possible association table exhaustion attack",
                count, target_bssid, config.assoc_flood_window_secs
            ),
            "high",
            Some(serde_json::json!({
                "target_bssid": target_bssid,
                "unique_source_count": count,
                "frame_count": entries_len,
                "window_secs": config.assoc_flood_window_secs,
                "threshold": config.assoc_flood_threshold
            })),
        );
    }
}

/// Called when EAPOL Message 1 with a non-zero PMKID is observed.
/// Tracks per-AP BSSID the unanswered M1-with-PMKID events. When the count
/// exceeds the threshold in the window, it indicates PMKID harvesting.
///
/// The attacker pattern: Auth→Assoc→M1(PMKID)→disconnect, repeat.
/// Legitimate clients occasionally fail handshakes but not repeatedly.
pub fn track_pmkid_m1(ap_bssid: &str, client_mac: &str) {
    if ap_bssid.is_empty() || client_mac.is_empty() {
        return;
    }

    let config = lock_or_recover(&DETECTION_CONFIG).clone();
    if !config.detect_pmkid_attack {
        return;
    }

    let now = Utc::now().timestamp();
    let cutoff = now - config.pmkid_window_secs;

    let mut tracker = lock_or_recover(&PMKID_TRACKER);
    let entries = tracker.entry(ap_bssid.to_uppercase()).or_default();
    entries.push((client_mac.to_uppercase(), now));
    entries.retain(|(_, ts)| *ts > cutoff);
    let count = entries.len();
    drop(tracker);

    if count >= config.pmkid_threshold {
        // Look up the AP's SSID for a more informative alert
        let ssid = lock_or_recover(&crate::beacon::store::STATIONS)
            .values()
            .find(|s| s.bssid.eq_ignore_ascii_case(ap_bssid))
            .map(|s| s.ssid.clone())
            .unwrap_or_default();

        fire_alert(
            "pmkid_attack",
            &ssid,
            ap_bssid,
            &format!(
                "PMKID harvesting detected: {} EAPOL M1 frames with PMKID sent to clients of AP {} ({}) in {}s without handshake completion — last client {}",
                count,
                ap_bssid,
                if ssid.is_empty() { "hidden" } else { &ssid },
                config.pmkid_window_secs,
                client_mac
            ),
            "high",
            Some(serde_json::json!({
                "client_mac": client_mac.to_uppercase(),
                "unanswered_m1_count": count,
                "window_secs": config.pmkid_window_secs,
                "threshold": config.pmkid_threshold
            })),
        );
    }
}

/// Called when EAPOL Message 2 is observed for a (client, AP) pair.
/// Removes the matching M1 entry from the tracker since this indicates
/// a legitimate handshake attempt progressing normally.
pub fn clear_pmkid_m2(ap_bssid: &str, client_mac: &str) {
    if ap_bssid.is_empty() || client_mac.is_empty() {
        return;
    }

    let mut tracker = lock_or_recover(&PMKID_TRACKER);
    if let Some(entries) = tracker.get_mut(&ap_bssid.to_uppercase()) {
        let client_upper = client_mac.to_uppercase();
        // Remove the most recent M1 from this client (they responded)
        if let Some(pos) = entries.iter().rposition(|(mac, _)| *mac == client_upper) {
            entries.remove(pos);
        }
    }
}

/// Called for every RTS frame to detect RTS flood / channel reservation abuse.
/// An attacker sends rapid RTS frames from a single source MAC to monopolize
/// the wireless channel via the NAV (Network Allocation Vector) mechanism.
/// Tracks per-source-MAC frame count in a sliding window.
pub fn track_rts_frame(source: &str, destination: &str) {
    if source.is_empty() {
        return;
    }

    let config = lock_or_recover(&DETECTION_CONFIG).clone();
    if !config.detect_rts_cts_abuse {
        return;
    }

    let count = sliding_window_push(&RTS_FLOOD_TRACKER, source, config.rts_cts_window_secs);
    if count >= config.rts_cts_threshold {
        fire_alert(
            "rts_cts_abuse",
            "",
            source,
            &format!(
                "RTS flood detected: {} sent {} RTS frames in {}s to {} — possible channel reservation DoS",
                source, count, config.rts_cts_window_secs, destination
            ),
            "medium",
            Some(serde_json::json!({
                "source_mac": source,
                "frame_count": count,
                "window_secs": config.rts_cts_window_secs,
                "threshold": config.rts_cts_threshold
            })),
        );
    }
}

/// Called for every CTS frame to detect spoofed CTS flood.
/// An attacker sends forged CTS frames with a victim's MAC as destination,
/// causing all stations in range to defer transmission (NAV attack).
/// CTS frames have no source field — only destination — so we track by destination.
pub fn track_cts_frame(destination: &str) {
    if destination.is_empty() {
        return;
    }

    let config = lock_or_recover(&DETECTION_CONFIG).clone();
    if !config.detect_rts_cts_abuse {
        return;
    }

    let count = sliding_window_push(&CTS_FLOOD_TRACKER, destination, config.rts_cts_window_secs);
    if count >= config.rts_cts_threshold {
        fire_alert(
            "rts_cts_abuse",
            "",
            destination,
            &format!(
                "CTS flood detected: {} CTS frames for {} in {}s — possible spoofed CTS channel reservation DoS",
                count, destination, config.rts_cts_window_secs
            ),
            "medium",
            Some(serde_json::json!({
                "source_mac": destination,
                "frame_count": count,
                "window_secs": config.rts_cts_window_secs,
                "threshold": config.rts_cts_threshold
            })),
        );
    }
}

/// Called for every Deauthentication frame to detect client-targeted deauth attacks.
/// Unlike deauth flood (which tracks per-AP), this tracks per-CLIENT to detect
/// targeted disconnection attacks (e.g., forcing a client to reconnect to an evil twin).
/// A single client being deauthenticated repeatedly indicates targeted attack,
/// even if the per-AP deauth count stays below the flood threshold.
pub fn track_client_targeted_deauth(source: &str, target_client: &str, reason: &str) {
    if source.is_empty() || target_client.is_empty() {
        return;
    }

    // Skip broadcast targets — only track specific client MACs
    if target_client.to_uppercase() == "FF:FF:FF:FF:FF:FF" {
        return;
    }

    let config = lock_or_recover(&DETECTION_CONFIG).clone();
    if !config.detect_client_targeted_deauth {
        return;
    }

    let count = sliding_window_push(
        &CLIENT_DEAUTH_TRACKER,
        target_client,
        config.client_deauth_window_secs,
    );
    if count >= config.client_deauth_threshold {
        fire_alert(
            "client_targeted_deauth",
            "",
            &target_client.to_uppercase(),
            &format!(
                "Client-targeted deauth detected: {} deauth frames targeting client {} in {}s (source: {}, reason: {}) — possible evil twin client steering",
                count,
                target_client.to_uppercase(),
                config.client_deauth_window_secs,
                source.to_uppercase(),
                reason
            ),
            "high",
            Some(serde_json::json!({
                "source_mac": source.to_uppercase(),
                "target_client_mac": target_client.to_uppercase(),
                "reason_code": reason,
                "frame_count": count,
                "window_secs": config.client_deauth_window_secs,
                "threshold": config.client_deauth_threshold
            })),
        );
    }
}

/// Called for every Probe Response frame to detect probe response floods.
/// An attacker flooding probe responses tricks clients into connecting to rogue APs.
/// Tracks per-source-BSSID the rate of probe responses; abnormally high rates
/// from a single BSSID indicate automated tooling.
pub fn track_probe_response_flood(bssid: &str) {
    if bssid.is_empty() {
        return;
    }

    let config = lock_or_recover(&DETECTION_CONFIG).clone();
    if !config.detect_probe_resp_flood {
        return;
    }

    let count = sliding_window_push(
        &PROBE_RESP_FLOOD_TRACKER,
        bssid,
        config.probe_resp_flood_window_secs,
    );
    if count >= config.probe_resp_flood_threshold {
        fire_alert(
            "probe_resp_flood",
            "",
            &bssid.to_uppercase(),
            &format!(
                "Probe response flood detected: {} probe responses from {} in {}s — likely automated rogue AP tooling",
                count,
                bssid.to_uppercase(),
                config.probe_resp_flood_window_secs
            ),
            "medium",
            Some(serde_json::json!({
                "bssid": bssid.to_uppercase(),
                "frame_count": count,
                "window_secs": config.probe_resp_flood_window_secs,
                "threshold": config.probe_resp_flood_threshold
            })),
        );
    }
}

/// Called when a new signal history entry is added for a whitelisted AP.
/// Detects signal strength anomalies by comparing the current RSSI against the
/// rolling median of the signal history. A rogue AP impersonating a legitimate one
/// will be physically in a different location, producing a different RSSI signature.
///
/// Only meaningful for whitelisted APs with established baselines. Requires
/// `signal_anomaly_min_samples` history entries before the baseline is valid.
/// Requires `signal_anomaly_consecutive` consecutive anomalous readings to fire,
/// to filter out short spikes from multi-path and interference.
pub fn check_signal_anomaly(bssid: &str, ssid: &str, current_rssi: i8, history: &[i8]) {
    if bssid.is_empty() {
        return;
    }

    let config = lock_or_recover(&DETECTION_CONFIG).clone();
    if !config.detect_signal_anomaly {
        return;
    }

    // Only check whitelisted APs — unwhitelisted APs have no trusted baseline
    let whitelist = lock_or_recover(&WHITELIST);
    let is_whitelisted = whitelist.iter().any(|e| {
        e.bssid.eq_ignore_ascii_case(bssid)
            || (e.bssid.is_empty() && e.ssid.eq_ignore_ascii_case(ssid))
    });
    drop(whitelist);

    if !is_whitelisted {
        return;
    }

    // Need enough history to compute a meaningful baseline
    if history.len() < config.signal_anomaly_min_samples {
        return;
    }

    // Compute median of history (excluding the current reading which may be anomalous)
    let mut sorted: Vec<i8> = history.to_vec();
    sorted.sort();
    let median = sorted[sorted.len() / 2];

    let deviation = (current_rssi as i16 - median as i16).unsigned_abs() as i8;
    let is_anomalous = deviation >= config.signal_anomaly_deviation;

    let mut tracker = lock_or_recover(&SIGNAL_ANOMALY_TRACKER);
    let counter = tracker.entry(bssid.to_uppercase()).or_insert(0);

    if is_anomalous {
        *counter += 1;
        let consecutive = *counter;
        drop(tracker);

        if consecutive >= config.signal_anomaly_consecutive {
            fire_alert(
                "signal_anomaly",
                ssid,
                bssid,
                &format!(
                    "Signal strength anomaly detected: AP {} ({}) RSSI {} dBm deviates {} dBm from baseline median {} dBm ({} consecutive anomalous readings) — possible physical impersonation",
                    bssid, ssid, current_rssi, deviation, median, consecutive
                ),
                "high",
                Some(serde_json::json!({
                    "current_rssi": current_rssi,
                    "median_rssi": median,
                    "deviation_dbm": deviation,
                    "consecutive_count": consecutive
                })),
            );
        }
    } else {
        // Normal reading — reset consecutive counter
        *counter = 0;
    }
}

/// Called for every directed Probe Request (non-broadcast) that contains an SSID.
/// Detects hidden SSID enumeration attacks where an attacker brute-forces SSIDs
/// by sending many directed probes with different SSIDs to a hidden AP's BSSID.
/// Normal clients probe for 3-5 known SSIDs; enumeration tools send hundreds.
pub fn track_hidden_ssid_enumeration(target_bssid: &str, probed_ssid: &str) {
    if target_bssid.is_empty() || probed_ssid.is_empty() {
        return;
    }

    let config = lock_or_recover(&DETECTION_CONFIG).clone();
    if !config.detect_hidden_ssid_enum {
        return;
    }

    // Only track if the target BSSID belongs to a known hidden AP
    let is_hidden = lock_or_recover(&crate::beacon::store::STATIONS)
        .values()
        .any(|s| s.bssid.eq_ignore_ascii_case(target_bssid) && s.ssid_hidden);

    if !is_hidden {
        return;
    }

    let now = Utc::now().timestamp();
    let cutoff = now - config.hidden_ssid_enum_window_secs;

    let mut tracker = lock_or_recover(&HIDDEN_SSID_ENUM_TRACKER);
    let ssid_map = tracker.entry(target_bssid.to_uppercase()).or_default();

    ssid_map.insert(probed_ssid.to_string(), now);
    ssid_map.retain(|_, ts| *ts > cutoff);

    let unique_count = ssid_map.len();
    let probed_ssids_list: Vec<String> = ssid_map.keys().cloned().collect();
    drop(tracker);

    if unique_count >= config.hidden_ssid_enum_threshold {
        fire_alert(
            "hidden_ssid_enum",
            "",
            &target_bssid.to_uppercase(),
            &format!(
                "Hidden SSID enumeration detected: {} unique SSIDs probed targeting hidden AP {} in {}s — likely brute-force SSID discovery",
                unique_count,
                target_bssid.to_uppercase(),
                config.hidden_ssid_enum_window_secs
            ),
            "high",
            Some(serde_json::json!({
                "target_bssid": target_bssid.to_uppercase(),
                "unique_ssid_count": unique_count,
                "probed_ssids": probed_ssids_list,
                "window_secs": config.hidden_ssid_enum_window_secs,
                "threshold": config.hidden_ssid_enum_threshold
            })),
        );
    }
}

// ---------------------------------------------------------------------------
// Sliding-window helper for simple timestamp trackers
// ---------------------------------------------------------------------------

/// Push a new timestamp into the sliding window for `key`, retain only
/// timestamps within `window_secs`, and return the resulting count.
fn sliding_window_push(
    tracker: &Mutex<HashMap<String, Vec<i64>>>,
    key: &str,
    window_secs: i64,
) -> usize {
    let now = Utc::now().timestamp();
    let cutoff = now - window_secs;
    let mut guard = lock_or_recover(tracker);
    let timestamps = guard.entry(key.to_uppercase()).or_default();
    timestamps.push(now);
    timestamps.retain(|&t| t > cutoff);
    let count = timestamps.len();
    drop(guard);
    count
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/// Compute visual similarity between two strings, accounting for common
/// homoglyph substitutions (Cyrillic/Latin lookalikes, digit/letter swaps).
fn visual_similarity(a: &str, b: &str) -> f64 {
    if a == b {
        return 1.0;
    }

    let norm_a = normalize_homoglyphs(a);
    let norm_b = normalize_homoglyphs(b);

    if norm_a.eq_ignore_ascii_case(&norm_b) {
        return 0.95; // near-perfect match after homoglyph normalization
    }

    // Levenshtein-based similarity on normalized form
    let distance = levenshtein(&norm_a.to_lowercase(), &norm_b.to_lowercase());
    let max_len = norm_a.len().max(norm_b.len());
    if max_len == 0 {
        return 1.0;
    }
    1.0 - (distance as f64 / max_len as f64)
}

/// Replace common homoglyphs with their ASCII equivalents.
fn normalize_homoglyphs(s: &str) -> String {
    s.chars()
        .map(|c| match c {
            // Cyrillic → Latin lookalikes
            '\u{0430}' => 'a', // а → a
            '\u{0410}' => 'A', // А → A
            '\u{0435}' => 'e', // е → e
            '\u{0415}' => 'E', // Е → E
            '\u{043E}' => 'o', // о → o
            '\u{041E}' => 'O', // О → O
            '\u{0440}' => 'p', // р → p
            '\u{0420}' => 'P', // Р → P
            '\u{0441}' => 'c', // с → c
            '\u{0421}' => 'C', // С → C
            '\u{0443}' => 'y', // у → y
            '\u{0423}' => 'Y', // У → Y
            '\u{0445}' => 'x', // х → x
            '\u{0425}' => 'X', // Х → X
            '\u{0456}' => 'i', // і → i (Ukrainian)
            '\u{0406}' => 'I', // І → I
            '\u{0455}' => 's', // ѕ → s
            '\u{0405}' => 'S', // Ѕ → S
            // Digit/letter lookalikes
            '\u{0031}' if false => 'l', // Don't auto-normalize 1→l, too aggressive
            '\u{006C}' => 'l',
            '\u{0049}' => 'I',
            _ => c,
        })
        .collect()
}

/// Simple Levenshtein distance.
fn levenshtein(a: &str, b: &str) -> usize {
    let a: Vec<char> = a.chars().collect();
    let b: Vec<char> = b.chars().collect();
    let (m, n) = (a.len(), b.len());
    let mut dp = vec![vec![0usize; n + 1]; m + 1];
    for (i, row) in dp.iter_mut().enumerate().take(m + 1) {
        row[0] = i;
    }
    for (j, val) in dp[0].iter_mut().enumerate().take(n + 1) {
        *val = j;
    }
    for i in 1..=m {
        for j in 1..=n {
            let cost = if a[i - 1] == b[j - 1] { 0 } else { 1 };
            dp[i][j] = (dp[i - 1][j] + 1)
                .min(dp[i][j - 1] + 1)
                .min(dp[i - 1][j - 1] + cost);
        }
    }
    dp[m][n]
}

/// Maps a security string to a numeric level for downgrade comparison.
///   0 = Open/None   1 = WEP   2 = WPA   3 = WPA2   4 = WPA3
fn security_level(security: &str) -> u8 {
    let s = security.to_uppercase();
    if s.contains("WPA3") || s.contains("SAE") {
        4
    } else if s.contains("WPA2") || s.contains("RSN") {
        3
    } else if s.contains("WPA") {
        2
    } else if s.contains("WEP") {
        1
    } else {
        0 // Open
    }
}

/// Emit a rogue alert. Deduplicates by (alert_type, ssid, bssid) — only one
/// active (non-dismissed) alert per combination is kept.
fn fire_alert(
    alert_type: &str,
    ssid: &str,
    bssid: &str,
    details: &str,
    severity: &str,
    extra: Option<serde_json::Value>,
) {
    let mut alerts = lock_or_recover(&ROGUE_ALERTS);

    // Deduplicate: skip if there is already a non-dismissed alert for this combo
    let duplicate = alerts
        .iter()
        .any(|a| a.alert_type == alert_type && a.ssid == ssid && a.bssid == bssid && !a.dismissed);
    if duplicate {
        return;
    }

    let id = format!("alert_{}", &Uuid::new_v4().to_string()[..8]);
    let timestamp = Utc::now().to_rfc3339();

    let alert = RogueAlert {
        id: id.clone(),
        alert_type: alert_type.to_string(),
        ssid: ssid.to_string(),
        bssid: bssid.to_string(),
        details: details.to_string(),
        severity: severity.to_string(),
        timestamp: timestamp.clone(),
        dismissed: false,
        extra,
    };

    tracing::warn!(
        "[ROGUE] {} ({}) — SSID='{}' BSSID={} | {}",
        alert_type,
        severity,
        ssid,
        bssid,
        details
    );

    // Persist to DB (non-fatal — detection should continue even if DB is down)
    if !crate::db::insert_alert(&alert) {
        tracing::warn!(
            "[ROGUE] Failed to persist alert {} to DB, continuing in-memory only",
            alert.id
        );
    }

    crate::notifications::notify_rogue_alert_detected(
        id,
        alert_type.to_string(),
        ssid.to_string(),
        bssid.to_string(),
        details.to_string(),
        severity.to_string(),
        timestamp,
    );

    alerts.push(alert);
}
