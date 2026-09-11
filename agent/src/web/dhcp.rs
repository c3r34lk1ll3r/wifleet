use axum::{Json, extract::Path, http::StatusCode};
use serde::{Deserialize, Serialize};
use std::process::Command;

use super::common::{StopAttackResponse, run_command};
use crate::beacon::store::lock_or_recover;

// ==================== DHCP Server ====================

#[derive(Deserialize)]
pub struct DhcpStartRequest {
    pub interface: String,
    pub range_start: String,
    pub range_end: String,
    pub gateway: String,
    pub netmask: String,
    pub dns: String,
    pub lease_time: u32,
}

#[derive(Serialize)]
pub struct DhcpStartResponse {
    pub success: bool,
    pub message: String,
    pub pid: Option<u32>,
    pub config_file: Option<String>,
}

pub async fn start_dhcp_server(
    Json(payload): Json<DhcpStartRequest>,
) -> Result<Json<DhcpStartResponse>, StatusCode> {
    use std::fs;
    use std::io::Write;

    // [A2] Validate interface name — prevents path traversal and regex injection
    if !super::common::is_valid_interface_name(&payload.interface) {
        return Ok(Json(DhcpStartResponse {
            success: false,
            message:
                "Invalid interface name. Only alphanumeric, '-' and '_' allowed (max 15 chars)."
                    .to_string(),
            pid: None,
            config_file: None,
        }));
    }

    if !is_valid_ip(&payload.range_start)
        || !is_valid_ip(&payload.range_end)
        || !is_valid_ip(&payload.gateway)
        || !is_valid_ip(&payload.netmask)
    {
        return Ok(Json(DhcpStartResponse {
            success: false,
            message: "Invalid IP address format".to_string(),
            pid: None,
            config_file: None,
        }));
    }

    fs::create_dir_all("/tmp/agent_dhcp").map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;

    let config_path = format!("/tmp/agent_dhcp/dnsmasq_{}.conf", payload.interface);
    let lease_file = format!("/tmp/agent_dhcp/dnsmasq_{}.leases", payload.interface);

    let mut config = String::new();
    config.push_str(&format!("interface={}\n", payload.interface));
    config.push_str(&format!(
        "dhcp-range={},{},{},{}s\n",
        payload.range_start, payload.range_end, payload.netmask, payload.lease_time
    ));
    config.push_str(&format!("dhcp-option=3,{}\n", payload.gateway));

    for dns in payload.dns.split(',') {
        let dns = dns.trim();
        if !dns.is_empty() && is_valid_ip(dns) {
            config.push_str(&format!("dhcp-option=6,{}\n", dns));
        }
    }

    config.push_str(&format!("dhcp-leasefile={}\n", lease_file));
    config.push_str("bind-interfaces\n");
    config.push_str("no-daemon\n");
    config.push_str("log-dhcp\n");

    let mut file = fs::File::create(&config_path).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    file.write_all(config.as_bytes())
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;

    tracing::debug!("DHCP config written to: {}", config_path);

    let cidr = netmask_to_cidr(&payload.netmask);
    let interface_ip = format!("{}/{}", payload.gateway, cidr);

    tracing::debug!(
        "Configuring interface {} with IP {}",
        payload.interface,
        interface_ip
    );

    if let Err(e) = Command::new("ip")
        .args(["link", "set", &payload.interface, "up"])
        .output()
    {
        return Ok(Json(DhcpStartResponse {
            success: false,
            message: format!("Failed to bring interface up: {}", e),
            pid: None,
            config_file: None,
        }));
    }

    // [D12] Assign the gateway IP to the AP interface. `ip addr add` returns
    // RTNETLINK "File exists" if the address is already present — that's fine.
    match Command::new("ip")
        .args(["addr", "add", &interface_ip, "dev", &payload.interface])
        .output()
    {
        Ok(out) if !out.status.success() => {
            let stderr = String::from_utf8_lossy(&out.stderr);
            // "RTNETLINK answers: File exists" means the IP is already set — OK
            if !stderr.contains("File exists") {
                tracing::warn!(
                    "ip addr add failed on {}: {}",
                    payload.interface,
                    stderr.trim()
                );
            }
        }
        Err(e) => {
            tracing::warn!("ip addr add exec error on {}: {}", payload.interface, e);
        }
        _ => {}
    }

    // [D12] Verify the gateway IP actually landed on the interface before
    // starting dnsmasq — if it didn't, DHCP will silently hand out addresses
    // that nobody can route to.
    let ip_check = Command::new("ip")
        .args(["addr", "show", "dev", &payload.interface])
        .output();
    let ip_present = ip_check
        .as_ref()
        .ok()
        .map(|o| String::from_utf8_lossy(&o.stdout).contains(&payload.gateway))
        .unwrap_or(false);
    if !ip_present {
        return Ok(Json(DhcpStartResponse {
            success: false,
            message: format!(
                "Gateway IP {} was not assigned to {}. Check interface state.",
                payload.gateway, payload.interface
            ),
            pid: None,
            config_file: None,
        }));
    }

    if std::process::Command::new("which")
        .arg("dnsmasq")
        .output()
        .ok()
        .map(|o| !o.status.success())
        .unwrap_or(true)
    {
        return Ok(Json(DhcpStartResponse {
            success: false,
            message: "dnsmasq not installed. Install with: apt install dnsmasq".to_string(),
            pid: None,
            config_file: None,
        }));
    }

    let args = vec!["-C".to_string(), config_path.clone(), "-k".to_string()];

    match run_command("dnsmasq", &args) {
        Ok(child) => {
            let child_pid = child.id();
            let target = Some(format!(
                "iface={} range={}-{}",
                payload.interface, payload.range_start, payload.range_end
            ));
            let _attack_id = super::attack_registry::register(
                super::attack_registry::ATTACK_DHCP_SERVER,
                child,
                target,
                Some(payload.interface.clone()),
            );
            Ok(Json(DhcpStartResponse {
                success: true,
                message: format!(
                    "DHCP server started on {} (range: {} - {})",
                    payload.interface, payload.range_start, payload.range_end
                ),
                pid: Some(child_pid),
                config_file: Some(config_path),
            }))
        }
        Err(e) => Ok(Json(DhcpStartResponse {
            success: false,
            message: format!("Failed to start dnsmasq: {}", e),
            pid: None,
            config_file: None,
        })),
    }
}

fn is_valid_ip(ip: &str) -> bool {
    let parts: Vec<&str> = ip.split('.').collect();
    if parts.len() != 4 {
        return false;
    }
    parts.iter().all(|part| part.parse::<u8>().is_ok())
}

#[derive(Serialize)]
pub struct DhcpLeaseInfo {
    pub mac_address: String,
    pub ip_address: String,
    pub hostname: String,
    pub expires_at: String,
    pub vendor: String,
}

#[derive(Serialize)]
pub struct DhcpInfoResponse {
    pub running: bool,
    pub interface: Option<String>,
    pub pid: Option<u32>,
    pub config_file: Option<String>,
    pub lease_file: Option<String>,
    pub active_leases: Vec<DhcpLeaseInfo>,
    pub total_leases: u32,
    pub range_start: Option<String>,
    pub range_end: Option<String>,
    pub gateway: Option<String>,
    pub dns_servers: Vec<String>,
}

pub async fn get_dhcp_info(Path(interface): Path<String>) -> Json<DhcpInfoResponse> {
    use std::fs;

    // [A2] Validate interface name from path parameter
    if !super::common::is_valid_interface_name(&interface) {
        return Json(DhcpInfoResponse {
            running: false,
            interface: Some(interface),
            pid: None,
            config_file: None,
            lease_file: None,
            active_leases: Vec::new(),
            total_leases: 0,
            range_start: None,
            range_end: None,
            gateway: None,
            dns_servers: Vec::new(),
        });
    }

    let mut running = false;
    let mut pid: Option<u32> = None;
    let config_path = format!("/tmp/agent_dhcp/dnsmasq_{}.conf", interface);

    if let Ok(output) = Command::new("pgrep").args(["-f", &config_path]).output() {
        let stdout = String::from_utf8_lossy(&output.stdout);
        if let Some(line) = stdout.lines().next()
            && let Ok(p) = line.trim().parse::<u32>()
        {
            running = true;
            pid = Some(p);
        }
    }

    if !running {
        return Json(DhcpInfoResponse {
            running: false,
            interface: Some(interface),
            pid: None,
            config_file: None,
            lease_file: None,
            active_leases: Vec::new(),
            total_leases: 0,
            range_start: None,
            range_end: None,
            gateway: None,
            dns_servers: Vec::new(),
        });
    }

    let mut range_start: Option<String> = None;
    let mut range_end: Option<String> = None;
    let mut gateway: Option<String> = None;
    let mut dns_servers: Vec<String> = Vec::new();

    if let Ok(config) = fs::read_to_string(&config_path) {
        for line in config.lines() {
            let line = line.trim();
            if line.starts_with("dhcp-range=") {
                let range_str = line.replace("dhcp-range=", "");
                let parts: Vec<&str> = range_str.split(',').collect();
                if parts.len() >= 2 {
                    range_start = Some(parts[0].to_string());
                    range_end = Some(parts[1].to_string());
                }
            } else if line.starts_with("dhcp-option=3,") {
                gateway = Some(line.replace("dhcp-option=3,", ""));
            } else if line.starts_with("dhcp-option=6,") {
                dns_servers.push(line.replace("dhcp-option=6,", ""));
            }
        }
    }

    let lease_file = format!("/tmp/agent_dhcp/dnsmasq_{}.leases", interface);
    let mut active_leases: Vec<DhcpLeaseInfo> = Vec::new();

    if let Ok(leases_content) = fs::read_to_string(&lease_file) {
        for line in leases_content.lines() {
            let parts: Vec<&str> = line.split_whitespace().collect();
            if parts.len() >= 4 {
                let expiry_timestamp = parts[0];
                let mac = parts[1].to_uppercase();
                let ip = parts[2];
                let hostname = if parts[3] == "*" {
                    "Unknown".to_string()
                } else {
                    parts[3].to_string()
                };

                let expires_at = if let Ok(timestamp) = expiry_timestamp.parse::<i64>() {
                    use chrono::DateTime;
                    DateTime::from_timestamp(timestamp, 0)
                        .map(|dt| dt.to_rfc3339())
                        .unwrap_or_else(|| "Unknown".to_string())
                } else {
                    "Unknown".to_string()
                };

                active_leases.push(DhcpLeaseInfo {
                    mac_address: mac.clone(),
                    ip_address: ip.to_string(),
                    hostname,
                    expires_at,
                    vendor: crate::oui::lookup_manufacturer(&mac)
                        .unwrap_or_else(|| "Unknown".to_string()),
                });
            }
        }
    }

    let total_leases = active_leases.len() as u32;

    Json(DhcpInfoResponse {
        running,
        interface: Some(interface),
        pid,
        config_file: Some(config_path),
        lease_file: Some(lease_file),
        active_leases,
        total_leases,
        range_start,
        range_end,
        gateway,
        dns_servers,
    })
}

fn netmask_to_cidr(netmask: &str) -> u8 {
    let parts: Vec<&str> = netmask.split('.').collect();
    if parts.len() != 4 {
        return 24;
    }

    let mut cidr = 0u8;
    for part in parts {
        if let Ok(octet) = part.parse::<u8>() {
            cidr += octet.count_ones() as u8;
        }
    }

    cidr
}

// ==================== Stop DHCP Server ====================

#[derive(Deserialize)]
pub struct DhcpStopRequest {
    pub interface: Option<String>,
}

pub async fn stop_dhcp_server(Json(payload): Json<DhcpStopRequest>) -> Json<StopAttackResponse> {
    // [A2] Validate interface name if provided
    if let Some(ref iface) = payload.interface {
        if !super::common::is_valid_interface_name(iface) {
            return Json(StopAttackResponse {
                success: false,
                message:
                    "Invalid interface name. Only alphanumeric, '-' and '_' allowed (max 15 chars)."
                        .to_string(),
            });
        }
    }
    if let Some(ref iface) = payload.interface {
        // Remove tracked registry entries for this interface first — the owned
        // Child handles in those records are the authoritative way to kill.
        let mut killed_any = false;
        for mut rec in super::attack_registry::remove_by_interface(iface) {
            if rec.attack_type == super::attack_registry::ATTACK_DHCP_SERVER {
                let _ = rec.child.kill();
                let _ = rec.child.try_wait();
                killed_any = true;
            } else {
                // Not a dhcp server — put it back by not killing. Dropping the
                // record drops the Child handle; the process continues running
                // but we've lost tracking. Re-register so listing stays correct.
                let reinsert_type = rec.attack_type;
                let reinsert_iface = rec.interface.clone();
                let reinsert_target = rec.target.clone();
                super::attack_registry::register(
                    reinsert_type,
                    rec.child,
                    reinsert_target,
                    reinsert_iface,
                );
            }
        }

        if !killed_any {
            // Fallback for legacy entries not in the registry.
            let config_path = format!("/tmp/agent_dhcp/dnsmasq_{}.conf", iface);
            if let Err(e) = Command::new("pkill").args(["-f", &config_path]).output() {
                tracing::warn!("Failed to pkill dnsmasq on {}: {}", iface, e);
            }
        }

        // Remove the IP address we assigned
        if let Err(e) = Command::new("ip")
            .args(["addr", "flush", "dev", iface])
            .output()
        {
            tracing::warn!("Failed to flush IP on {}: {}", iface, e);
        }

        Json(StopAttackResponse {
            success: true,
            message: format!("Stopped DHCP server on {}", iface),
        })
    } else {
        // Kill every tracked dhcp_server in the registry.
        let map_snapshot: Vec<String> = {
            let map = lock_or_recover(&super::attack_registry::ATTACKS);
            map.values()
                .filter(|r| r.attack_type == super::attack_registry::ATTACK_DHCP_SERVER)
                .map(|r| r.id.clone())
                .collect()
        };
        for id in map_snapshot {
            if let Some(mut rec) = super::attack_registry::remove(&id) {
                let _ = rec.child.kill();
                let _ = rec.child.try_wait();
            }
        }

        // Fallback pkill to catch legacy untracked instances.
        if let Err(e) = Command::new("pkill")
            .args(["-f", "dnsmasq.*agent_dhcp"])
            .output()
        {
            tracing::warn!("Failed to pkill all agent dnsmasq instances: {}", e);
        }

        Json(StopAttackResponse {
            success: true,
            message: "Stopped all DHCP server processes".to_string(),
        })
    }
}
