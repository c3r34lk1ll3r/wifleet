# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

This is a **WiFi penetration testing platform** consisting of two independent sub-projects that communicate over HTTP/WebSocket:

1. **`agent/`** — Rust backend that runs on a device with a monitor-mode WiFi adapter. Captures packets, exposes a REST/WebSocket API on `:8080`.
2. **`wifi-analyzer-dashboard/`** — React + Express web dashboard. Express backend on `:3001` handles auth/settings; React frontend proxies WiFi commands to the agent's API.

Both sub-projects have their own `CLAUDE.md` with detailed architecture notes — read those when working in either directory.

## Commands

### Agent (Rust)

```bash
cd agent
cargo build                  # debug build
cargo build --release        # release build
sudo cargo run               # run (requires root for raw sockets)
cargo check                  # type-check without building
cargo clippy                 # lints
cargo fmt                    # format
```

Cross-compile for aarch64 is configured in `agent/.cargo/config.toml`.

No automated tests exist.

### Dashboard (TypeScript/React)

```bash
cd wifi-analyzer-dashboard
npm install --legacy-peer-deps   # install (legacy-peer-deps is required)
npm run dev                      # frontend dev server on :3000
npm run server                   # Express backend on :3001
npm run dev:all                  # both concurrently
npm run server:watch             # backend with auto-reload
npm run build                    # production frontend build
npm test                         # backend (node:test) + frontend (Vitest) tests
npm run test:e2e                 # Playwright smoke test (sign up → every route)
./start.sh                       # build + serve production
```

`npm test` runs the backend tests (`server/*.test.ts`) and the frontend unit / component tests (Vitest, `src/**/*.test.{ts,tsx}`); `npm run test:e2e` runs the Playwright smoke test.

## Architecture — How the Pieces Connect

```
[WiFi Adapter] --> agent (Rust, :8080) <--HTTP/WS--> dashboard frontend (React, :3000/:3001)
                                                          |
                                                    dashboard backend (Express, :3001)
                                                          |
                                                     SQLite DB (auth, settings, profiles)
```

- The **agent** captures 802.11 frames via `pnet` on a monitor-mode interface, parses them in the `beacon/` module, stores everything in global `Lazy<Mutex<HashMap>>` state (in-memory only), and serves it through Axum handlers in the `web/` module. Attacks shell out to external tools (`mdk4`, `hostapd-mana`, `reaver`, etc.).

- The **dashboard frontend** fetches WiFi data through the Express backend's proxy (`/api/proxy/*`), never straight from the agent — only the WebSocket connects directly. Each agent is a per-user *device* (name, API URL ending in `/api`, optional API key) in the Express backend's SQLite DB. There is no demo-data fallback: with no device, the dashboard shows a setup card.

- The **dashboard backend** handles authentication (bcrypt + UUID session tokens) and user settings/profile storage, and hosts the **multi-device proxy** (`server/proxy.ts`, mounted at `/api/proxy`): it resolves a `device_id` from the query or body and forwards WiFi commands to the correct agent, fanning read requests out across all enabled devices.

- **WebSocket notifications** flow from agent (`/api/ws/notifications`) directly to the React frontend (`src/contexts/WebSocketContext.tsx`), which invalidates the matching shared queries (APs, clients, handshakes, alerts; coalesced) so open pages refetch; other consumers subscribe with `useWsEvent(type, handler)`.

## Key Constraints

- Agent requires Linux with a monitor-mode-capable WiFi adapter and root privileges.
- Agent depends on external system tools (`iw`, `mdk4`, `hostapd-mana`, `reaver`, `hcxdumptool`, `hashcat`, `aircrack-ng`) — see `agent/DEPENDENCIES.md`.
- Dashboard frontend uses **Refine** framework with **Ant Design** components. TypeScript strict mode is on with `noUnusedLocals` and `noUnusedParameters` — unused variables cause build errors.
- `npm install` requires `--legacy-peer-deps` due to dependency conflicts.
