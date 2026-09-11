use once_cell::sync::Lazy;
use rusqlite::{Connection, params};
use std::collections::HashMap;
use std::sync::Mutex;

use crate::beacon::model::*;
use crate::beacon::store::{CaptureConfig, lock_or_recover};
use crate::rogue::{DetectionConfig, RogueAlert, WhitelistEntry};

// ---------------------------------------------------------------------------
// Global DB connection
// ---------------------------------------------------------------------------

static DB: Lazy<Mutex<Connection>> = Lazy::new(|| {
    std::fs::create_dir_all("data").expect("Failed to create data/ directory");
    let conn = Connection::open("data/agent.db").expect("Failed to open SQLite database");
    conn.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;")
        .expect("Failed to set PRAGMAs");
    Mutex::new(conn)
});

// ---------------------------------------------------------------------------
// Init: create tables
// ---------------------------------------------------------------------------

pub fn init_db() {
    let conn = lock_or_recover(&DB);
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS access_points (
            store_key TEXT PRIMARY KEY,
            ssid TEXT NOT NULL,
            bssid TEXT NOT NULL,
            frequency INTEGER NOT NULL,
            channel INTEGER NOT NULL,
            security TEXT NOT NULL DEFAULT '',
            ssid_hidden INTEGER NOT NULL DEFAULT 0,
            wps INTEGER NOT NULL DEFAULT 0,
            vendor TEXT,
            ht_supported INTEGER NOT NULL DEFAULT 0,
            vht_supported INTEGER NOT NULL DEFAULT 0,
            encryption_cipher TEXT NOT NULL DEFAULT '',
            authentication_method TEXT NOT NULL DEFAULT '',
            first_seen TEXT NOT NULL,
            last_seen TEXT NOT NULL,
            signal_strength INTEGER NOT NULL DEFAULT -100,
            beacon_interval INTEGER NOT NULL DEFAULT 100,
            mfp_required INTEGER NOT NULL DEFAULT 0,
            mfp_capable INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS handshakes (
            id TEXT PRIMARY KEY,
            store_key TEXT NOT NULL UNIQUE,
            ap_mac TEXT NOT NULL,
            client_mac TEXT NOT NULL,
            ssid TEXT NOT NULL DEFAULT '',
            channel INTEGER NOT NULL DEFAULT 0,
            timestamp TEXT NOT NULL,
            capture_type TEXT NOT NULL DEFAULT 'partial',
            message_pair TEXT NOT NULL DEFAULT '',
            encryption TEXT NOT NULL DEFAULT '',
            anonce TEXT,
            snonce TEXT,
            pmkid TEXT,
            mic TEXT NOT NULL DEFAULT '',
            file_path TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS whitelist (
            id TEXT PRIMARY KEY,
            ssid TEXT NOT NULL,
            bssid TEXT NOT NULL DEFAULT '',
            security TEXT NOT NULL DEFAULT '',
            channel INTEGER,
            added_at TEXT NOT NULL,
            notes TEXT NOT NULL DEFAULT ''
        );

        CREATE TABLE IF NOT EXISTS rogue_alerts (
            id TEXT PRIMARY KEY,
            alert_type TEXT NOT NULL,
            ssid TEXT NOT NULL,
            bssid TEXT NOT NULL,
            details TEXT NOT NULL,
            severity TEXT NOT NULL,
            timestamp TEXT NOT NULL,
            dismissed INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS detection_config (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            config_json TEXT NOT NULL DEFAULT '{}'
        );

        CREATE TABLE IF NOT EXISTS capture_config (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            config_json TEXT NOT NULL DEFAULT '{}'
        );
        ",
    )
    .expect("Failed to create tables");

    // Migrations for existing databases
    let _ = conn.execute_batch("ALTER TABLE handshakes ADD COLUMN pmkid TEXT;");
    let _ = conn.execute_batch(
        "ALTER TABLE access_points ADD COLUMN mfp_required INTEGER NOT NULL DEFAULT 0;",
    );
    let _ = conn.execute_batch(
        "ALTER TABLE access_points ADD COLUMN mfp_capable INTEGER NOT NULL DEFAULT 0;",
    );
    let _ = conn.execute_batch("ALTER TABLE rogue_alerts ADD COLUMN extra TEXT DEFAULT NULL;");
}

// ---------------------------------------------------------------------------
// Load functions
// ---------------------------------------------------------------------------

pub fn load_all_stations() -> Vec<(String, Station)> {
    let conn = lock_or_recover(&DB);
    let mut stmt = conn
        .prepare(
            "SELECT store_key, ssid, bssid, frequency, channel, security, ssid_hidden, wps,
                    vendor, ht_supported, vht_supported, encryption_cipher, authentication_method,
                    first_seen, last_seen, signal_strength, beacon_interval,
                    mfp_required, mfp_capable
             FROM access_points",
        )
        .unwrap();

    let rows = stmt
        .query_map([], |row| {
            let key: String = row.get(0)?;
            let ssid_hidden: bool = row.get::<_, i32>(6)? != 0;
            let wps: bool = row.get::<_, i32>(7)? != 0;
            let ht_supported: bool = row.get::<_, i32>(9)? != 0;
            let vht_supported: bool = row.get::<_, i32>(10)? != 0;
            let signal: i32 = row.get(15)?;
            let beacon_interval: u32 = row.get(16)?;
            let mfp_required: bool = row.get::<_, i32>(17)? != 0;
            let mfp_capable: bool = row.get::<_, i32>(18)? != 0;
            let bssid: String = row.get(2)?;
            let first_seen: String = row.get(13)?;
            let last_seen: String = row.get(14)?;

            let station = Station {
                timestamp: last_seen.clone(),
                first_seen,
                last_seen,
                signal_strength: signal as i8,
                frequency: row.get::<_, u32>(3)? as u16,
                channel: row.get::<_, u32>(4)? as u8,
                src_addr: bssid.clone(),
                bssid,
                ssid: row.get(1)?,
                ssid_hidden,
                ssid_discovered_via: None,
                mut_bssid: String::new(),
                security: row.get(5)?,
                wps,
                wps_device_name: None,
                wps_manufacturer: None,
                wps_model: None,
                wps_model_number: None,
                wps_serial_number: None,
                wps_locked: false,
                packets: 0,
                connected_clients: Vec::new(),
                data: 0,
                beacon_interval: beacon_interval as u16,
                capabilities: Vec::new(),
                supported_rates: Vec::new(),
                extended_supported_rates: Vec::new(),
                ds_parameter: None,
                country_info: None,
                vendor: row.get(8)?,
                max_data_rate: None,
                ht_supported,
                vht_supported,
                beacon_count: 0,
                data_packets: 0,
                management_packets: 0,
                control_packets: 0,
                retry_window_start: String::new(),
                retry_window_retries: 0,
                retry_window_total: 0,
                retry_rate: 0.0,
                channel_utilization: 0.0,
                extended_capabilities: Vec::new(),
                ht_capabilities_list: Vec::new(),
                vht_capabilities_list: Vec::new(),
                he_capabilities_list: Vec::new(),
                encryption_cipher: row.get(11)?,
                authentication_method: row.get(12)?,
                mfp_required,
                mfp_capable,
                signal_history: std::collections::VecDeque::new(),
            };
            Ok((key, station))
        })
        .unwrap();

    rows.filter_map(|r| r.ok()).collect()
}

pub fn load_all_handshakes() -> Vec<(String, Handshake)> {
    let conn = lock_or_recover(&DB);
    let mut stmt = conn
        .prepare(
            "SELECT id, store_key, ap_mac, client_mac, ssid, channel,
                    timestamp, capture_type, message_pair, encryption, anonce, snonce, pmkid, mic, file_path
             FROM handshakes",
        )
        .unwrap();

    let rows = stmt
        .query_map([], |row| {
            let key: String = row.get(1)?;
            let hs = Handshake {
                id: row.get(0)?,
                ap_mac: row.get(2)?,
                client_mac: row.get(3)?,
                ssid: row.get(4)?,
                channel: row.get::<_, u32>(5)? as u8,
                timestamp: row.get(6)?,
                capture_type: row.get(7)?,
                message_pair: row.get(8)?,
                encryption: row.get(9)?,
                anonce: row.get(10)?,
                snonce: row.get(11)?,
                pmkid: row.get(12)?,
                mic: row.get(13)?,
                file_path: row.get(14)?,
                messages: Vec::new(),
                beacon_packets: Vec::new(),
                auth_packets: Vec::new(),
                assoc_packets: Vec::new(),
            };
            Ok((key, hs))
        })
        .unwrap();

    rows.filter_map(|r| r.ok()).collect()
}

pub fn load_all_whitelist() -> Vec<WhitelistEntry> {
    let conn = lock_or_recover(&DB);
    let mut stmt = conn
        .prepare("SELECT id, ssid, bssid, security, channel, added_at, notes FROM whitelist")
        .unwrap();

    let rows = stmt
        .query_map([], |row| {
            Ok(WhitelistEntry {
                id: row.get(0)?,
                ssid: row.get(1)?,
                bssid: row.get(2)?,
                security: row.get(3)?,
                channel: row.get::<_, Option<u32>>(4)?.map(|c| c as u8),
                added_at: row.get(5)?,
                notes: row.get(6)?,
            })
        })
        .unwrap();

    rows.filter_map(|r| r.ok()).collect()
}

pub fn load_all_alerts() -> Vec<RogueAlert> {
    let conn = lock_or_recover(&DB);
    let mut stmt = conn
        .prepare(
            "SELECT id, alert_type, ssid, bssid, details, severity, timestamp, dismissed, extra
             FROM rogue_alerts",
        )
        .unwrap();

    let rows = stmt
        .query_map([], |row| {
            Ok(RogueAlert {
                id: row.get(0)?,
                alert_type: row.get(1)?,
                ssid: row.get(2)?,
                bssid: row.get(3)?,
                details: row.get(4)?,
                severity: row.get(5)?,
                timestamp: row.get(6)?,
                dismissed: row.get::<_, i32>(7)? != 0,
                extra: row
                    .get::<_, Option<String>>(8)?
                    .and_then(|s| serde_json::from_str(&s).ok()),
            })
        })
        .unwrap();

    rows.filter_map(|r| r.ok()).collect()
}

// ---------------------------------------------------------------------------
// Detection config persistence
// ---------------------------------------------------------------------------

pub fn load_detection_config() -> Option<DetectionConfig> {
    let conn = lock_or_recover(&DB);
    let mut stmt = conn
        .prepare("SELECT config_json FROM detection_config WHERE id = 1")
        .ok()?;

    stmt.query_row([], |row| {
        let json_str: String = row.get(0)?;
        Ok(json_str)
    })
    .ok()
    .and_then(|json_str| serde_json::from_str(&json_str).ok())
}

pub fn save_detection_config(config: &DetectionConfig) {
    let json_str = match serde_json::to_string(config) {
        Ok(s) => s,
        Err(e) => {
            tracing::warn!("Failed to serialize detection config: {}", e);
            return;
        }
    };
    let conn = lock_or_recover(&DB);
    conn.execute(
        "INSERT INTO detection_config (id, config_json) VALUES (1, ?1)
         ON CONFLICT(id) DO UPDATE SET config_json = excluded.config_json",
        params![json_str],
    )
    .unwrap_or_else(|e| {
        tracing::warn!("Failed to save detection config: {}", e);
        0
    });
}

// ---------------------------------------------------------------------------
// Capture config persistence
// ---------------------------------------------------------------------------

pub fn load_capture_config() -> Option<CaptureConfig> {
    let conn = lock_or_recover(&DB);
    let mut stmt = conn
        .prepare("SELECT config_json FROM capture_config WHERE id = 1")
        .ok()?;

    stmt.query_row([], |row| {
        let json_str: String = row.get(0)?;
        Ok(json_str)
    })
    .ok()
    .and_then(|json_str| serde_json::from_str(&json_str).ok())
}

pub fn save_capture_config(config: &CaptureConfig) {
    let json_str = match serde_json::to_string(config) {
        Ok(s) => s,
        Err(e) => {
            tracing::warn!("Failed to serialize capture config: {}", e);
            return;
        }
    };
    let conn = lock_or_recover(&DB);
    conn.execute(
        "INSERT INTO capture_config (id, config_json) VALUES (1, ?1)
         ON CONFLICT(id) DO UPDATE SET config_json = excluded.config_json",
        params![json_str],
    )
    .unwrap_or_else(|e| {
        tracing::warn!("Failed to save capture config: {}", e);
        0
    });
}

// ---------------------------------------------------------------------------
// Upsert functions
// ---------------------------------------------------------------------------

pub fn upsert_station(key: &str, station: &Station) {
    let conn = lock_or_recover(&DB);
    conn.execute(
        "INSERT INTO access_points (store_key, ssid, bssid, frequency, channel, security,
         ssid_hidden, wps, vendor, ht_supported, vht_supported, encryption_cipher,
         authentication_method, first_seen, last_seen, signal_strength, beacon_interval,
         mfp_required, mfp_capable)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19)
         ON CONFLICT(store_key) DO UPDATE SET
           ssid=excluded.ssid, security=excluded.security, ssid_hidden=excluded.ssid_hidden,
           wps=excluded.wps, vendor=excluded.vendor, ht_supported=excluded.ht_supported,
           vht_supported=excluded.vht_supported, encryption_cipher=excluded.encryption_cipher,
           authentication_method=excluded.authentication_method, last_seen=excluded.last_seen,
           signal_strength=excluded.signal_strength, beacon_interval=excluded.beacon_interval,
           mfp_required=excluded.mfp_required, mfp_capable=excluded.mfp_capable",
        params![
            key,
            station.ssid,
            station.bssid,
            station.frequency as u32,
            station.channel as u32,
            station.security,
            station.ssid_hidden as i32,
            station.wps as i32,
            station.vendor,
            station.ht_supported as i32,
            station.vht_supported as i32,
            station.encryption_cipher,
            station.authentication_method,
            station.first_seen,
            station.last_seen,
            station.signal_strength as i32,
            station.beacon_interval as u32,
            station.mfp_required as i32,
            station.mfp_capable as i32,
        ],
    )
    .unwrap_or_else(|e| {
        tracing::warn!("Failed to upsert station: {}", e);
        0
    });
}

pub fn upsert_handshake(key: &str, handshake: &Handshake) {
    let conn = lock_or_recover(&DB);
    conn.execute(
        "INSERT INTO handshakes (id, store_key, ap_mac, client_mac, ssid, channel,
         timestamp, capture_type, message_pair, encryption,
         anonce, snonce, pmkid, mic, file_path)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15)
         ON CONFLICT(store_key) DO UPDATE SET
           capture_type=excluded.capture_type, message_pair=excluded.message_pair,
           mic=excluded.mic, anonce=excluded.anonce, snonce=excluded.snonce,
           pmkid=excluded.pmkid",
        params![
            handshake.id,
            key,
            handshake.ap_mac,
            handshake.client_mac,
            handshake.ssid,
            handshake.channel as u32,
            handshake.timestamp,
            handshake.capture_type,
            handshake.message_pair,
            handshake.encryption,
            handshake.anonce,
            handshake.snonce,
            handshake.pmkid,
            handshake.mic,
            handshake.file_path,
        ],
    )
    .unwrap_or_else(|e| {
        tracing::warn!("Failed to upsert handshake: {}", e);
        0
    });
}

pub fn insert_whitelist(entry: &WhitelistEntry) -> bool {
    let conn = lock_or_recover(&DB);
    match conn.execute(
        "INSERT OR REPLACE INTO whitelist (id, ssid, bssid, security, channel, added_at, notes)
         VALUES (?1,?2,?3,?4,?5,?6,?7)",
        params![
            entry.id,
            entry.ssid,
            entry.bssid,
            entry.security,
            entry.channel.map(|c| c as u32),
            entry.added_at,
            entry.notes,
        ],
    ) {
        Ok(_) => true,
        Err(e) => {
            tracing::warn!("Failed to insert whitelist entry: {}", e);
            false
        }
    }
}

pub fn insert_alert(alert: &RogueAlert) -> bool {
    let conn = lock_or_recover(&DB);
    match conn.execute(
        "INSERT OR REPLACE INTO rogue_alerts (id, alert_type, ssid, bssid, details, severity, timestamp, dismissed, extra)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",
        params![
            alert.id,
            alert.alert_type,
            alert.ssid,
            alert.bssid,
            alert.details,
            alert.severity,
            alert.timestamp,
            alert.dismissed as i32,
            alert.extra.as_ref().map(|v| v.to_string()),
        ],
    ) {
        Ok(_) => true,
        Err(e) => {
            tracing::warn!("Failed to insert alert: {}", e);
            false
        }
    }
}

pub fn update_alert_dismissed(id: &str, dismissed: bool) -> bool {
    let conn = lock_or_recover(&DB);
    match conn.execute(
        "UPDATE rogue_alerts SET dismissed = ?1 WHERE id = ?2",
        params![dismissed as i32, id],
    ) {
        Ok(_) => true,
        Err(e) => {
            tracing::warn!("Failed to update alert dismissed: {}", e);
            false
        }
    }
}

// ---------------------------------------------------------------------------
// Delete functions
// ---------------------------------------------------------------------------

pub fn delete_station(key: &str) {
    let conn = lock_or_recover(&DB);
    conn.execute(
        "DELETE FROM access_points WHERE store_key = ?1",
        params![key],
    )
    .unwrap_or_else(|e| {
        tracing::warn!("Failed to delete station: {}", e);
        0
    });
}

pub fn delete_handshake(id: &str) {
    let conn = lock_or_recover(&DB);
    conn.execute("DELETE FROM handshakes WHERE id = ?1", params![id])
        .unwrap_or_else(|e| {
            tracing::warn!("Failed to delete handshake: {}", e);
            0
        });
}

pub fn delete_whitelist(id: &str) -> bool {
    let conn = lock_or_recover(&DB);
    match conn.execute("DELETE FROM whitelist WHERE id = ?1", params![id]) {
        Ok(_) => true,
        Err(e) => {
            tracing::warn!("Failed to delete whitelist: {}", e);
            false
        }
    }
}

pub fn delete_alert(id: &str) -> bool {
    let conn = lock_or_recover(&DB);
    match conn.execute("DELETE FROM rogue_alerts WHERE id = ?1", params![id]) {
        Ok(_) => true,
        Err(e) => {
            tracing::warn!("Failed to delete alert: {}", e);
            false
        }
    }
}

pub fn delete_all_alerts() -> bool {
    let conn = lock_or_recover(&DB);
    match conn.execute("DELETE FROM rogue_alerts", []) {
        Ok(_) => true,
        Err(e) => {
            tracing::warn!("Failed to delete all alerts: {}", e);
            false
        }
    }
}

// ---------------------------------------------------------------------------
// Batch flush functions (periodic)
// ---------------------------------------------------------------------------

pub fn flush_stations(stations: &HashMap<String, Station>) {
    let conn = lock_or_recover(&DB);
    let tx = conn.unchecked_transaction().unwrap();
    {
        let mut stmt = tx
            .prepare_cached(
                "INSERT INTO access_points (store_key, ssid, bssid, frequency, channel, security,
                 ssid_hidden, wps, vendor, ht_supported, vht_supported, encryption_cipher,
                 authentication_method, first_seen, last_seen, signal_strength, beacon_interval,
                 mfp_required, mfp_capable)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19)
                 ON CONFLICT(store_key) DO UPDATE SET
                   ssid=excluded.ssid, security=excluded.security, ssid_hidden=excluded.ssid_hidden,
                   wps=excluded.wps, vendor=excluded.vendor, ht_supported=excluded.ht_supported,
                   vht_supported=excluded.vht_supported, encryption_cipher=excluded.encryption_cipher,
                   authentication_method=excluded.authentication_method, last_seen=excluded.last_seen,
                   signal_strength=excluded.signal_strength, beacon_interval=excluded.beacon_interval,
                   mfp_required=excluded.mfp_required, mfp_capable=excluded.mfp_capable",
            )
            .unwrap();

        for (key, s) in stations {
            let _ = stmt.execute(params![
                key,
                s.ssid,
                s.bssid,
                s.frequency as u32,
                s.channel as u32,
                s.security,
                s.ssid_hidden as i32,
                s.wps as i32,
                s.vendor,
                s.ht_supported as i32,
                s.vht_supported as i32,
                s.encryption_cipher,
                s.authentication_method,
                s.first_seen,
                s.last_seen,
                s.signal_strength as i32,
                s.beacon_interval as u32,
                s.mfp_required as i32,
                s.mfp_capable as i32,
            ]);
        }
    }
    tx.commit()
        .unwrap_or_else(|e| tracing::warn!("Failed to flush stations: {}", e));
}
