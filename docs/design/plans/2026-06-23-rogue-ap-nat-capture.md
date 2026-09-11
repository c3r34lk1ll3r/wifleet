# Rogue-AP NAT Tunnel + tcpdump Capture — Implementation Plan

> **For agentic workers:** Implement task-by-task. Steps use checkbox (`- [ ]`) syntax.
> This repo is **not** a git repository and the Rust agent has **no test harness**, so
> "commit" steps are replaced by build-verification gates (`cargo check`, `tsc`, `npm test`).

**Goal:** Add a NAT tunnel (rogue-AP iface → user-selected egress iface) and a live
tcpdump capture to the rogue-AP feature, across agent, proxy, and dashboard.

**Architecture:** New agent modules mirror `web/dhcp.rs` (validate → shell out →
track state). NAT state is tracked in a dedicated `Lazy<Mutex<HashMap>>` (it's iptables
rules, not a process); tcpdump is a child process tracked in `attack_registry`. Proxy
adds `/proxy/*` mirrors that thread `device_id`. Dashboard adds two cards to `ConfigTab`.

**Tech Stack:** Rust/Axum, Express/TypeScript, React/Ant Design.

**Reference helpers (verified):**
- `crate::web::common::is_valid_interface_name(&str) -> bool`
- `crate::web::common::run_command(cmd: &str, args: &[String]) -> io::Result<Child>`
- `StopAttackResponse { success: bool, message: String }`
- `attack_registry::register(attack_type: &'static str, child: Child, target: Option<String>, interface: Option<String>) -> String`
- `attack_registry::remove(id) / remove_by_interface(iface) -> Vec<AttackRecord>`

---

## File Structure

**Agent (create):** `web/interfaces.rs`, `web/nat.rs`, `web/tcpdump.rs`
**Agent (modify):** `web/attack_registry.rs` (+`ATTACK_TCPDUMP`, +`remove_by_interface_and_type`), `web/mod.rs` (decls+re-exports), `web/mana/mod.rs` (teardown hook in `stop_mana_attack`), `main.rs` (routes), `DEPENDENCIES.md`
**Proxy (modify):** `server/proxy.ts` (new routes)
**Frontend (modify):** `src/services/apiService.ts`, `src/services/attackApi.ts`, `src/pages/rogue-ap/components/ConfigTab.tsx`, `src/pages/rogue-ap/components/types.ts`, `src/pages/rogue-ap/index.tsx`

---

## Task 1 — attack_registry: ATTACK_TCPDUMP + typed removal

**Files:** Modify `agent/src/web/attack_registry.rs`

- [ ] Add const after `ATTACK_DHCP_SERVER`:
```rust
pub const ATTACK_TCPDUMP: &str = "tcpdump_capture";
```
- [ ] Add helper after `remove_by_interface`:
```rust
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
```
- [ ] **Verify:** `cd agent && cargo check` → clean.

---

## Task 2 — agent `web/interfaces.rs`

**Files:** Create `agent/src/web/interfaces.rs`

- [ ] Create file:
```rust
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

/// GET /api/interfaces — enumerate /sys/class/net.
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
            interfaces.push(NetInterface { name, kind: kind.to_string(), up });
        }
    }
    interfaces.sort_by(|a, b| a.name.cmp(&b.name));
    Json(InterfacesResponse { interfaces })
}
```
- [ ] **Verify:** added to `web/mod.rs` in Task 6, then `cargo check`.

---

## Task 3 — agent `web/nat.rs`

**Files:** Create `agent/src/web/nat.rs`

- [ ] Create file:
```rust
use axum::{Json, extract::Path};
use once_cell::sync::Lazy;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::process::Command;
use std::sync::Mutex;

use super::common::{StopAttackResponse, is_valid_interface_name};
use crate::beacon::store::lock_or_recover;

struct NatState {
    egress_interface: String,
    prior_ip_forward: String,
}

static NAT_STATE: Lazy<Mutex<HashMap<String, NatState>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

#[derive(Deserialize)]
pub struct NatStartRequest {
    pub ap_interface: String,
    pub egress_interface: String,
}

#[derive(Serialize)]
pub struct NatStartResponse {
    pub success: bool,
    pub message: String,
    pub egress_interface: Option<String>,
}

#[derive(Deserialize)]
pub struct NatStopRequest {
    pub ap_interface: String,
}

#[derive(Serialize)]
pub struct NatStatusResponse {
    pub active: bool,
    pub egress_interface: Option<String>,
}

fn iptables(args: &[&str]) -> bool {
    Command::new("iptables")
        .args(args)
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

fn forward_rules(ap: &str, egress: &str) -> Vec<Vec<String>> {
    vec![
        vec!["-t".into(), "nat".into(), "POSTROUTING".into(), "-o".into(), egress.into(), "-j".into(), "MASQUERADE".into()],
        vec!["FORWARD".into(), "-i".into(), egress.into(), "-o".into(), ap.into(), "-m".into(), "state".into(), "--state".into(), "RELATED,ESTABLISHED".into(), "-j".into(), "ACCEPT".into()],
        vec!["FORWARD".into(), "-i".into(), ap.into(), "-o".into(), egress.into(), "-j".into(), "ACCEPT".into()],
    }
}

fn apply_rules(ap: &str, egress: &str, action: &str) {
    // action is "-A" (append) or "-D" (delete). The nat-table rule keeps "-t nat".
    for rule in forward_rules(ap, egress) {
        let mut args: Vec<String> = Vec::new();
        if rule[0] == "-t" {
            args.push("-t".into());
            args.push("nat".into());
            args.push(action.into());
            args.extend(rule[2..].iter().cloned());
        } else {
            args.push(action.into());
            args.extend(rule.iter().cloned());
        }
        let argv: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
        iptables(&argv);
    }
}

fn read_ip_forward() -> String {
    std::fs::read_to_string("/proc/sys/net/ipv4/ip_forward")
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|_| "0".to_string())
}

fn write_ip_forward(v: &str) {
    let _ = std::fs::write("/proc/sys/net/ipv4/ip_forward", format!("{}\n", v));
}

/// Best-effort teardown used by the rogue-AP stop path.
pub fn teardown_for_interface(ap_interface: &str) {
    let state = lock_or_recover(&NAT_STATE).remove(ap_interface);
    if let Some(state) = state {
        apply_rules(ap_interface, &state.egress_interface, "-D");
        write_ip_forward(&state.prior_ip_forward);
        tracing::info!("[nat] torn down NAT for {} -> {}", ap_interface, state.egress_interface);
    }
}

pub async fn start_nat(Json(payload): Json<NatStartRequest>) -> Json<NatStartResponse> {
    if !is_valid_interface_name(&payload.ap_interface) || !is_valid_interface_name(&payload.egress_interface) {
        return Json(NatStartResponse { success: false, message: "Invalid interface name".into(), egress_interface: None });
    }
    if payload.ap_interface == payload.egress_interface {
        return Json(NatStartResponse { success: false, message: "AP and egress interface must differ".into(), egress_interface: None });
    }
    if Command::new("which").arg("iptables").output().ok().map(|o| !o.status.success()).unwrap_or(true) {
        return Json(NatStartResponse { success: false, message: "iptables not installed".into(), egress_interface: None });
    }
    // Idempotent: tear down any prior NAT on this AP iface first.
    teardown_for_interface(&payload.ap_interface);

    let prior = read_ip_forward();
    write_ip_forward("1");
    apply_rules(&payload.ap_interface, &payload.egress_interface, "-A");

    lock_or_recover(&NAT_STATE).insert(
        payload.ap_interface.clone(),
        NatState { egress_interface: payload.egress_interface.clone(), prior_ip_forward: prior },
    );
    Json(NatStartResponse {
        success: true,
        message: format!("NAT tunnel active: {} -> {}", payload.ap_interface, payload.egress_interface),
        egress_interface: Some(payload.egress_interface),
    })
}

pub async fn stop_nat(Json(payload): Json<NatStopRequest>) -> Json<StopAttackResponse> {
    if !is_valid_interface_name(&payload.ap_interface) {
        return Json(StopAttackResponse { success: false, message: "Invalid interface name".into() });
    }
    teardown_for_interface(&payload.ap_interface);
    Json(StopAttackResponse { success: true, message: "NAT tunnel stopped".into() })
}

pub async fn get_nat_status(Path(ap_interface): Path<String>) -> Json<NatStatusResponse> {
    let map = lock_or_recover(&NAT_STATE);
    match map.get(&ap_interface) {
        Some(s) => Json(NatStatusResponse { active: true, egress_interface: Some(s.egress_interface.clone()) }),
        None => Json(NatStatusResponse { active: false, egress_interface: None }),
    }
}
```
- [ ] **Note:** the `forward_rules` closing brace is `]` not `}` — typed correctly during implementation.
- [ ] **Verify** with Task 6 wiring → `cargo check`.

---

## Task 4 — agent `web/tcpdump.rs`

**Files:** Create `agent/src/web/tcpdump.rs`

- [ ] Create file:
```rust
use axum::{Json, extract::Path, http::{StatusCode, header::{CONTENT_DISPOSITION, CONTENT_TYPE}}, response::IntoResponse};
use serde::{Deserialize, Serialize};
use std::process::Command;

use super::common::{StopAttackResponse, is_valid_interface_name, run_command};
use super::attack_registry::{self, ATTACK_TCPDUMP};

const CAPTURE_DIR: &str = "/tmp/agent_capture";

#[derive(Deserialize)]
pub struct TcpdumpStartRequest {
    pub interface: String,
    pub filter: Option<String>,
}

#[derive(Serialize)]
pub struct TcpdumpStartResponse {
    pub success: bool,
    pub message: String,
    pub pid: Option<u32>,
    pub file: Option<String>,
}

#[derive(Deserialize)]
pub struct TcpdumpStopRequest {
    pub interface: String,
}

#[derive(Serialize)]
pub struct TcpdumpStatusResponse {
    pub active: bool,
    pub file: Option<String>,
    pub size_bytes: u64,
}

fn capture_file_for(interface: &str) -> Option<String> {
    // newest tcpdump_<iface>_*.pcap for this interface
    let prefix = format!("tcpdump_{}_", interface);
    std::fs::read_dir(CAPTURE_DIR).ok()?
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            if name.starts_with(&prefix) && name.ends_with(".pcap") {
                Some(format!("{}/{}", CAPTURE_DIR, name))
            } else { None }
        })
        .max()
}

pub async fn start_tcpdump(Json(payload): Json<TcpdumpStartRequest>) -> Json<TcpdumpStartResponse> {
    if !is_valid_interface_name(&payload.interface) {
        return Json(TcpdumpStartResponse { success: false, message: "Invalid interface name".into(), pid: None, file: None });
    }
    if Command::new("which").arg("tcpdump").output().ok().map(|o| !o.status.success()).unwrap_or(true) {
        return Json(TcpdumpStartResponse { success: false, message: "tcpdump not installed".into(), pid: None, file: None });
    }
    if std::fs::create_dir_all(CAPTURE_DIR).is_err() {
        return Json(TcpdumpStartResponse { success: false, message: "Failed to create capture dir".into(), pid: None, file: None });
    }
    let ts = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let file = format!("{}/tcpdump_{}_{}.pcap", CAPTURE_DIR, payload.interface, ts);

    let mut args: Vec<String> = vec!["-i".into(), payload.interface.clone(), "-w".into(), file.clone(), "-U".into()];
    if let Some(filter) = payload.filter.as_ref() {
        // BPF filter expression: append each whitespace-separated token as its own
        // argv element. Passed as argv to Command — never through a shell.
        for token in filter.split_whitespace() {
            args.push(token.to_string());
        }
    }
    match run_command("tcpdump", &args) {
        Ok(child) => {
            let pid = child.id();
            attack_registry::register(ATTACK_TCPDUMP, child, Some(format!("iface={} file={}", payload.interface, file)), Some(payload.interface.clone()));
            Json(TcpdumpStartResponse { success: true, message: format!("Capture started on {}", payload.interface), pid: Some(pid), file: Some(file) })
        }
        Err(e) => Json(TcpdumpStartResponse { success: false, message: format!("Failed to start tcpdump: {}", e), pid: None, file: None }),
    }
}

pub async fn stop_tcpdump(Json(payload): Json<TcpdumpStopRequest>) -> Json<StopAttackResponse> {
    if !is_valid_interface_name(&payload.interface) {
        return Json(StopAttackResponse { success: false, message: "Invalid interface name".into() });
    }
    let removed = attack_registry::remove_by_interface_and_type(&payload.interface, ATTACK_TCPDUMP);
    for rec in removed {
        let mut child = rec.child;
        let _ = child.kill();
    }
    Json(StopAttackResponse { success: true, message: "Capture stopped".into() })
}

pub async fn get_tcpdump_status(Path(interface): Path<String>) -> Json<TcpdumpStatusResponse> {
    let active = {
        let map = attack_registry::ATTACKS.lock();
        map.map(|m| m.values().any(|r| r.attack_type == ATTACK_TCPDUMP && r.interface.as_deref() == Some(&interface))).unwrap_or(false)
    };
    let file = capture_file_for(&interface);
    let size_bytes = file.as_ref().and_then(|f| std::fs::metadata(f).ok()).map(|m| m.len()).unwrap_or(0);
    Json(TcpdumpStatusResponse { active, file, size_bytes })
}

pub async fn download_tcpdump(Path(interface): Path<String>) -> Result<impl IntoResponse, StatusCode> {
    if !is_valid_interface_name(&interface) {
        return Err(StatusCode::BAD_REQUEST);
    }
    let file = capture_file_for(&interface).ok_or(StatusCode::NOT_FOUND)?;
    let bytes = std::fs::read(&file).map_err(|_| StatusCode::NOT_FOUND)?;
    let filename = format!("capture_{}.pcap", interface);
    Ok((
        [
            (CONTENT_TYPE, "application/vnd.tcpdump.pcap".to_string()),
            (CONTENT_DISPOSITION, format!("attachment; filename=\"{}\"", filename)),
        ],
        bytes,
    ))
}
```
- [ ] **Verify** with Task 6 wiring → `cargo check`.

---

## Task 5 — rogue-AP stop teardown hook

**Files:** Modify `agent/src/web/mana/mod.rs` (`stop_mana_attack`, after `remove_by_interface`)

- [ ] Find the `super::attack_registry::remove_by_interface(iface)` call in `stop_mana_attack` and add immediately after the loop/cleanup that uses it:
```rust
crate::web::nat::teardown_for_interface(iface);
```
(Place alongside the existing `cleanup_interface_state(iface);` call so NAT is dropped whenever the AP is stopped.)
- [ ] **Verify:** `cargo check`.

---

## Task 6 — web/mod.rs declarations + re-exports, main.rs routes

**Files:** Modify `agent/src/web/mod.rs`, `agent/src/main.rs`

- [ ] In `web/mod.rs` add module decls (alphabetical area):
```rust
pub mod interfaces;
pub mod nat;
pub mod tcpdump;
```
- [ ] In `web/mod.rs` add re-exports:
```rust
pub use interfaces::list_interfaces;
pub use nat::{get_nat_status, start_nat, stop_nat};
pub use tcpdump::{download_tcpdump, get_tcpdump_status, start_tcpdump, stop_tcpdump};
```
- [ ] In `main.rs`, add routes near the dhcp routes:
```rust
.route("/api/interfaces", get(web::list_interfaces))
.route("/api/nat/start", post(web::start_nat))
.route("/api/nat/stop", post(web::stop_nat))
.route("/api/nat/{interface}/status", get(web::get_nat_status))
.route("/api/capture/tcpdump/start", post(web::start_tcpdump))
.route("/api/capture/tcpdump/stop", post(web::stop_tcpdump))
.route("/api/capture/tcpdump/{interface}/status", get(web::get_tcpdump_status))
.route("/api/capture/tcpdump/{interface}/download", get(web::download_tcpdump))
```
- [ ] **Verify:** `cd agent && cargo check` → clean (only the 3 pre-existing warnings); `cargo fmt`.

---

## Task 7 — proxy routes

**Files:** Modify `wifi-analyzer-dashboard/server/proxy.ts` (near the dhcp/capture routes)

- [ ] Add routes (using existing `resolveDevice`, `extractDeviceId`, `stripDeviceId`, `forwardAction`, `pipeFetchToResponse`, `respondOffline`):
```ts
// ── Interfaces ──
router.get('/interfaces', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const result = await forwardAction(device, '/interfaces', 'GET', {});
  res.status(result.status).json(result.data);
});

// ── NAT tunnel ──
router.post('/nat/start', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const r = await forwardAction(device, '/nat/start', 'POST', stripDeviceId(req.body));
  res.status(r.status).json(r.data);
});
router.post('/nat/stop', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const r = await forwardAction(device, '/nat/stop', 'POST', stripDeviceId(req.body));
  res.status(r.status).json(r.data);
});
router.get('/nat/:iface/status', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const r = await forwardAction(device, `/nat/${encodeURIComponent(req.params.iface as string)}/status`, 'GET', {});
  res.status(r.status).json(r.data);
});

// ── tcpdump capture ──
router.post('/capture/tcpdump/start', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const r = await forwardAction(device, '/capture/tcpdump/start', 'POST', stripDeviceId(req.body));
  res.status(r.status).json(r.data);
});
router.post('/capture/tcpdump/stop', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const r = await forwardAction(device, '/capture/tcpdump/stop', 'POST', stripDeviceId(req.body));
  res.status(r.status).json(r.data);
});
router.get('/capture/tcpdump/:iface/status', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const r = await forwardAction(device, `/capture/tcpdump/${encodeURIComponent(req.params.iface as string)}/status`, 'GET', {});
  res.status(r.status).json(r.data);
});
router.get('/capture/tcpdump/:iface/download', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const iface = encodeURIComponent(req.params.iface as string);
  const url = `${device.api_url.replace(/\/$/, '')}/api/capture/tcpdump/${iface}/download`;
  try {
    const upstream = await fetch(url, { headers: device.api_key ? { 'X-API-Key': device.api_key } : {} });
    if (!upstream.ok || !upstream.body) { respondOffline(res, `Capture download failed (${upstream.status})`); return; }
    res.setHeader('Content-Type', upstream.headers.get('content-type') ?? 'application/vnd.tcpdump.pcap');
    res.setHeader('Content-Disposition', upstream.headers.get('content-disposition') ?? `attachment; filename="capture_${iface}.pcap"`);
    await pipeFetchToResponse(upstream, res);
  } catch (e) {
    respondOffline(res, `Capture download error: ${(e as Error).message}`);
  }
});
```
- [ ] **Note:** match the exact `forwardAction` signature and the agent-base-URL/`X-API-Key` convention already used by the handshake download route in this file; adjust header name if it differs.
- [ ] **Verify:** `npx tsc --noEmit -p server/tsconfig.json` → clean.

---

## Task 8 — frontend services

**Files:** Modify `src/services/apiService.ts` (interfaces list), `src/services/attackApi.ts` (nat + capture)

- [ ] In `apiService.ts`:
```ts
export const listInterfaces = (deviceId?: number): Promise<{ interfaces: { name: string; kind: string; up: boolean }[] }> =>
  get(buildProxyUrl('/proxy/interfaces', deviceId));
```
- [ ] In `attackApi.ts` (mirroring `startDhcpServer`):
```ts
export const startNat = (params: { ap_interface: string; egress_interface: string }, deviceId?: number): Promise<any> =>
  post(`${API_BASE}/proxy/nat/start`, { ...params, ...(deviceId ? { device_id: deviceId } : {}) });
export const stopNat = (ap_interface: string, deviceId?: number): Promise<any> =>
  post(`${API_BASE}/proxy/nat/stop`, { ap_interface, ...(deviceId ? { device_id: deviceId } : {}) });
export const getNatStatus = (iface: string, deviceId?: number): Promise<any> =>
  get(buildProxyUrl(`/proxy/nat/${encodeURIComponent(iface)}/status`, deviceId));

export const startTcpdump = (params: { interface: string; filter?: string }, deviceId?: number): Promise<any> =>
  post(`${API_BASE}/proxy/capture/tcpdump/start`, { ...params, ...(deviceId ? { device_id: deviceId } : {}) });
export const stopTcpdump = (iface: string, deviceId?: number): Promise<any> =>
  post(`${API_BASE}/proxy/capture/tcpdump/stop`, { interface: iface, ...(deviceId ? { device_id: deviceId } : {}) });
export const getTcpdumpStatus = (iface: string, deviceId?: number): Promise<any> =>
  get(buildProxyUrl(`/proxy/capture/tcpdump/${encodeURIComponent(iface)}/status`, deviceId));
export const tcpdumpDownloadUrl = (iface: string, deviceId?: number): string =>
  buildProxyUrl(`/proxy/capture/tcpdump/${encodeURIComponent(iface)}/download`, deviceId);
```
- [ ] **Note:** verify `buildProxyUrl`/`get`/`post`/`API_BASE` import names match each file's existing imports.
- [ ] **Verify:** `npx tsc --noEmit` → clean.

---

## Task 9 — dashboard UI (ConfigTab + types + polling)

**Files:** Modify `src/pages/rogue-ap/components/ConfigTab.tsx`, `components/types.ts`, `src/pages/rogue-ap/index.tsx`

- [ ] In `components/types.ts` add:
```ts
export interface NatStatus { active: boolean; egress_interface: string | null; }
export interface TcpdumpStatus { active: boolean; file: string | null; size_bytes: number; }
export interface NetInterface { name: string; kind: string; up: boolean; }
```
- [ ] In `index.tsx`, add state + `loadNatStatus` / `loadCaptureStatus` / `loadInterfaces` callbacks modelled on `loadDhcpInterfaceInfo` (use `selectedInterface` + `selectedDeviceId`, `debugWarn` on failure), poll them alongside DHCP, and pass status + handlers down to `ConfigTab` as props.
- [ ] In `ConfigTab.tsx`, add two Ant Design `<Card>`s below the DHCP card:
  - **NAT Tunnel:** `<Select>` of interfaces (from `listInterfaces`, exclude `selectedInterface`, label `name (kind)`), Start (disabled until egress chosen) calling `startNat`, Stop calling `stopNat`, status `<Tag color={active?'green':'default'}>`.
  - **Packet Capture:** `<Input>` BPF filter, Start calling `startTcpdump`, Stop calling `stopTcpdump`, status Tag (running + `formatBytes(size_bytes)`), `<Button>` Download → `window.open(tcpdumpDownloadUrl(iface, deviceId))` enabled when a file exists.
  - Reuse `formatBytes` from `src/utils/formatters.ts`.
- [ ] **Verify:** `npx tsc --noEmit` → clean (watch `noUnusedLocals`).

---

## Task 10 — docs + final verification

**Files:** Modify `agent/DEPENDENCIES.md`

- [ ] Add `iptables` and `tcpdump` to the agent dependency list with a one-line purpose each.
- [ ] **Final verify (all must pass):**
  - `cd agent && cargo check` → clean (3 pre-existing warnings only)
  - `cd wifi-analyzer-dashboard && npx tsc --noEmit -p server/tsconfig.json`
  - `npx tsc --noEmit`
  - `npm test` (existing proxy smoke tests still 10/10)

---

## Implementation outcome (2026-06-23)

**Key deviation from plan:** During implementation, discovered that the NAT backend
**already existed** — the D13 feature (`agent/src/web/network.rs` + `/network/forward/*`
proxy routes + `startForwarding`/`stopForwarding`/`getForwardingStatus` frontend
services + `ForwardingStatus` type). It was fully plumbed end-to-end but **never
exposed in the UI**. So the planned new `web/nat.rs` was **dropped** to avoid
duplicating working code; the feature reuses D13 instead. Changes vs. the plan:
- Tasks 3 (nat.rs) and the `/api/nat/*` routes (T6) and `/proxy/nat/*` routes (T7)
  were **not** created. Instead, `network.rs` gained a sync `teardown_for_interface`
  helper (refactored out of `stop_forwarding`), called from `stop_mana_attack` (T5).
- T8 only added `listInterfaces` (apiService) + tcpdump services; NAT services
  already existed.
- T9 UI: NAT card calls the existing `startForwarding`/`stopForwarding`/
  `getForwardingStatus`; `wan_interface` is the egress field. Built as a
  self-contained `components/NatCaptureSection.tsx` (owns its own polling) rather
  than threading ~12 props through `index → ConfigTab`; only `selectedInterface`
  + `selectedDeviceId` were added to `ConfigTabProps`.

`interfaces.rs` and `tcpdump.rs` (+ `ATTACK_TCPDUMP`, `remove_by_interface_and_type`)
were genuinely new and built as planned.

**Final verification (all pass):** `cargo check` clean (3 pre-existing warnings only),
`tsc -p server/tsconfig.json`, `tsc --noEmit`, `npm test` (10/10).

## Self-Review notes
- **Spec coverage:** interfaces endpoint (T2/T8/T9), NAT start/stop/status + teardown (T3/T5/T7/T8/T9), tcpdump start/stop/status/download (T4/T7/T8/T9), lifecycle auto-teardown (T5), active-attacks visibility (T1 type flows through existing `/attacks/active`), multidevice device_id (T7/T8), deps (T10). All covered.
- **Type consistency:** `ATTACK_TCPDUMP`, `remove_by_interface_and_type`, `teardown_for_interface`, `capture_file_for`, `tcpdumpDownloadUrl` used consistently across tasks.
