use crate::beacon::store::lock_or_recover;
use crate::rogue;
use axum::{Json, extract::Path, http::StatusCode};
use serde::{Deserialize, Deserializer, Serialize};

// --- Request/response types ---

/// Deserialise a field where absent means "don't touch" (`None`),
/// explicit `null` means "clear" (`Some(None)`), and a value means
/// "set" (`Some(Some(v))`).
fn deserialize_optional_nullable<'de, D, T>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    // If this function is called the field was present in the JSON.
    // Deserialize the inner Option: null → None, value → Some(value).
    Ok(Some(Option::deserialize(deserializer)?))
}

#[derive(Deserialize)]
pub struct AddWhitelistRequest {
    pub ssid: String,
    #[serde(default)]
    pub bssid: String,
    #[serde(default)]
    pub security: String,
    pub channel: Option<u8>,
    #[serde(default)]
    pub notes: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UpdateWhitelistRequest {
    #[serde(default)]
    pub bssid: Option<String>,
    #[serde(default)]
    pub security: Option<String>,
    #[serde(default, deserialize_with = "deserialize_optional_nullable")]
    pub channel: Option<Option<u8>>,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Serialize)]
pub struct WhitelistResponse {
    pub entries: Vec<rogue::WhitelistEntry>,
}

#[derive(Serialize)]
pub struct AlertsResponse {
    pub alerts: Vec<rogue::RogueAlert>,
    pub total: usize,
    pub active: usize,
}

#[derive(Deserialize)]
pub struct UpdateDetectionConfigRequest {
    pub alert_unknown_ssids: Option<bool>,
    pub karma_threshold: Option<usize>,
    // Per-attack toggles
    pub detect_evil_twin: Option<bool>,
    pub detect_downgrade: Option<bool>,
    pub detect_suspicious_channel: Option<bool>,
    pub detect_karma: Option<bool>,
    pub detect_deauth_flood: Option<bool>,
    pub detect_beacon_flood: Option<bool>,
    pub detect_auth_flood: Option<bool>,
    pub detect_wps_bruteforce: Option<bool>,
    pub detect_disassoc_flood: Option<bool>,
    pub detect_probe_flood: Option<bool>,
    pub detect_ssid_spoofing: Option<bool>,
    pub detect_rapid_bssid_change: Option<bool>,
    pub detect_null_probe_resp: Option<bool>,
    pub detect_assoc_flood: Option<bool>,
    pub detect_rts_cts_abuse: Option<bool>,
    pub detect_pmkid_attack: Option<bool>,
    pub detect_client_targeted_deauth: Option<bool>,
    pub detect_probe_resp_flood: Option<bool>,
    pub detect_hidden_ssid_enum: Option<bool>,
    pub detect_signal_anomaly: Option<bool>,
    // Thresholds
    pub deauth_threshold: Option<usize>,
    pub deauth_window_secs: Option<i64>,
    pub beacon_flood_threshold: Option<usize>,
    pub beacon_flood_window_secs: Option<i64>,
    pub auth_flood_threshold: Option<usize>,
    pub auth_flood_window_secs: Option<i64>,
    pub wps_threshold: Option<usize>,
    pub wps_window_secs: Option<i64>,
    pub disassoc_threshold: Option<usize>,
    pub disassoc_window_secs: Option<i64>,
    pub probe_flood_threshold: Option<usize>,
    pub probe_flood_window_secs: Option<i64>,
    pub rapid_bssid_threshold: Option<usize>,
    pub rapid_bssid_window_secs: Option<i64>,
    pub null_probe_resp_threshold: Option<usize>,
    pub null_probe_resp_window_secs: Option<i64>,
    pub assoc_flood_threshold: Option<usize>,
    pub assoc_flood_window_secs: Option<i64>,
    pub rts_cts_threshold: Option<usize>,
    pub rts_cts_window_secs: Option<i64>,
    pub pmkid_threshold: Option<usize>,
    pub pmkid_window_secs: Option<i64>,
    pub client_deauth_threshold: Option<usize>,
    pub client_deauth_window_secs: Option<i64>,
    pub probe_resp_flood_threshold: Option<usize>,
    pub probe_resp_flood_window_secs: Option<i64>,
    pub hidden_ssid_enum_threshold: Option<usize>,
    pub hidden_ssid_enum_window_secs: Option<i64>,
    pub signal_anomaly_deviation: Option<i8>,
    pub signal_anomaly_min_samples: Option<usize>,
    pub signal_anomaly_consecutive: Option<usize>,
}

#[derive(Serialize)]
pub struct KarmaTrackerResponse {
    pub entries: std::collections::HashMap<String, Vec<String>>,
}

// --- Whitelist handlers ---

pub async fn get_whitelist() -> Json<WhitelistResponse> {
    let entries = lock_or_recover(&rogue::WHITELIST).clone();
    Json(WhitelistResponse { entries })
}

pub async fn add_whitelist_entry(
    Json(body): Json<AddWhitelistRequest>,
) -> Result<Json<rogue::WhitelistEntry>, StatusCode> {
    if body.ssid.trim().is_empty() {
        return Err(StatusCode::BAD_REQUEST);
    }
    let entry = rogue::WhitelistEntry {
        id: format!("wl_{}", &uuid::Uuid::new_v4().to_string()[..8]),
        ssid: body.ssid.trim().to_string(),
        bssid: body.bssid.trim().to_uppercase(),
        security: body.security.trim().to_string(),
        channel: body.channel,
        added_at: chrono::Utc::now().to_rfc3339(),
        notes: body.notes.trim().to_string(),
    };
    if !crate::db::insert_whitelist(&entry) {
        return Err(StatusCode::INTERNAL_SERVER_ERROR);
    }
    lock_or_recover(&rogue::WHITELIST).push(entry.clone());
    Ok(Json(entry))
}

pub async fn update_whitelist_entry(
    Path(id): Path<String>,
    Json(body): Json<UpdateWhitelistRequest>,
) -> Result<Json<rogue::WhitelistEntry>, StatusCode> {
    let mut whitelist = lock_or_recover(&rogue::WHITELIST);
    let entry = whitelist.iter_mut().find(|e| e.id == id);
    let entry = match entry {
        Some(e) => e,
        None => return Err(StatusCode::NOT_FOUND),
    };
    // SSID is immutable — only update other fields
    if let Some(bssid) = &body.bssid {
        entry.bssid = bssid.trim().to_uppercase();
    }
    if let Some(security) = &body.security {
        entry.security = security.trim().to_string();
    }
    if let Some(channel) = body.channel {
        entry.channel = channel;
    }
    if let Some(notes) = &body.notes {
        entry.notes = notes.trim().to_string();
    }
    let updated = entry.clone();
    if !crate::db::insert_whitelist(&updated) {
        return Err(StatusCode::INTERNAL_SERVER_ERROR);
    }
    Ok(Json(updated))
}

pub async fn remove_whitelist_entry(Path(id): Path<String>) -> StatusCode {
    let mut whitelist = lock_or_recover(&rogue::WHITELIST);
    let has_entry = whitelist.iter().any(|e| e.id == id);
    if !has_entry {
        return StatusCode::NOT_FOUND;
    }
    if !crate::db::delete_whitelist(&id) {
        return StatusCode::INTERNAL_SERVER_ERROR;
    }
    whitelist.retain(|e| e.id != id);
    StatusCode::NO_CONTENT
}

// --- Alert handlers ---

pub async fn get_rogue_alerts(
    axum::extract::Query(params): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> Json<AlertsResponse> {
    let alerts = lock_or_recover(&rogue::ROGUE_ALERTS);
    let show_dismissed = params.get("dismissed").map(|v| v == "true").unwrap_or(true);
    let filtered: Vec<rogue::RogueAlert> = alerts
        .iter()
        .filter(|a| show_dismissed || !a.dismissed)
        .cloned()
        .collect();
    let active = alerts.iter().filter(|a| !a.dismissed).count();
    let total = alerts.len();
    drop(alerts);
    Json(AlertsResponse {
        alerts: filtered,
        total,
        active,
    })
}

pub async fn dismiss_rogue_alert(Path(id): Path<String>) -> StatusCode {
    let mut alerts = lock_or_recover(&rogue::ROGUE_ALERTS);
    if let Some(alert) = alerts.iter_mut().find(|a| a.id == id) {
        if !crate::db::update_alert_dismissed(&id, true) {
            return StatusCode::INTERNAL_SERVER_ERROR;
        }
        alert.dismissed = true;
        StatusCode::OK
    } else {
        StatusCode::NOT_FOUND
    }
}

pub async fn clear_rogue_alerts() -> StatusCode {
    if !crate::db::delete_all_alerts() {
        return StatusCode::INTERNAL_SERVER_ERROR;
    }
    lock_or_recover(&rogue::ROGUE_ALERTS).clear();
    StatusCode::NO_CONTENT
}

// --- Config handlers ---

pub async fn get_detection_config() -> Json<rogue::DetectionConfig> {
    Json(lock_or_recover(&rogue::DETECTION_CONFIG).clone())
}

pub async fn update_detection_config(
    Json(body): Json<UpdateDetectionConfigRequest>,
) -> Json<rogue::DetectionConfig> {
    macro_rules! apply_bool {
        ($body:expr, $config:expr, $($field:ident),+ $(,)?) => {
            $(if let Some(v) = $body.$field { $config.$field = v; })+
        };
    }
    macro_rules! apply_positive {
        ($body:expr, $config:expr, $($field:ident),+ $(,)?) => {
            $(if let Some(v) = $body.$field { if v > 0 { $config.$field = v; } })+
        };
    }

    let mut config = lock_or_recover(&rogue::DETECTION_CONFIG);

    apply_bool!(
        body,
        config,
        alert_unknown_ssids,
        detect_evil_twin,
        detect_downgrade,
        detect_suspicious_channel,
        detect_karma,
        detect_deauth_flood,
        detect_beacon_flood,
        detect_auth_flood,
        detect_wps_bruteforce,
        detect_disassoc_flood,
        detect_probe_flood,
        detect_ssid_spoofing,
        detect_rapid_bssid_change,
        detect_null_probe_resp,
        detect_assoc_flood,
        detect_rts_cts_abuse,
        detect_pmkid_attack,
        detect_client_targeted_deauth,
        detect_probe_resp_flood,
        detect_hidden_ssid_enum,
        detect_signal_anomaly,
    );

    apply_positive!(
        body,
        config,
        karma_threshold,
        deauth_threshold,
        deauth_window_secs,
        beacon_flood_threshold,
        beacon_flood_window_secs,
        auth_flood_threshold,
        auth_flood_window_secs,
        wps_threshold,
        wps_window_secs,
        disassoc_threshold,
        disassoc_window_secs,
        probe_flood_threshold,
        probe_flood_window_secs,
        rapid_bssid_threshold,
        rapid_bssid_window_secs,
        null_probe_resp_threshold,
        null_probe_resp_window_secs,
        assoc_flood_threshold,
        assoc_flood_window_secs,
        rts_cts_threshold,
        rts_cts_window_secs,
        pmkid_threshold,
        pmkid_window_secs,
        client_deauth_threshold,
        client_deauth_window_secs,
        probe_resp_flood_threshold,
        probe_resp_flood_window_secs,
        hidden_ssid_enum_threshold,
        hidden_ssid_enum_window_secs,
        signal_anomaly_deviation,
        signal_anomaly_min_samples,
        signal_anomaly_consecutive,
    );

    // Persist to DB
    crate::db::save_detection_config(&config);

    Json(config.clone())
}

// --- Karma tracker handler ---

pub async fn get_karma_tracker() -> Json<KarmaTrackerResponse> {
    let tracker = lock_or_recover(&rogue::KARMA_TRACKER);
    let entries: std::collections::HashMap<String, Vec<String>> = tracker
        .iter()
        .map(|(bssid, ssids)| {
            let mut ssid_list: Vec<String> = ssids.iter().cloned().collect();
            ssid_list.sort();
            (bssid.clone(), ssid_list)
        })
        .collect();
    Json(KarmaTrackerResponse { entries })
}
