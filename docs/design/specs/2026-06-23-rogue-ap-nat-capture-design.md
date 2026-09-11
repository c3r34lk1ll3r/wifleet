# Rogue-AP NAT Tunnel + Live tcpdump Capture — Design

**Date:** 2026-06-23
**Status:** Approved (design); pending implementation plan.
**Scope:** Add two new capabilities to the rogue-AP feature — a NAT tunnel between
the rogue-AP interface and a user-selected upstream interface, and a live tcpdump
packet capture of the AP interface. Spans all three layers (Rust agent, Express
proxy, React dashboard), styled to match the existing DHCP section.

---

## 1. Goal & Context

The rogue-AP page already lets a user start a MANA/karma AP and a DHCP server on
the AP interface. Today, clients that associate get an IP but no upstream
connectivity. This feature completes the tunnel:

- **NAT tunnel** — forward traffic from the rogue-AP interface to a user-selected
  egress interface (e.g. `eth0`, `wlan1`, `usb0`) so associated clients get full
  internet access through the operator's machine — a complete MITM tunnel.
- **Packet capture** — start/stop a `tcpdump` capture on the AP wireless interface
  (optional BPF filter) and download the resulting `.pcap`.

Both are surfaced in the rogue-AP **ConfigTab** as new cards below the DHCP card,
mirroring the DHCP control style.

### Approved decisions
- **Egress interface selection:** dropdown populated from a new agent endpoint that
  lists all network interfaces (not free-text).
- **Capture controls:** start/stop + optional BPF filter + download the pcap.
- **Lifecycle:** NAT rules and capture are torn down automatically when the rogue AP
  / DHCP stops, and both also appear in the existing active-attacks list (stoppable
  individually).

---

## 2. Architecture

```
[client] --wifi--> [rogue-AP iface] --NAT/forward--> [egress iface] --> internet
                          |
                     tcpdump -w *.pcap
```

Three layers, following existing patterns:

- **Agent (Rust/Axum :8080):** new handler modules mirroring `web/dhcp.rs`.
- **Proxy (Express :3001):** `/api/proxy/*` routes that resolve `device_id` and
  forward to the correct agent (multidevice).
- **Dashboard (React):** service functions + two new cards in `ConfigTab.tsx`.

---

## 3. Agent (Rust)

### 3.1 `web/interfaces.rs` — interface listing

- `GET /api/interfaces` → `{ interfaces: [{ name, kind, up }] }`
  - `name`: interface name (e.g. `eth0`).
  - `kind`: `"wireless"` if `/sys/class/net/<name>/wireless` exists, `"wired"` if
    `/sys/class/net/<name>/device` exists without wireless, else `"other"`
    (loopback, virtual). `lo` is reported with `kind: "other"`.
  - `up`: operstate from `/sys/class/net/<name>/operstate` == `"up"`.
- Source: enumerate `/sys/class/net/`. No external command needed.
- Read-only, no validation concerns.

### 3.2 `web/nat.rs` — NAT tunnel

NAT is iptables rules + a sysctl toggle, **not** a child process, so it needs its
own teardown-state tracking (cannot live in `attack_registry`).

State:
```rust
struct NatState {
    egress_interface: String,
    prior_ip_forward: String, // value of net.ipv4.ip_forward before we changed it
}
static NAT_STATE: Lazy<Mutex<HashMap<String /*ap_interface*/, NatState>>>;
```

- `POST /api/nat/start` `{ ap_interface, egress_interface }`
  1. Validate both names via `super::common::is_valid_interface_name`.
  2. Reject if `ap_interface == egress_interface`.
  3. Read current `net.ipv4.ip_forward`; set it to `1` (`sysctl -w` or write
     `/proc/sys/net/ipv4/ip_forward`).
  4. Apply rules (each via `Command::new("iptables")`, args as separate argv):
     - `-t nat -A POSTROUTING -o <egress> -j MASQUERADE`
     - `-A FORWARD -i <egress> -o <ap> -m state --state RELATED,ESTABLISHED -j ACCEPT`
     - `-A FORWARD -i <ap> -o <egress> -j ACCEPT`
  5. Record `NatState` keyed by `ap_interface`. If a NAT is already active for that
     ap_interface, tear it down first (idempotent restart).
  6. Response: `{ success, message, egress_interface }`.
- `POST /api/nat/stop` `{ ap_interface }` → delete exactly the three rules with `-D`
  (same args), restore `prior_ip_forward`, drop the `NAT_STATE` entry. Returns
  `StopAttackResponse`. Idempotent (no-op if not active).
- `GET /api/nat/{ap_interface}/status` → `{ active, egress_interface }`.
- `pub fn teardown_for_interface(ap_interface: &str)` — internal helper used by the
  rogue-AP stop path; same as stop but infallible/best-effort with logging.

### 3.3 `web/tcpdump.rs` — packet capture

Capture is a long-running child process → fits the `attack_registry` pattern.

- New const in `web/attack_registry.rs`: `pub const ATTACK_TCPDUMP: &str = "tcpdump_capture";`
- `POST /api/capture/tcpdump/start` `{ interface, filter? }`
  1. Validate `interface`.
  2. `fs::create_dir_all("/tmp/agent_capture")`.
  3. File: `/tmp/agent_capture/tcpdump_<interface>_<unix_ts>.pcap`.
  4. Build argv: `["-i", iface, "-w", file, "-U"]`; if `filter` is present and
     non-empty, split it on whitespace and append each token as a separate argv
     element (tcpdump's trailing args form the BPF filter expression, e.g.
     `tcp port 80` → three argv tokens). Passed as argv to `Command`, never through
     a shell — so no shell-injection surface regardless of filter content.
  5. `run_command("tcpdump", &args)`; register child as `ATTACK_TCPDUMP` with
     target `iface=<iface> file=<file>` and `Some(interface)`.
  6. Response `{ success, message, pid, file }`.
- `POST /api/capture/tcpdump/stop` `{ interface }` → find + remove the `ATTACK_TCPDUMP`
  record(s) for that interface from `attack_registry` and kill the child. Returns
  `StopAttackResponse`.
- `GET /api/capture/tcpdump/{interface}/status` → `{ active, file, size_bytes }`
  (size from `fs::metadata` of the active/most-recent file for that interface).
- `GET /api/capture/tcpdump/{interface}/download` → stream the current pcap with
  `Content-Type: application/vnd.tcpdump.pcap` and a `Content-Disposition` filename,
  mirroring the handshake download handler.

### 3.4 Lifecycle integration

In `web/mana/mod.rs::stop_mana_attack`, the existing call
`super::attack_registry::remove_by_interface(iface)` already kills any registered
child for the interface — including a running `ATTACK_TCPDUMP`. Add, right after it:

```rust
crate::web::nat::teardown_for_interface(iface);
```

so stopping the rogue AP also drops NAT rules. NAT/capture remain independently
stoppable and visible in `/attacks/active`.

### 3.5 Routes (`main.rs`)

```
GET  /api/interfaces
POST /api/nat/start
POST /api/nat/stop
GET  /api/nat/{interface}/status
POST /api/capture/tcpdump/start
POST /api/capture/tcpdump/stop
GET  /api/capture/tcpdump/{interface}/status
GET  /api/capture/tcpdump/{interface}/download
```

Register the new modules in `web/mod.rs`.

---

## 4. Proxy (Express)

Add `/proxy/*` mirrors in `server/proxy.ts`, all resolving `device_id`:

- `GET  /proxy/interfaces` — `device_id` via query → forward `/interfaces`.
- `POST /proxy/nat/start`, `POST /proxy/nat/stop` — `stripDeviceId(body)` → forward.
- `GET  /proxy/nat/:iface/status` — `device_id` via query.
- `POST /proxy/capture/tcpdump/start`, `POST /proxy/capture/tcpdump/stop`.
- `GET  /proxy/capture/tcpdump/:iface/status`.
- `GET  /proxy/capture/tcpdump/:iface/download` — stream via `pipeFetchToResponse`.

Device resolution uses the existing `resolveDevice` / `extractDeviceId`; unreachable
agents return 502 via `respondOffline`. The new `ATTACK_TCPDUMP` type flows through
the existing `/attacks/active` aggregation unchanged.

---

## 5. Frontend

### 5.1 Services (`src/services/`)

In `apiService.ts` (read-style) and `attackApi.ts` (action-style), matching the
existing DHCP/handshake helpers; every function takes optional `deviceId`:

- `listInterfaces(deviceId?)` → `buildProxyUrl('/proxy/interfaces', deviceId)`.
- `startNat({ ap_interface, egress_interface }, deviceId?)`, `stopNat({ ap_interface }, deviceId?)`,
  `getNatStatus(iface, deviceId?)`.
- `startTcpdump({ interface, filter? }, deviceId?)`, `stopTcpdump({ interface }, deviceId?)`,
  `getTcpdumpStatus(iface, deviceId?)`, `downloadTcpdump(iface, deviceId?)` (returns
  the proxy URL for an anchor download, like the handshake download).

### 5.2 UI (`src/pages/rogue-ap/components/ConfigTab.tsx`)

Two new Ant Design cards below the DHCP card, same visual language (Card + Form +
status Tag + Start/Stop buttons):

- **NAT Tunnel**
  - Egress interface `<Select>` populated from `listInterfaces`, excluding the
    current AP interface; show `name (kind, up/down)`.
  - Start (disabled until egress chosen) / Stop buttons.
  - Status `<Tag>`: active + egress name, or inactive.
- **Packet Capture**
  - Optional BPF filter `<Input>` (placeholder e.g. `tcp port 80`).
  - Start / Stop buttons.
  - Status: running + live file size; Download button (enabled when a capture file
    exists).

Status polling mirrors `loadDhcpInterfaceInfo` in `index.tsx`: add `loadNatStatus`
and `loadCaptureStatus` callbacks keyed on `selectedInterface` + `selectedDeviceId`,
routed through `debugWarn` on failure (consistent with the [B3] pattern). New types
go in `components/types.ts`.

---

## 6. Cross-cutting concerns

- **Security / validation:** `is_valid_interface_name` on every interface argument
  (agent side). BPF filter and all command arguments passed as separate argv to
  `Command` — never through a shell. NAT teardown deletes exactly the rules that
  were added and restores the prior `ip_forward` value.
- **Multidevice:** every proxy route resolves `device_id` and forwards to the
  correct agent; `device_id` is stripped from bodies before forwarding.
- **Idempotency:** NAT start tears down any existing NAT for the interface first;
  NAT stop and capture stop are no-ops when nothing is active.
- **Dependencies:** the agent host now requires `iptables` and `tcpdump`. Add both
  to `agent/DEPENDENCIES.md`. Each start handler checks the binary exists (via
  `which`) and returns a friendly error if missing, mirroring the dnsmasq check.

---

## 7. Out of scope (YAGNI)

- Capture rotation / size caps and capturing arbitrary (non-AP) interfaces — not in
  this iteration (capture targets the AP wireless interface).
- DNS interception / transparent proxying / SSL-strip — separate future feature.
- IPv6 NAT.
- Persisting NAT/capture state across agent restarts (in-memory only, consistent
  with the rest of the agent).

---

## 8. Files touched

**Agent:** `web/interfaces.rs` (new), `web/nat.rs` (new), `web/tcpdump.rs` (new),
`web/attack_registry.rs` (add const), `web/mana/mod.rs` (teardown hook),
`web/mod.rs` (module decls + re-exports), `main.rs` (routes), `DEPENDENCIES.md`.

**Proxy:** `server/proxy.ts` (new routes).

**Frontend:** `src/services/apiService.ts`, `src/services/attackApi.ts`,
`src/pages/rogue-ap/components/ConfigTab.tsx`, `src/pages/rogue-ap/components/types.ts`,
`src/pages/rogue-ap/index.tsx` (status polling wiring).
