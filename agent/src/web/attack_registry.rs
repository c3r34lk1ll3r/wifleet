//! Registry of running attack child processes.
//!
//! Every start handler that spawns an attack tool (mdk4, hostapd-mana, reaver,
//! dnsmasq, …) registers the resulting `Child` here and gets back an opaque id.
//! The id — not the PID — is what the dashboard carries around. Stopping goes
//! through `remove(id)` → kill the owned `Child` → let the zombie reaper
//! (`main.rs::waitpid(-1, …)`) collect the exit.

use chrono::{DateTime, Utc};
use once_cell::sync::Lazy;
use serde::Serialize;
use std::collections::HashMap;
use std::process::Child;
use std::sync::Mutex;

use crate::beacon::store::lock_or_recover;

/// Attack categories surfaced to the dashboard. These match the strings the
/// frontend already uses in `AttackInfo` / the rogue-AP family detection.
pub const ATTACK_DEAUTH: &str = "deauth";
pub const ATTACK_BEACON_FLOOD: &str = "beacon_flood";
pub const ATTACK_AUTH_FLOOD: &str = "auth_flood";
pub const ATTACK_WPS: &str = "wps_bruteforce";
pub const ATTACK_JAM: &str = "jam";
pub const ATTACK_MANA: &str = "mana";
pub const ATTACK_EVIL_TWIN: &str = "evil_twin";
pub const ATTACK_DHCP_SERVER: &str = "dhcp_server";
pub const ATTACK_TCPDUMP: &str = "tcpdump_capture";

pub struct AttackRecord {
    pub id: String,
    pub attack_type: &'static str,
    pub child: Child,
    pub target: Option<String>,
    pub interface: Option<String>,
    pub started_at: DateTime<Utc>,
}

/// Public projection used by `GET /api/attack/active`. No PID, no cmdline.
#[derive(Serialize, Clone)]
pub struct AttackSummary {
    pub id: String,
    pub attack_type: String,
    pub target: Option<String>,
    pub interface: Option<String>,
    pub started_at: String,
}

pub static ATTACKS: Lazy<Mutex<HashMap<String, AttackRecord>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

pub fn register(
    attack_type: &'static str,
    child: Child,
    target: Option<String>,
    interface: Option<String>,
) -> String {
    let id = format!("atk_{}", &uuid::Uuid::new_v4().simple().to_string()[..12]);
    let record = AttackRecord {
        id: id.clone(),
        attack_type,
        child,
        target,
        interface,
        started_at: Utc::now(),
    };
    lock_or_recover(&ATTACKS).insert(id.clone(), record);
    id
}

pub fn remove(id: &str) -> Option<AttackRecord> {
    lock_or_recover(&ATTACKS).remove(id)
}

/// Remove every record whose interface matches — used by `stop_mana_attack`
/// to tear down `mana`, `dhcp_server`, and anything else tied to that iface.
pub fn remove_by_interface(interface: &str) -> Vec<AttackRecord> {
    let mut map = lock_or_recover(&ATTACKS);
    let ids: Vec<String> = map
        .iter()
        .filter(|(_, r)| r.interface.as_deref() == Some(interface))
        .map(|(k, _)| k.clone())
        .collect();
    ids.into_iter().filter_map(|k| map.remove(&k)).collect()
}

/// Remove records matching both interface and attack type — used to stop a
/// tcpdump capture without touching the mana/dhcp processes on the same iface.
pub fn remove_by_interface_and_type(interface: &str, attack_type: &str) -> Vec<AttackRecord> {
    let mut map = lock_or_recover(&ATTACKS);
    let ids: Vec<String> = map
        .iter()
        .filter(|(_, r)| r.interface.as_deref() == Some(interface) && r.attack_type == attack_type)
        .map(|(k, _)| k.clone())
        .collect();
    ids.into_iter().filter_map(|k| map.remove(&k)).collect()
}

pub fn snapshot() -> Vec<AttackSummary> {
    let map = lock_or_recover(&ATTACKS);
    let mut out: Vec<AttackSummary> = map
        .values()
        .map(|r| AttackSummary {
            id: r.id.clone(),
            attack_type: r.attack_type.to_string(),
            target: r.target.clone(),
            interface: r.interface.clone(),
            started_at: r.started_at.to_rfc3339(),
        })
        .collect();
    out.sort_by(|a, b| b.started_at.cmp(&a.started_at));
    out
}

/// Graceful shutdown: kill every tracked child with SIGKILL. Called from
/// `main.rs::shutdown_signal`. The zombie reaper handles the wait.
pub fn kill_all() {
    let mut map = lock_or_recover(&ATTACKS);
    for (id, rec) in map.drain() {
        tracing::info!(
            "Shutdown: killing {} attack {} (pid {})",
            rec.attack_type,
            id,
            rec.child.id()
        );
        let mut child = rec.child;
        let _ = child.kill();
    }
}
