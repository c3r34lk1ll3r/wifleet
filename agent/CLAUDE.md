# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
# Build
cargo build
cargo build --release

# Run (requires root for raw socket access)
sudo cargo run

# Check compilation without building
cargo check

# Run clippy lints
cargo clippy

# Format code
cargo fmt
```

There are no automated tests in this project.

## Configuration & security

Runtime configuration is environment-driven (see `src/config.rs`):

- `AGENT_BIND` — listen address. Default `127.0.0.1:8080` (local only).
- `AGENT_API_KEY` — API key to require. If unset on a network bind, one is generated.
- `AGENT_API_KEY_FILE` — key file path. Default `data/api_key` (git-ignored, `0600`).

**Authentication is bind-aware** (`src/auth.rs`): loopback binds need no key;
non-loopback binds require `Authorization: Bearer <key>` (HTTP) or a short-lived
single-use `?ticket=` from `GET /api/auth/ws-ticket` (WebSocket). Comparison is
constant-time. The key is never compiled in. Full details in
[`../docs/SECURITY.md`](../docs/SECURITY.md).

## Architecture

This is a **WiFi security monitoring and attack agent** written in Rust. It exposes a REST/WebSocket API on `http://localhost:8080` and is designed to run on Linux with a monitor-mode-capable WiFi adapter.

### Module structure (`src/`)

- **`main.rs`** — Axum router setup, all API route definitions, and a zombie-reaper background thread. The full API surface is defined here.
- **`beacon/`** — Core data layer, split into:
  - `model.rs` — data structs (`Station`, `Packet`, `ProbeRequestData`, `HandshakeCapture`, …).
  - `store.rs` — global in-memory stores (`Lazy<Mutex<HashMap<...>>>`).
  - `parser.rs` — all 802.11 frame parsing (`parsing_beacon`, `parsing_probe_request/response`, `parsing_data`, `parsing_qos_data`, `parsing_authentication`, `parsing_assoc_request/response`). Largest file in the crate.
  - `mod.rs` — re-exports the above.
- **`sniffer.rs`** — Raw packet capture loop using `pnet`. Opens a monitor-mode interface, parses the radiotap header, then dispatches 802.11 frames to the appropriate `beacon::parsing_*` function. Controlled by an `Arc<AtomicBool>` stop flag.
- **`web/`** — Axum handler functions, one module per concern: `attacks.rs`, `scan.rs`, `channel.rs`, `clients.rs`, `capture.rs`, `discovery.rs`, `rogue.rs`, `dhcp.rs`, `network.rs`, `tcpdump.rs`, `interfaces.rs`, `info.rs`, `certs.rs`, `delete.rs`, `hostapd_ctrl.rs`, `attack_registry.rs`, `websocket.rs`, `common.rs`, plus a `mana/` sub-module (status/config/logs/events/eap) for the evil-twin/MANA feature. Handlers read the global stores, spawn attack processes via `Command`, and manage scan/hopping state.
- **`rogue.rs`** — Rogue-AP / evil-twin and attack detection: whitelist, alert store, and per-attack trackers (deauth, beacon/probe/auth/disassoc floods, WPS, rapid-BSSID), plus the configurable `DetectionConfig`.
- **`db.rs`** — SQLite persistence (agent-side config/state) via `rusqlite`.
- **`oui.rs`** — bundled OUI (MAC vendor) lookup database.
- **`web/stats.rs`** — `GET /api/stats`: counts of APs / clients / probes / handshakes / alerts without the lists (the dashboard polls it). `?keys=true` adds the identifiers the dashboard proxy de-duplicates on across devices. Counting is a pure function with unit tests (`cargo test --lib stats`).
- **`notifications.rs`** — Tokio broadcast channel for WebSocket push notifications. Event types include `NewAccessPoint`, `NewHandshake`, `RogueApClientConnected`. The WebSocket endpoint is `/api/ws/notifications`.

### Key design patterns

- **Global mutable state**: All captured data lives in `once_cell::sync::Lazy<Mutex<HashMap<...>>>` globals in `beacon.rs`. Handlers in `web.rs` lock these to read data.
- **Attack process management**: Attack features (deauth, beacon flood, MANA, etc.) are implemented by spawning child processes (`mdk4`, `hostapd`, `hostapd-mana`, `reaver`, `hcxdumptool`, `hashcat`, `aircrack-ng`) via `std::process::Command`. PIDs are tracked in a `Lazy<Mutex<HashMap<String, Child>>>` in `web.rs`.
- **Handshake capture**: EAPOL frames are detected during data/QoS data parsing and saved as `.pcap` files under `captures/`. Metadata is stored in a global `HANDSHAKES` map.
- **Sniffer lifecycle**: `POST /api/scan/start` spawns `sniffer::run_sniffer` in a new OS thread. `POST /api/scan/stop` sets the stop flag.
- **Channel hopping**: Implemented in `web.rs` by spawning a thread that calls `iw dev <iface> set channel` in a loop.

### External tool dependencies

The agent shells out to system tools — see `DEPENDENCIES.md` for the full list. Core required: `iw`, `iwconfig`, `ip`. Attack tools: `mdk4`, `hostapd`, `hostapd-mana`, `reaver`/`bully`, `hcxdumptool`, `hcxpcapngtool`, `hashcat`/`aircrack-ng`.

Monitor mode must be enabled on the interface before scanning/attacking:
```bash
sudo ip link set wlan0 down
sudo iw wlan0 set monitor none
sudo ip link set wlan0 up
```

### Data storage

- Captured WiFi data (APs, clients, probes) lives **in memory** in the `beacon::store` globals and is lost on restart.
- Agent-side configuration/state is persisted to a local **SQLite** database (`data/agent.db`) via `db.rs`.
- PCAP files for captured handshakes are written to the `captures/` directory.
- `data/` and `captures/` hold runtime data and are git-ignored — never commit them (they may contain real traffic and credentials).
