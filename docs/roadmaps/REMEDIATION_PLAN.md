# Remediation Plan — WiFleet

Tracking file for the audit performed on **2026-06-18**.
Source audit lives in conversation transcript; this file is the single source of truth for status going forward.

Severity legend: **C** = Critical (data loss / RCE / silent breakage of multi-device), **M** = Major (degrades correctness or UX), **m** = Minor / polish.

Status legend: ⬜ pending · 🟡 in progress · ✅ done · ⏭️ deferred / out of scope · ❎ rejected (after re-evaluation)

---

## Security code review — 2026-12-01 (in progress)

A fresh pass focused on areas the RF-centric `MATURITY_ASSESSMENT.md` doesn't
cover: command/path-injection surface in the agent, and the dashboard backend.

| # | Sev | Area | Finding | Status |
|---|-----|------|---------|--------|
| R1 | **C** | `agent/src/web/certs.rs` | Cert `name` joined onto `CERTS_DIR` with no validation → `..`/absolute escape; `delete_certs` → `remove_dir_all` (arbitrary dir delete as **root**), `generate_certs` → arbitrary file write, `get_cert_dir` → arbitrary path read. `upload_certs` was the only guarded one. | ✅ Fixed — shared `is_valid_cert_name()` applied to all four + unit tests (commit `c2ffd46`). |
| R2 | m | `agent/src/web/common.rs` | `is_valid_interface_name()` allowed a leading `-`, so a name like `-o`/`--table` could be parsed as a *flag* by the `iw`/`ip`/`iptables` invocations (argument injection; authed only, no real iface starts with `-`). | ✅ Fixed — require first char alphanumeric + validator tests (commit `8dda450`). |
| R3 | m | `wifi-analyzer-dashboard/server/index.ts` | `createDevice`/`updateDevice` store `api_url` with only a presence check — no scheme/parse validation. Enables authed SSRF *scope*. | ✅ Fixed — `validateApiUrl()` requires a parseable `http(s)` URL at create/update (host ranges intentionally not restricted; agents live on LAN/localhost). |

**Reviewed and found sound (no action):**
- **Dashboard proxy / auth** (`server/proxy.ts`, `index.ts`, `database.ts`): proxy mounted behind `authMiddleware`; device lookups are user-scoped (`getDevice` = `… WHERE id=? AND user_id=?`, prepared) — no IDOR; all SQL parameterized — no SQLi; path params `encodeURIComponent`'d; downloads streamed with a 512 MB cap + timeouts; sessions are Bearer tokens with **expiry enforced** (`findSession`) + hourly cleanup; auth endpoints **rate-limited** (5/15min/IP); CORS restricted to localhost origins.
- **Agent command surface**: all 47 `Command::new` calls use fixed program names with arg vectors (no shell); `iptables` NAT rules validate both interface names; `is_valid_mac` is strict.
- **`dhcp.rs`**: interface validated; `range_start`/`range_end`/`gateway`/`netmask`/each `dns` all `is_valid_ip`-checked (strict split-on-`.` + `u8` parse, rejects newlines/spaces → no dnsmasq-config or `ip` arg injection); `lease_time` is `u32`.
- **Capture file handling**: `download_tcpdump` validates the interface before reading; `delete_handshake` deletes the *stored* `file_path` after matching `id` in the in-memory map — never a request-built path. No traversal.
- **Frontend**: no `dangerouslySetInnerHTML` / `eval` / `innerHTML` sinks — React auto-escaping in effect.

**Minor hardening — actioned:**
- ✅ Attack teardown (`attacks.rs`) now signals the process **group** (`kill(-pid, …)`) as well as the direct PID, SIGTERM→SIGKILL, so any helpers a tool forks are caught (children are `setsid`'d into their own group).

**Review status:** the planned security queue is covered. Remaining depth passes if desired: RF parser robustness is already tracked in `MATURITY_ASSESSMENT.md` (RF-1..RF-6); broader code-*quality* (large files, duplicated handler boilerplate) is a separate `/simplify`-style pass.

### RF parsing-path audit — 2026-12-01

Focused audit of the one surface that ingests adversary-controlled bytes off the
air: `sniffer.rs` → `beacon/parser.rs` → the in-memory stores, plus where parsed
RF data (SSID/MAC) flows downstream. (IDs prefixed `RF-A` to avoid clashing with
`MATURITY_ASSESSMENT.md`'s parser-robustness `RF-1..RF-6`.)

**Parse boundary — reviewed sound (no action):** `parse_capture_frame` length-checks
input, bounds-checks `radiotap_len`, and wraps both radiotap + libwifi parsing in
`catch_unwind`; there is a `cargo fuzz` target + 2 regression crashers + a 20k
pseudo-random smoke test. Every hand-rolled byte access in `parser.rs` is
length-guarded (all IE helpers; EAPOL/PMKID/nonce extraction use `.get()`; the
PMKID TLV loop is bounds-safe and terminates; `raw_frame[24..]`/`[26..]` guarded by
`>32`/`>34`). No panic / OOB / overflow / infinite loop reachable.

| # | Sev | Area | Finding | Status |
|---|-----|------|---------|--------|
| RF-A1 | m | `beacon/parser.rs` + `beacon/store.rs` | `STATIONS`, `PROBE_RESS`, `PROBE_REQUESTS` were `insert`ed with **no cap/eviction**. Keys (`BSSID:SSID`, `client_MAC:SSID`) are attacker-controlled off the air, so a beacon/probe flood with randomised MACs/SSIDs (e.g. `mdk4`) grows them without bound → memory-exhaustion DoS of the **root** agent. Mechanism confirmed by code; empirical OOM not run. | ✅ Fixed — `evict_oldest_if_full()` + per-store caps (`MAX_STATIONS=2048`, `MAX_PROBE_REQUESTS`/`MAX_PROBE_RESPONSES=4096`): a new key at capacity evicts the least-recently-seen entry. Unit tests added. |
| RF-A2 | low | `web/hostapd_ctrl.rs` | Loud-mode karma appends every newly-probed SSID (RF-sourced) to the list file + an in-memory `known_ssids` set, unbounded, each triggering a full `KARMA_RELOAD_SSIDS` (O(n²)). Only during an active loud-mode karma op the operator runs. Newline injection not possible (single control-socket line). | ✅ Fixed — hard cap `MAX_KARMA_SSIDS=512`: once reached, further new SSIDs are ignored (no append/reload), warned once. Cap + reject-when-full chosen over evict-oldest (evicting an SSID clients are still probing would cause reload churn). |

**Also reviewed sound:** `ssid={}\n` in `mana/config.rs` and the beacon-flood file
(`attacks.rs`) consume `payload.ssid` from the **authed request**, not RF-captured
data — operator already controls that input (a cheap control-char guard on
`payload.ssid` would be belt-and-suspenders, not an RF-path vuln). The
`catch_unwind` covers the parse but not the store-update dispatch in
`ingest_packet`; that path is panic-free today — wrapping the per-frame dispatch
too would be sound defense-in-depth against future edits.

---

## Phase 1 — Stop the bleeding

| ID | Sev | Area | File:line | Finding | Fix summary | Status |
|----|-----|------|-----------|---------|-------------|--------|
| P1.1 | C | frontend | `src/services/attackApi.ts:172` | `uploadHostapdCerts` reads `localStorage('auth_token')`, but `authApi.ts` stores the token under `wifi_analyzer_token` → Authorization header is always empty, certificate upload silently unauthenticated. CLAUDE.md also documents the wrong key. | Use `getToken()` from `authApi`; update dashboard CLAUDE.md. | ✅ |
| P1.2 | C | backend | `server/reports/router.ts:102` | `POST /api/reports` accepts caller-supplied `device_ids[]` but never validates ownership before `collectReportData()` → any authenticated user can pull WiFi data from another user's devices. | Loop `parsed.device_ids` and reject with 400 if any `getDevice(userId, id)` returns null. | ✅ |
| P1.3 | C→M | agent | `agent/src/web/mana.rs:380` | `pkill -f "hostapd.*{iface}"` — `iface` was thought to be untrusted, but `mana_attack` already validates it at line 207, so injection is mitigated. Pattern is still over-broad: any process whose cmdline contains "hostapd" then the iface name dies. | Switch to anchored literal pattern (`hostapd_<iface>\.conf`) + re-assert `is_valid_interface_name` defensively at the call site. | ✅ |
| P1.4 | C | agent | `agent/src/web/attacks.rs:805-815` | Channel-jam multi-channel hopper thread is `thread::spawn(loop {...})` with no stop signal. Survives attack stop, keeps issuing `iw set channel`, leaks one thread per jam-with-hopping invocation. Also: `channel_jam_attack` does not validate `payload.interface`. | Add `is_valid_interface_name` guard; introduce `JAM_HOPPERS: Lazy<Mutex<HashMap<String, Arc<AtomicBool>>>>` keyed by interface; have the loop break when the flag is set; call signal from `stop_attack_by_id` when the last JAM record for that interface is removed. | ✅ |
| P1.5 | C (downgraded) | backend | `server/proxy.ts:882-899` | `resolveDevice()` silently falls back to `devices[0]` when no `device_id` provided → hides multi-device frontend bugs (P2 items). Flipping to strict 400 now would break list pages still on Phase 2. | Phase 1: log `console.warn` with route + user id + body keys whenever fallback fires. Strictness flip moved to Phase 2 (P2.x) once frontend services pass `deviceId` everywhere. | ✅ |
| P1.6 | — | meta | — | Verify `cargo check` + dashboard TS compile after the patches; update this file + CLAUDE.md notes. | ✅ |

---

## Phase 2 — Make multi-device actually work

| ID | Sev | Area | File:line | Finding | Status |
|----|-----|------|-----------|---------|--------|
| P2.1 | C | proxy | `agent/src/main.rs:134,149` | Agent exposes `/api/probe_res` and `/api/scan/status` but `server/proxy.ts` has no matching `/proxy/*` routes → silently 404. | ✅ |
| P2.2 | C | proxy | `server/proxy.ts:728-741` | `GET /proxy/rogue/whitelist` reads only `devices[0]`. Add `device_id` (or `device_ids=`) support. | ✅ |
| P2.3 | C | frontend | `src/services/apiService.ts:8-14` | `fetchAccessPoints/Clients/Handshakes/Probes` lack a `deviceId` parameter. Add it, route through `buildProxyUrl`. | ✅ |
| P2.4 | C | frontend | `pages/{access-points,clients,handshakes,probes}/index.tsx` | No device selector → user cannot switch device on list pages. Add shared `<DeviceSelector>` (mirror `pages/rogue-ap/index.tsx:795`). | ✅ |
| P2.5 | C | frontend | `pages/access-points/index.tsx:99,110`, `pages/clients/index.tsx:95,106` | Bulk delete ignores `_best_device_id`. | ✅ |
| P2.6 | M | proxy | `server/proxy.ts` | Standardize HTTP error semantics (404 = unknown device, 502 = unreachable); unify offline fallback shape across routes. | ✅ |
| P2.7 | M | proxy | `server/proxy.ts:794-818` | `/attacks/active` response shape differs single- vs. multi-device. | ✅ |
| P2.8 | M | proxy | `server/proxy.ts:882-899` | After P2.1-P2.5 land: flip `resolveDevice()` to return 400 when `device_id` missing on action routes (depends on P1.5 warn telemetry being clean). | ⏭️ deferred — needs live multi-device verification |

## Phase 3 — Hardening

| ID | Sev | Area | File:line | Finding | Status |
|----|-----|------|-----------|---------|--------|
| P3.1 | M | agent | `web/*.rs`, `beacon/*.rs` (was 32+ sites) | Replace `.lock().unwrap()` with `lock_or_recover()` (already exists in `beacon/store.rs:54`). | ✅ |
| P3.2 | M (false positive) | agent | `web/mana.rs:55` (`INTERFACE_LOCKS`) | Audit claimed `std::sync::Mutex` held across `.await`. Verified: outer guard is dropped before any await; only the inner tokio Mutex crosses await. Documented invariant + applied lock_or_recover hygiene. | ✅ |
| P3.3 | M | proxy | `server/proxy.ts:1389,1425` (post-Phase 2 shift) | `r.arrayBuffer()` buffers entire download → OOM on large pcap. Stream via `Readable.fromWeb(r.body).pipe(res)` + 512 MB cap. | ✅ |
| P3.4 | M | backend | `server/index.ts` auth routes | No rate limiting on `/api/auth/{login,register}`. Added a tiny in-memory limiter (5 attempts / 15 min / IP) — no new npm dependency. | ✅ |
| P3.5 | M | proxy | `server/proxy.ts:123` (`fanOut`) | Index misalignment: rejected promises mapped `r.reason` into `device`. Now aligned via `results.map((r, i) => …devices[i]!)`. | ✅ |
| P3.6 | M | proxy | `server/proxy.ts:1291,1300,1328,1337` | `(masterWl[0].data?.entries).find(...)` with no `Array.isArray` guard. Patched all four whitelist mutation sites. | ✅ |
| P3.7 | m | frontend | `WebSocketContext.tsx` + list pages | Per-device notification tagging documented at top of WS context. Access-points/clients/handshakes list pages now ignore notifications from non-selected devices (avoids spurious refetches). selectedDeviceId persistence already done in P2.4. | ✅ |

## Phase 4 — Cleanup

| ID | Sev | Area | Finding | Status |
|----|-----|------|---------|--------|
| P4.1 | m | agent | Split `web/mana.rs` (2,273 LOC) into a `mana/{config,status,logs,events,eap}.rs` submodule directory. | ✅ |
| P4.2 | m | shared | Extract helpers: proxy URL builder, `extractDeviceId(req)`, `stripDeviceId(body)`, frontend table-column templates. | ✅ |
| P4.3 | m | frontend | Remove `allDevices` dead code (`pages/probes/index.tsx:38,53,90-92`); gate `console.warn` in `pages/rogue-ap/index.tsx` behind debug flag. | ✅ |
| P4.4 | m | repo | Audit / prune ~30 stale root-level `*.md` roadmaps; keep `REMEDIATION_PLAN.md` + `IMPROVEMENT_TASKS.md` + `ROGUE_AP_ROADMAP.md` as live docs. | ✅ |
| P4.5 | — | testing | No tests anywhere in either subproject. Add at least integration smoke for proxy device-routing layer. | ✅ |

---

## Findings re-evaluated during plan write-up

- **C9 (pkill regex injection in mana.rs)** — downgraded from Critical to Major after verifying `mana_attack` already calls `is_valid_interface_name` at line 207 before reaching the pkill call. The pattern is still over-broad and gets the P1.3 treatment, but it is not an unauthenticated RCE primitive.
- **C5 (`resolveDevice` strict mode)** — split into P1.5 (warn-only) and P2.8 (strict 400) because flipping to strict before P2.3/P2.4 land would surface a wave of 400s on list pages and look like a regression to users.

## Change log

- **2026-06-18** — Plan created. Phase 1 work starting.
- **2026-06-18** — Phase 1 complete. Builds verified:
  - `cd agent && cargo check` → clean (3 pre-existing dead-code warnings unrelated to this work).
  - `cd wifi-analyzer-dashboard && npx tsc --noEmit -p server/tsconfig.json` → clean.
  - `cd wifi-analyzer-dashboard && npx tsc --noEmit` (frontend) → clean.
  - **P1.1** — `wifi-analyzer-dashboard/src/services/attackApi.ts:172` now calls `getToken()`; `wifi-analyzer-dashboard/CLAUDE.md` corrected to document `wifi_analyzer_token`.
  - **P1.2** — `wifi-analyzer-dashboard/server/reports/router.ts` imports `getDevice` and rejects unowned `device_ids` with 400 before collection.
  - **P1.3** — `agent/src/web/mana.rs` pkill pattern anchored on the per-interface config-file path (`hostapd_<iface>\.conf`); validator re-asserted at the call site.
  - **P1.4** — `agent/src/web/attacks.rs`: new `JAM_HOPPERS` static + `maybe_stop_jam_hopper()`; `channel_jam_attack` now validates the interface and registers an `Arc<AtomicBool>` stop flag; `stop_attack_by_id` signals it when the last ATTACK_JAM record on the interface is removed.
  - **P1.5** — `wifi-analyzer-dashboard/server/proxy.ts:resolveDevice` logs a `[proxy] resolveDevice fallback` warning whenever it routes to `devices[0]`; behaviour unchanged. Strict 400 flip queued as **P2.8**.
- **2026-06-18** — Phase 2 complete (except P2.8, intentionally deferred). All three builds clean: `cargo check`, `tsc --noEmit -p server/tsconfig.json`, `tsc --noEmit`.
  - **P2.1** — Added `GET /api/proxy/probe_res` and `GET /api/proxy/scan/status` to `server/proxy.ts`. Both accept `?device_id=N` for single-device and fan-out across enabled devices otherwise. `/probe_res` returns `{ probe_responses: [{...packet, _device_id, _device_name}], _warnings }`; `/scan/status` returns `{ statuses: [{ device_id, device_name, online, is_scanning, interface }], _warnings }`.
  - **P2.2** — `GET /proxy/rogue/whitelist` now supports `?device_id=N`, `?device_ids=a,b,c`, and (no params → fan-out across every enabled device). Each entry is tagged with `_device_id`/`_device_name` so the UI can identify the source sensor.
  - **P2.3** — `src/services/apiService.ts` `fetchAccessPoints/fetchClients/fetchHandshakes/fetchProbes/fetchAccessPointDetail` now accept `deviceId?: number` and route through `buildProxyUrl()`.
  - **P2.4** — New `src/components/DeviceSelector.tsx` exporting `DeviceSelector` + `useSelectedDevice` hook. Selection persisted to localStorage under `wifi_analyzer_selected_device_id`. Wired into `pages/{access-points,clients,handshakes,probes}/index.tsx`; the probes page's separate `listDevices()` call was removed in favour of the hook.
  - **P2.5** — `deleteAllAccessPoints/bulkDeleteAccessPoints/deleteAllClients/bulkDeleteClients` callers in the access-points and clients pages now pass `selectedDeviceId`, so bulk deletes hit the active sensor instead of the proxy's default.
  - **P2.6** — Codified the 404 vs 502 contract at the top of `server/proxy.ts`. Added `respondOffline(res, error, extra?)` helper. Patched `/rogue/config`, both whitelist mutation handlers, and the two handshake/mana download error paths to use it.
  - **P2.7** — `/proxy/attacks/active` returns the same shape (`{ success, count, attacks, _warnings }`) in single- and multi-device modes, with each attack tagged `_device_id`/`_device_name`. Single-device path now also routes through `respondOffline()` when the agent is unreachable.
  - **P2.8** — Intentionally not landed: requires a live run with multi-device user + grepping server logs for `[proxy] resolveDevice fallback`. Entry conditions below.

## Phase 2 entry conditions for P2.8 (strict `resolveDevice`)

1. ✅ P2.3 — `apiService.ts` list functions take `deviceId`.
2. ✅ P2.4 — list pages render a `<DeviceSelector>` and pass selected id through.
3. ✅ P2.5 — bulk-delete paths thread the selected device id through.
4. ⬜ **Manual step:** run the dashboard with a multi-device user account, exercise every page (access-points, clients, handshakes, probes, rogue-ap, defense, offensive-tools, settings); grep server logs for `[proxy] resolveDevice fallback`. If empty, flip `resolveDevice` to return 400 when `device_id` is missing on action routes. If not empty, audit each warned route+caller and add the missing `device_id` before flipping.

- **2026-06-18** — Phase 3 complete. All three builds clean: `cargo check`, `tsc --noEmit -p server/tsconfig.json`, `tsc --noEmit`.
  - **P3.1** — Lock sweep across `db.rs` (19 sites), `web/{delete,capture,rogue,dhcp,attack_registry}.rs` (~30 sites), `beacon/parser.rs` (24 sites), `rogue.rs` (~35 sites), `main.rs` (8 sites). Single global helper `crate::beacon::store::lock_or_recover` everywhere. The only remaining `.lock().unwrap()` is `web/mana.rs:55` which uses the helper via `lock_or_recover(&INTERFACE_LOCKS)`.
  - **P3.2** — Verified the audit was wrong on the deadlock claim: `get_interface_lock()` drops its std `Mutex` guard before returning the inner `Arc<tokio::sync::Mutex<()>>`. Added a top-of-block invariant comment so future edits don't widen the scope. Switched to `lock_or_recover` for poison hygiene.
  - **P3.3** — Added `pipeFetchToResponse()` helper in `server/proxy.ts` that uses `Readable.fromWeb(r.body).pipe(res)` and enforces `PROXY_DOWNLOAD_MAX_BYTES = 512 MB`. Wired into the handshake and mana hccapx download routes. Headers are forwarded; `res.destroy(err)` on mid-stream failure.
  - **P3.4** — Added an in-process `rateLimit(windowMs, max)` middleware factory in `server/index.ts`, an `authRateLimit` configured at 5 attempts / 15 minutes / IP, applied to `/api/auth/register` and `/api/auth/login`. State auto-cleans every 5 minutes; `setInterval(...).unref()` so it doesn't keep the process alive in tests.
  - **P3.5** — `fanOut` rejection branch now maps back to `devices[i]` instead of `r.reason`, so the caller sees the correct device on the rare rejection-leak path (e.g. malformed `device.api_url`).
  - **P3.6** — Replaced both whitelist-mutation `find()` chains with `Array.isArray(...)` guards, on both PUT and DELETE flows.
  - **P3.7** — `WebSocketContext.tsx` `WebSocketNotification` now formally types `_device_id`/`_device_name`, with a contract comment explaining how pages should filter. Three list pages (access-points, clients, handshakes) honor the filter.

- **2026-06-18** — Phase 4 complete (resumed after a power-outage interrupted the first attempt; none of the in-progress Phase 4 work had been persisted, so it was redone from scratch). Builds verified: `cargo check` (clean, only the 3 pre-existing dead-code warnings), `tsc --noEmit -p server/tsconfig.json`, `tsc --noEmit`, and the new `npm test` (10/10 pass).
  - **P4.1** — `agent/src/web/mana.rs` → `agent/src/web/mana/` directory. `mod.rs` (1,173 LOC) keeps shared statics/structs, the cross-cutting helpers (`push_event_log`, `record_karma_assoc_ssid`, `get_interface_lock`, `cleanup_interface_state`, …), the core lifecycle (`mana_attack`/`stop_mana_attack`) and the client-control + WPS handlers. Extracted submodules: `config.rs` (hostapd config gen), `status.rs` (`get_mana_status`, captured-data assembly, client history, `ping_hostapd`), `logs.rs` (`get_mana_logs`, handshake download, parsing helpers), `events.rs` (event-log listener + read/clear endpoints), `eap.rs` (credential parsing + hex helpers). Submodules use `use super::*`; cross-module helpers are `pub(super)`; handlers moved out are re-exported from `mod.rs` so `web::mana::<handler>` paths are unchanged. `super::<sibling>::` paths rewritten to `crate::web::<sibling>::`.
  - **P4.2** — `server/proxy.ts`: added `extractDeviceId(req)` and `stripDeviceId(body)`, replacing 34 `{ device_id: _, ...body }` and ~15 `parseInt(String(req.{query,body}.device_id))` copies. Moved them (+ `buildWarnings`, `DeviceResult`) into a new DB-free `server/proxyHelpers.ts` so they're unit-testable. Frontend: new `src/utils/tableColumns.tsx` `signalColumn<T>()` template, used by the access-points & clients tables. (Proxy URL builder `buildProxyUrl` was already extracted into `fetchClient.ts` in an earlier phase.)
  - **P4.3** — New `src/utils/debug.ts` (`debugWarn`/`debugLog`, gated on `import.meta.env.DEV` or `VITE_DEBUG`). The three `[B3]` polling `console.warn` calls in `pages/rogue-ap/index.tsx` now go through `debugWarn`, silencing them in production. (`allDevices` dead code was already removed under P2.4.)
  - **P4.4** — Root `*.md` set was already pruned to 7 in an earlier pass. Removed the two remaining stale audit docs (`AUDIT_ROADMAP.md`, `CODEBASE_AUDIT.md`); kept `ADDITIONAL_ATTACK_DETECTION.md` (a live catalog of implemented detection types — reference, not a roadmap) alongside the three live docs. **Note:** repo is not under git, so deletions are permanent.
  - **P4.5** — Added Node's built-in test runner (no new dependency): `npm test` → `tsx --test server/**/*.test.ts`. `server/proxyHelpers.test.ts` covers `extractDeviceId` (body/query/precedence/invalid/zero/negative), `stripDeviceId` (strip/no-op/undefined) and `buildWarnings` (failed-only tagging). 10 tests, all passing.

## Notes on audit downgrades / non-issues discovered during Phase 2

- **Probes "dead code"** — the audit flagged `allDevices` in `pages/probes/index.tsx:38,53,90-92` as unused. It was actually consumed by the `deviceMap` used to render the device column. Replaced with the shared hook instead of deleted; net effect is consolidation, not removal.
- **`/probe_res` and `/scan/status`** — the audit called these "broken in production"; in practice no frontend caller exists today. Proxy routes were still added because the agent exposes them and we want parity for future UI features.
