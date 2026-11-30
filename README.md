# WiFleet

*A fleet of WiFi sensors, one dashboard.*

A self-hosted platform for **802.11 monitoring, wireless threat detection, and authorized penetration testing**. It pairs a Rust capture/attack agent that runs on a device with a monitor-mode WiFi adapter with a web dashboard that can manage **multiple agents across different devices** from one place.

> ⚠️ **Authorized use only.** This software captures wireless traffic and can launch active attacks (deauthentication, evil-twin/MANA, WPS brute force, etc.). Use it **only** on networks you own or are explicitly authorized in writing to test. Unauthorized interception of or interference with wireless networks is illegal in most jurisdictions. This project is provided for security research and education. See [Legal & Ethics](#legal--ethics).

---

## Architecture

```
                         HTTP / WebSocket
 [WiFi adapter] ── agent (Rust, :8080) ◄──────────────► dashboard frontend (React, :3000)
  monitor mode    capture · parse · attack                        │ proxies WiFi calls
                                                                   ▼
                                               dashboard backend (Express, :3001)
                                               auth · settings · multi-device proxy
                                                                   │
                                                             SQLite (auth, profiles)
```

- **`agent/`** — Rust + [Axum](https://github.com/tokio-rs/axum) backend. Captures 802.11 frames via `pnet` on a monitor-mode interface, parses them, keeps state in memory, and exposes a REST/WebSocket API on `:8080`. Active attacks are run by shelling out to standard tools (`mdk4`, `hostapd`, `reaver`, `hcxdumptool`, …). See the architecture notes in [`agent/CLAUDE.md`](agent/CLAUDE.md) and the tool list in [`agent/DEPENDENCIES.md`](agent/DEPENDENCIES.md).
- **`wifi-analyzer-dashboard/`** — React 19 + [Refine](https://refine.dev/) + Ant Design frontend with a thin Express backend. The frontend talks **directly** to one or more agents; the Express backend handles authentication and settings and **proxies** WiFi commands to the correct agent based on a `device_id`. See [`wifi-analyzer-dashboard/README.md`](wifi-analyzer-dashboard/README.md).

The dashboard is **multi-device**: register several agents (e.g. a Raspberry Pi in one location, a laptop in another) and switch between them from the UI. The proxy layer resolves the target agent per request.

## Features

**Monitoring & analysis**
- Live access-point, client, and probe-request discovery
- Spectrum / channel-utilization analysis
- EAPOL handshake capture (saved as `.pcap`)
- OUI vendor lookup

**Offensive (authorized testing)**
- Deauthentication and beacon/probe floods
- WPS attacks (`reaver` / `bully`)
- Handshake cracking handoff (`hashcat` / `aircrack-ng`)
- Rogue AP / evil-twin with Karma + EAP credential capture — **shipped as a separate project** (see below)

> ### 📡 Rogue AP / Karma feature lives in a separate repository
> The evil-twin / Karma rogue-AP feature (SSID Karma, loud mode, EAP credential
> capture, handshake capture, the client-control socket, and its dashboard tabs)
> depends on a **patched `hostapd`** build with custom `karma_*` directives and
> control commands. That patched `hostapd` and the rogue-AP integration are
> maintained and released on their own, **not** in this repository:
>
> **➡️ Rogue-AP / Karma hostapd fork: `TBD — link to be added`**
>
> This core repo covers monitoring, analysis, the detection/defensive side, and
> the non-Karma attacks, all of which work with stock distro packages. Install
> the separate project only if you need the Karma rogue-AP capability.

**Defensive**
- Rogue-AP and evil-twin detection with a configurable whitelist
- Attack detection (deauth/disassoc/auth/probe floods, signal anomalies, suspicious channels)
- Threat dashboard and a lightweight SIEM view

## Repository layout

```
.
├── agent/                     # Rust capture/attack agent (:8080)
│   ├── src/                   #   beacon/ (parsing), web/ (API handlers), rogue.rs, sniffer.rs, db.rs
│   ├── docs/                  #   protocol & tooling reference
│   └── DEPENDENCIES.md        #   required system tools
├── wifi-analyzer-dashboard/   # React + Express dashboard (:3000 / :3001)
│   ├── src/                   #   pages, components, services
│   ├── server/                #   Express backend + multi-device proxy
│   └── docs/                  #   API reference
├── docs/                      # cross-cutting docs, roadmaps, design notes
├── LICENSE                    # GPL-3.0
└── README.md
```

## Prerequisites

- **Linux** (the agent uses raw sockets and monitor mode; it will not run on macOS/Windows).
- A **monitor-mode-capable WiFi adapter**.
- **Rust** (stable, 2024 edition) and **Node.js 18+**.
- System tools the agent shells out to — see [`agent/DEPENDENCIES.md`](agent/DEPENDENCIES.md). Core: `iw`, `ip`, `iptables`. Attacks: `mdk4`, `hostapd`, `reaver`/`bully`, `hcxdumptool`, `hcxpcapngtool`, `hashcat`/`aircrack-ng`. The Karma rogue-AP feature additionally needs the patched `hostapd` from its [separate repository](#-rogue-ap--karma-feature-lives-in-a-separate-repository).

## Quick start

### 1. Agent (on the device with the WiFi adapter)

```bash
cd agent
cargo build --release

# Put the adapter into monitor mode (example for wlan0):
sudo ip link set wlan0 down
sudo iw wlan0 set monitor none
sudo ip link set wlan0 up

sudo ./target/release/agent     # raw sockets require root
```

By default the agent binds to **`127.0.0.1:8080`** (local only, no auth). To
drive it from a dashboard on another host, expose it to the network — which
**requires an API key**:

```bash
# Exposes the API; prints a generated API key once on first start.
sudo AGENT_BIND=0.0.0.0:8080 ./target/release/agent
# Or pin your own key:  sudo AGENT_BIND=0.0.0.0:8080 AGENT_API_KEY=<key> ./target/release/agent
```

Copy the key into the dashboard when registering the device. See
[`docs/SECURITY.md`](docs/SECURITY.md) for the full security model.

### 2. Dashboard

```bash
cd wifi-analyzer-dashboard
npm install --legacy-peer-deps   # --legacy-peer-deps is required
npm run dev:all                  # frontend on :3000, backend on :3001
```

Open `http://localhost:3000`, create an account, then register your agent's URL (e.g. `http://<device-ip>:8080`) under Settings.

## Development

| | Agent (Rust) | Dashboard (TS/React) |
|---|---|---|
| Build | `cargo build` | `npm run build` |
| Run | `sudo cargo run` | `npm run dev:all` |
| Check | `cargo check` | `npx tsc --noEmit` (strict TS) |
| Test | — (no tests yet) | `npm test` (backend) |
| Lint/format | `cargo clippy` · `cargo fmt` | — |

Both sub-projects have their own `CLAUDE.md` with deeper architecture notes.

## Legal & Ethics

This is a dual-use security tool. By using it you accept full responsibility for complying with all applicable laws. **Only** operate it against infrastructure you own or have explicit, written authorization to test. The authors accept no liability for misuse or for any damage caused by this software.

## License

Licensed under the **GNU General Public License v3.0**. See [LICENSE](LICENSE). Any derivative work that is distributed must also be released under the GPL-3.0.
