use axum::Json;
use serde::Serialize;

#[derive(Serialize)]
pub struct NetInterface {
    pub name: String,
    pub kind: String, // "wireless" | "wired" | "other"
    pub up: bool,
}

#[derive(Serialize)]
pub struct InterfacesResponse {
    pub interfaces: Vec<NetInterface>,
}

/// GET /api/interfaces — enumerate `/sys/class/net`. Used to populate the egress
/// interface dropdown for the rogue-AP NAT tunnel.
pub async fn list_interfaces() -> Json<InterfacesResponse> {
    let mut interfaces = Vec::new();
    if let Ok(entries) = std::fs::read_dir("/sys/class/net") {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            let base = format!("/sys/class/net/{}", name);
            let kind = if std::path::Path::new(&format!("{}/wireless", base)).exists() {
                "wireless"
            } else if std::path::Path::new(&format!("{}/device", base)).exists() {
                "wired"
            } else {
                "other"
            };
            let up = std::fs::read_to_string(format!("{}/operstate", base))
                .map(|s| s.trim() == "up")
                .unwrap_or(false);
            interfaces.push(NetInterface {
                name,
                kind: kind.to_string(),
                up,
            });
        }
    }
    interfaces.sort_by(|a, b| a.name.cmp(&b.name));
    Json(InterfacesResponse { interfaces })
}
