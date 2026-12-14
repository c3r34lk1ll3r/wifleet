# Rogue AP — Improvement Tasks

Generated from full code audit, Playwright UI review, and feature gap analysis on 2026-04-09.

Legend: `[ ]` pending · `[x]` completed · `[~]` in progress

---

## Reconciliation (2026-12-04)

The authoritative, code-verified status for the rogue-AP work lives in
`ROGUE_AP_ROADMAP.md` → "Reconciliation (2026-12-04)". The checkboxes below
predate the hostapd-realign refactor and are unreliable. In this file's terms:

- **Already done** (not ticked here): A1 (hostapd path — now `PATH` + capability
  probe), D3 (interface mode restored on stop), D14 (wizard), D20 (CSV/JSON
  export on the capture tables via the shared `DataTable`).
- **Done in the 2026-12-04 pass:** D30 (Karma + WPA3 warning), D31 (5 GHz VHT),
  D26 (alert integration on the Rogue AP page). Ticked below.
- **Deferred (hardware-bound or large):** D15 (presets), D16 (log streaming),
  D18 (captive portal), D19 is done (traffic capture, see `NatCaptureSection`),
  D22 (hashcat pipeline), D23 (sessions), D25 (toasts), D27 (SQLite history),
  D28 (multi-device coordinated attacks).

---

## Section A — Code Quality (Agent / Rust)

### Critical

- [ ] **A1 — Hardcoded hostapd path** `agent/src/web/mana.rs:281`
  The path was an absolute, developer-specific path to a local `hostapd` build: non-portable. Will fail on any other machine.
  **Fix:** Use environment variable (`HOSTAPD_BIN`) or config file, falling back to `hostapd` on PATH.

- [x] **A2 — Interface name not validated** `agent/src/web/mana.rs`, `agent/src/web/dhcp.rs`, `agent/src/web/common.rs`
  User-controlled `interface` is used directly in file paths (`/tmp/agent_mana/hostapd_{interface}.conf`) and in `pkill -f` regex patterns. Allows path traversal and regex injection.
  **Fix:** Added `is_valid_interface_name()` in `common.rs` (alphanumeric + `_` + `-`, max 15 chars). Applied at entry of all 20+ handlers in `mana.rs` and `dhcp.rs` that accept user-supplied interface names.

### High

- [x] **A3 — 30+ silent `let _ =` on critical commands** `agent/src/web/mana.rs`, `agent/src/web/dhcp.rs`
  Interface configuration (`ip link set`), file writes (`fs::write`), and network commands all silently discard errors. If interface setup fails, hostapd launches in wrong state but client receives success.
  **Fix:** Replaced all `let _ =` on Command executions and fs operations in `mana.rs` and `dhcp.rs` with `if let Err(e)` + `tracing::warn!()` logging. Covers: pkill, ip link, iw dev, fs::write, fs::remove_file, fs::rename, stop_tx.send, ctrl.terminate.

- [x] **A4 — Excessive `.clone()` in hot polling paths** `agent/src/web/mana.rs`
  String clones inside loops during `get_mana_status()` (polled every 3s). Creates unnecessary allocations.
  **Fix:** Replaced `Vec<String>` MAC comparison lists with `Vec<&str>` references in `get_mana_status()`, `save_clients_to_history()`. Reordered vendor lookup before move in `get_detailed_clients()` to avoid `.clone()`. Moved `interface` into final response instead of cloning.

- [x] **A5 — No concurrency guard on AP start** `agent/src/web/mana.rs`
  Two simultaneous `mana_attack()` calls on the same interface can race — both kill existing process, both try to configure interface, both launch hostapd.
  **Fix:** Added `INTERFACE_LOCKS: Lazy<Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>>` with `get_interface_lock()` helper. Lock acquired at start of `mana_attack()` and `stop_mana_attack()` to serialize operations per-interface.

- [x] **A6 — Unsafe block lacks safety comment** `agent/src/web/common.rs`
  `pre_exec` with `libc::setsid()` is technically required by the API but has no `// SAFETY:` comment explaining why it's sound.
  **Fix:** Added detailed `// SAFETY:` comment explaining: runs between fork/exec in single-threaded child, no shared state, setsid() cannot cause UB, failure is non-fatal.

### Medium

- [x] **A7 — Duplicated `iw station dump` parsing** `agent/src/web/mana.rs`
  `get_detailed_clients()` duplicated `iw station dump` parsing that `get_mana_clients()` also does. Now dead code since hostapd's `ctrl.all_sta()` provides client data directly.
  **Fix:** Removed entire `get_detailed_clients()` function (~90 lines of dead code).

- [x] **A8 — Unbounded event log across interfaces** `agent/src/web/mana.rs`
  Each interface capped at 500 events, but no global cap. No cleanup when interface is removed.
  **Fix:** Added `MAX_EVENT_LOG_INTERFACES = 10` global cap with LRU eviction in `push_event_log()`. Added `cleanup_interface_state()` called from `stop_mana_attack()` to remove event logs and interface locks on stop.

- [x] **A9 — Fragile success check with `contains("OK")`** `agent/src/web/mana.rs`
  `resp.contains("OK")` could match "OK" embedded in error messages.
  **Fix:** Changed to `resp.trim() == "OK"` for exact match in `manage_acl`.

- [x] **A10 — Config file not cleaned on hostapd start failure** `agent/src/web/mana.rs`
  Config written to `/tmp/agent_mana/hostapd_{iface}.conf` but never deleted if hostapd fails to start.
  **Fix:** Added RAII `FileCleanupGuard` struct that auto-deletes config file on drop unless `disarm()`ed on success.

- [x] **A11 — Corrupted history file silently discarded** `agent/src/web/mana.rs`
  `serde_json::from_str(&content).unwrap_or_default()` silently replaces corrupted history with empty vec.
  **Fix:** Replaced with explicit match + `tracing::warn!()` in both `save_clients_to_history()` and `load_historical_clients()`.

- [x] **A12 — Certificate upload rejects files silently** `agent/src/web/certs.rs`
  Files with unrecognized names are skipped with no feedback.
  **Fix:** Added `accepted`/`rejected` filename tracking. Response message now lists rejected filenames.

- [x] **A13 — Credential timestamp falls back to `Utc::now()`** `agent/src/web/mana.rs`
  When epoch in credential file can't be parsed, current time is substituted. Breaks forensic timeline accuracy.
  **Fix:** Changed `EapCredential.timestamp` to `Option<String>`. Returns `None` instead of fabricated timestamp when epoch parsing fails.

---

## Section B — Code Quality (Dashboard / TypeScript)

### Critical

- [x] **B1 — Polling interval recreated on every callback change** `src/pages/rogue-ap/index.tsx`
  `useEffect` depends on callback functions that change identity every render, tearing down and recreating the 3s interval constantly.
  **Fix:** Added refs (`checkHostapdAliveRef`, `loadActiveAttacksRef`, etc.) that always point to the latest callback. Polling and WebSocket effects now depend only on primitive values (`selectedInterface`, `selectedDeviceId`).

- [x] **B2 — Derived data arrays not memoized** `src/pages/rogue-ap/index.tsx`
  `allClients`, `eapCredentials`, `eventLog` recreated every render, causing unnecessary table re-renders.
  **Fix:** Wrapped all three in `useMemo` with `[manaStatus, dhcpInterfaceInfo]` dependencies.

- [x] **B3 — API load errors silently swallowed** `src/pages/rogue-ap/index.tsx`
  `catch { /* not critical */ }` on multiple loaders with no user feedback.
  **Fix:** Added `message.warning()` on non-polling loaders (loadDevices, refreshDeviceInfo, loadAccessPoints, loadCerts). Polling callbacks use `console.warn()` to avoid spamming the UI every 3s.

### High

- [x] **B4 — God component (1323 lines)** `src/pages/rogue-ap/index.tsx`
  Single file handled all tabs, forms, tables, and event log. 1323 lines violating single-responsibility.
  **Fix:** Extracted 5 tab components into `src/pages/rogue-ap/components/`:
  - `ConfigTab.tsx` — AP configuration form, Karma/EAP settings, start/stop buttons
  - `StatusTab.tsx` — AP status overview, event log timeline
  - `ClientsTab.tsx` — Connected/historical clients tables, EAP credentials, handshakes
  - `DhcpTab.tsx` — DHCP server form, active leases table
  - `SetupTab.tsx` — Certificate generation/upload/management
  - `types.ts` — Shared prop interfaces
  Index.tsx reduced from 1323 to ~670 lines (state + handlers + render shell).

- [x] **B5 — `any` types bypass TypeScript safety** `src/pages/rogue-ap/index.tsx`
  Form submit built `params: any`, skipping all type checks.
  **Fix:** Replaced `params: any` with `params: ManaAttackParams & { device_id?: number }` using the existing `ManaAttackParams` interface from `types/attack.ts`.

- [x] **B6 — File input element leaks into DOM** `src/pages/rogue-ap/index.tsx`
  `document.createElement('input')` for cert upload never removed from DOM.
  **Fix:** Added `input.remove()` in both `onchange` `finally` block and `oncancel` handler.

- [x] **B7 — Proxy returns fake success when device offline** `server/proxy.ts`
  MANA status/ping/DHCP routes returned 200 with empty data on device error. Frontend couldn't distinguish "not running" from "unreachable".
  **Fix:** Changed 4 fallback responses to return HTTP 502 with `_offline: true` field.

- [x] **B8 — Proxy timeout values undocumented** `server/proxy.ts`
  `fanOut`: 8s, `forwardAction`: 10s, downloads: 30s hardcoded as magic numbers.
  **Fix:** Extracted to named constants: `PROXY_FANOUT_TIMEOUT_MS`, `PROXY_ACTION_TIMEOUT_MS`, `PROXY_DOWNLOAD_TIMEOUT_MS`.

### Medium

- [x] **B9 — Hardcoded magic numbers throughout** `src/pages/rogue-ap/index.tsx`
  Signal thresholds (-50, -70), default IPs (192.168.1.*), intervals (500ms), key sizes (2048), event log limit (50).
  **Fix:** Extracted to `src/pages/rogue-ap/constants.ts` with named exports: `SIGNAL_STRONG_DBM`, `SIGNAL_WEAK_DBM`, `DEFAULT_DHCP_*`, `DEFAULT_KARMA_LOUD_INTERVAL_MS`, `ROGUE_AP_POLL_INTERVAL_MS`, `EVENT_LOG_DISPLAY_LIMIT`, `MAX_SSID_LENGTH`, `DEFAULT_CERT_*`. Consumed by `index.tsx`, `ConfigTab.tsx`, `DhcpTab.tsx`, `SetupTab.tsx`, `StatusTab.tsx`.

- [x] **B10 — No DHCP IP address validation** `src/pages/rogue-ap/components/DhcpTab.tsx`
  IP range inputs are free-text with no format validation. User can enter "abc" as an IP.
  **Fix:** Added `IPV4_REGEX` + `ipv4Rule`, `rangeEndRule` (RuleRender using `getFieldValue` to compare `range_start` vs `range_end` as 32-bit ints), and `netmaskRule` (validates IPv4 format + contiguous mask bits). Applied to `range_start`, `range_end`, `gateway`, `netmask` Form.Items.

- [x] **B11 — No SSID length validation** `src/pages/rogue-ap/components/ConfigTab.tsx`
  SSID list parsed from textarea without checking 32-char IEEE 802.11 limit per SSID.
  **Fix:** Added `ssidByteLength()` using `TextEncoder` (counts bytes, not code units — multi-byte UTF-8 handled correctly). `ssidRule` applied to the main SSID field; `karmaSsidListRule` validates each non-empty line of the karma list textarea. Main SSID input also gets `maxLength={MAX_SSID_LENGTH}`.

- [x] **B12 — Inconsistent error response handling** `src/pages/rogue-ap/errorUtils.ts`
  Some responses checked via `response.success === false`, others via `response.error`. No standard pattern.
  **Fix:** Created `errorUtils.ts` with `isErrorResponse()` (handles `success: false`, `_offline: true`, `error: "..."`) and `getErrorMessage()` (returns best-available message with offline-aware text). Used in `handleStartRogueAP`, `handleStopRogueAP`, `handleStartDhcp`, `handleStopDhcp`, `handleGenerateCerts`, and the cert upload handler.

- [x] **B13 — Missing accessibility (a11y) labels** throughout rogue-ap components
  Form inputs, toggles, Select components, and table actions lack `aria-label` attributes. Screen readers cannot navigate the page.
  **Fix:** Added `aria-label` to all interactive elements in `ConfigTab.tsx` (interface, ssid mode, ssid, channel, bssid, security, password, karma/loud/sycophant switches, loud interval, karma list, cert select, EAP user inputs, start/stop buttons), `DhcpTab.tsx` (all inputs + buttons), `SetupTab.tsx` (cert fields + action buttons + per-row delete), `StatusTab.tsx` (enable/disable/clear buttons), and the page header device selector + refresh button.

- [x] **B14 — No React error boundary** `src/pages/rogue-ap/index.tsx`
  Any render error (null pointer in table data, etc.) crashes the entire page with a white screen.
  **Fix:** Created `src/components/ErrorBoundary.tsx` (class component with `getDerivedStateFromError` + `Result` fallback with retry button). Wrapped the entire `RogueAPPage` render tree.

---

## Section C — UI/UX Design (from Playwright audit)

### Critical

- [x] **C1 — Aggressive polling against offline device** (185 console errors observed)
  Page fires 4 requests every 5 seconds against offline device, all returning 401. Wastes bandwidth and floods console.
  **Fix:** `src/pages/rogue-ap/index.tsx` — replaced the flat `setInterval` tick with a self-scheduling `setTimeout` state machine. Success resets a failure counter and schedules the next tick at `ROGUE_AP_POLL_INTERVAL_MS`; failure walks through `OFFLINE_BACKOFF_STEPS_MS` [3s, 6s, 12s, 24s]; after `OFFLINE_STOP_AFTER_FAILURES` (5) consecutive failures the poll stops entirely and flips `pollingPaused`. `document.hidden` short-circuits the tick so background tabs don't burn CPU. The Refresh button calls `resumePolling()` which bumps a `pollGeneration` state so the effect re-subscribes with a fresh cancelled flag. `checkHostapdAlive` now returns `Promise<boolean>` so the state machine has a single clean signal. Header shows a "device offline" / "polling stopped — click Refresh" badge driven by the same state.

- [x] **C2 — Mobile layout completely broken at 375px**
  Page title "Rogue Access Point" breaks character-by-character across lines. Status bar overflows. Tabs are hidden. Page is unusable on mobile.
  **Fix:** `src/pages/rogue-ap/index.tsx` — added `isMobile` state driven by a `matchMedia('(max-width: 576px)')` listener. Page padding drops from 24 → 12, Title level drops from 2 → 3, header container uses `flex-wrap`+`gap`, and `Space` uses `wrap`. Tab labels collapse to icon-only on mobile to keep the tab bar on one row. `StatusTab.tsx` — Overview stat Cols are now `xs={12} sm={12} md={6}` instead of fixed `span={6}` so they stack 2×2 on phones.

### High

- [x] **C3 — Start buttons enabled when device is offline**
  "Start Rogue AP" and "Start DHCP" are clickable even when "Device Offline" badge is shown. Clicking them fails silently or shows a generic error.
  **Fix:** Added `deviceOnline: boolean` to `ConfigTabProps` and `DhcpTabProps`. `index.tsx` threads it from the C1 state machine into both tabs. Start buttons in `ConfigTab.tsx` and `DhcpTab.tsx` are wrapped in `<Tooltip>` with copy from `OFFLINE_TOOLTIP` (centralized in `constants.ts`) and disabled when `!deviceOnline`.

- [x] **C4 — No tooltips on Karma-specific options**
  "WPA Sycophant", "Loud Mode", "Loud Interval (ms)" are domain-specific terms with no explanation. Even experienced pentesters may not know what "WPA Sycophant" does.
  **Fix:** `ConfigTab.tsx` — added `<Tooltip><InfoCircleOutlined /></Tooltip>` beside each Karma-related label (Karma, Loud Mode, Loud Interval, WPA Sycophant). Copy lives in `constants.ts` as `TOOLTIP_KARMA`, `TOOLTIP_LOUD_MODE`, `TOOLTIP_LOUD_INTERVAL`, `TOOLTIP_WPA_SYCOPHANT` so the strings can be tuned in one place.

- [x] **C5 — Empty states are uninformative**
  Status and Clients tabs show a generic printer/fax illustration with minimal text. No skeleton layout showing what data will appear.
  **Fix:** New `src/pages/rogue-ap/components/RogueApEmptyState.tsx` — WiFi-themed empty state with a `<WifiOutlined />` mark, title, description, and an optional "Open Configuration →" link button. Used in `StatusTab.tsx` (both the no-interface and no-running-AP branches) and `ClientsTab.tsx`. The link is hidden when `hostapdAlive` since the user is already waiting on clients. Tab switching is driven by the new `onNavigateToConfig` prop which `index.tsx` wires to `setActiveTab('config')`.

- [x] **C6 — No confirmation dialog before starting rogue AP**
  Starting a rogue AP is a significant offensive action with potential legal implications. Currently fires immediately on button click.
  **Fix:** `index.tsx` — split the start flow into `handleStartRogueAP` (validation + `Modal.confirm`) and `doStartRogueAP` (the actual API call). The modal shows the chosen interface and SSID and has a danger-styled "Start Rogue AP" confirm button. Validation runs before the modal so invalid configs don't get a confirmation prompt first.

### Medium

- [x] **C7 — DHCP active leases not displayed**
  DHCP tab has a config form but no table showing active leases when server is running. Agent returns `active_leases` data.
  **Fix:** Verified — `DhcpTab.tsx` already renders the active leases table (IP/MAC/Hostname/Expires) when `dhcpInterfaceInfo.active_leases.length > 0`. No changes needed for this item.

- [x] **C8 — Certificate Subject column truncated without tooltip**
  "C=US, O=Karma AP, CN=hostap..." — full value not accessible.
  **Fix:** `SetupTab.tsx` — Subject column now uses `ellipsis: { showTitle: true }`, which gives Ant Design's native title-attribute tooltip on hover without extra markup.

- [x] **C9 — No active/selected certificate indicator**
  Multiple cert sets can exist but nothing shows which will be used for the next AP session.
  **Fix:** `index.tsx` watches `cert_name` on `rogueApForm` via `Form.useWatch` and passes the resulting `activeCertName` plus an `onSelectCert` callback into `SetupTab`. `SetupTab.tsx` — Name column renders a gold `<Tag>Active</Tag>` when the row matches, and a new action column shows a "Use this" link button (or "In use" text for the active row) that writes the name back into `rogueApForm` and jumps to the Configuration tab.

- [x] **C10 — Inconsistent Start button colors**
  Configuration tab uses red "Start Rogue AP" (danger style), DHCP tab uses blue "Start DHCP" (primary). Both are offensive actions in the same workflow.
  **Fix:** `DhcpTab.tsx` — Start DHCP button changed from `type="primary"` to `type="primary" danger` to match the Configuration tab.

- [x] **C11 — Sidebar icons semantically incorrect**
  "Rogue AP" uses `<ApiOutlined />` (API icon), "Handshakes" uses `<SafetyOutlined />` (shield). Neither is meaningful for the feature.
  **Fix:** `src/App.tsx` — Rogue AP resource now uses `<CompassOutlined />` (a distinctive WiFi-flavored icon that avoids collision with the site-scanner `WifiOutlined`), Handshakes uses `<KeyOutlined />`. Removed the now-unused `SafetyOutlined` import.

- [x] **C12 — "Scanning: Disabled" styled as error**
  Red close-circle icon for normal idle state. Looks like something is broken.
  **Fix:** `src/components/StatusBar.tsx` — idle scanning state now uses `<MinusCircleOutlined />` (neutral gray) instead of `<CloseCircleOutlined />`, so red is reserved for real error conditions.

- [x] **C13 — Static page subtitle doesn't reflect config**
  "Karma AP with credential capture" is always shown regardless of actual configuration.
  **Fix:** `index.tsx` — `pageSubtitle` is computed via `useMemo` from live `Form.useWatch` values (ssid, security, karma_enabled) + `hostapdAlive`/`manaStatus`. When the AP is running it shows `Running "ssid" · WPA2 · Karma · EAP`; otherwise it reflects the in-progress form state.

- [x] **C14 — No workflow guidance linking DHCP to Rogue AP**
  User must independently know to: start AP first, then configure DHCP with matching interface, then start DHCP. No indication of this dependency.
  **Fix:** Two parts. (1) `DhcpTab.tsx` — new `<Steps>` indicator at the top of the tab showing "Rogue AP running → Configure DHCP → Start DHCP" with `currentStep` derived from the new `activeApInterface` prop and `isDhcpRunning()`. Hidden once the DHCP server is running to reduce noise. (2) `index.tsx` — on successful `startManaAttack`, a `notification.info` opens with a "Configure DHCP →" action button that switches to the DHCP tab. `activeApInterface` is threaded into `DhcpTab` (empty string when no AP is running).

### Section C — Implementation Plan

Work is ordered so shared infrastructure lands first and each later item can lean on it.

**Phase C.1 — Shared infrastructure (prerequisites for several items)**
1. **`useDeviceOnline()` hook** — single source of truth for "is the selected device reachable". Wraps `pingHostapd`/`fetchDeviceInfoById` polls with a state machine: `ok → backoff(2s) → backoff(4s) → backoff(8s) → stopped(after N=5 failures)`. Resets on user action (device switch, manual refresh). Used by **C1** (backoff) and **C3** (button disable).
2. **`DeviceOfflineTooltipButton` wrapper** — thin `<Tooltip + Button>` component that injects `disabled={!online}` and the "Device is offline — connect a device first" tooltip. Keeps **C3** one-liner at call sites.
3. **`constants.ts` additions** — tooltip copy for **C4** (Karma/Loud/Sycophant blurbs), `OFFLINE_BACKOFF_STEPS_MS = [2000, 4000, 8000]`, `OFFLINE_STOP_AFTER_FAILURES = 5`.
4. **`useConfirm()` helper** — one-call wrapper around `Modal.confirm` with preset styling. Used by **C6** + reusable for future destructive actions.

**Phase C.2 — Critical correctness (C1, C2, C3, C6)**
5. **C1 — Exponential backoff polling** `src/pages/rogue-ap/index.tsx` — replace the flat `setInterval(tick, 3000)` in the polling effect with the `useDeviceOnline()` state machine. On success reset to 3 s. After N consecutive failures, stop polling and show a "Paused — retry" badge in the header. Manual Refresh button resumes. Also stop `tick()` entirely when the tab is hidden (`document.visibilityState`). **File:** `index.tsx` (polling useEffect).
6. **C2 — Mobile layout fixes** — add responsive CSS: wrap title in a container with `word-break: break-word` + `fontSize: clamp(18px, 4vw, 28px)`; make tab labels shorten on `<576px` (`<span className="tab-label-full">…</span><span className="tab-label-short">…</span>` with CSS media query); make the device selector + Refresh button stack vertically via `Space direction={isMobile ? 'vertical' : 'horizontal'}`. Use `useMedia` or a one-shot matchMedia listener. Fix Statistic cards in `StatusTab` to use `Col xs={12} sm={12} md={6}` (currently `span={6}` always). **Files:** `index.tsx`, `StatusTab.tsx`, maybe a small `rogue-ap.css`.
7. **C3 — Disable start buttons when offline** — replace the `<Button>` start/stop controls in `ConfigTab` and `DhcpTab` with the shared `DeviceOfflineTooltipButton`. Passes `online` prop derived from `useDeviceOnline()` (pulled from `index.tsx` via existing props). **Files:** `ConfigTab.tsx`, `DhcpTab.tsx`, new prop `deviceOnline: boolean` on both tab interfaces.
8. **C6 — Confirmation dialog before starting rogue AP** — wrap `handleStartRogueAP` body in `useConfirm({ title: 'Start Rogue Access Point?', content: 'Broadcasting SSID "…" on channel … Continue?' })`. Pull the live form values before building the message. Same for `handleStartDhcp` (optional — DHCP is less dangerous, but consistent UX). **Files:** `index.tsx`.

**Phase C.3 — Information density (C4, C5, C7, C14)**
9. **C4 — Tooltips on Karma options** — expand existing inline `<Tooltip>` usage in `ConfigTab` to include `<InfoCircleOutlined />` icons beside each label. Centralize copy in `constants.ts`:
    - `TOOLTIP_WPA_SYCOPHANT`: "Relays EAP authentication requests to an upstream AP so clients believe they're talking to the real network. Use with a real AP nearby."
    - `TOOLTIP_LOUD_MODE`: "Broadcasts directed probe responses for every SSID it sees, making the AP respond to all nearby probe requests. Aggressive — easily detected."
    - `TOOLTIP_LOUD_INTERVAL`: "Milliseconds between broadcast bursts. Lower = more aggressive, higher = stealthier."
    - `TOOLTIP_KARMA`: "Responds to any probe request for any SSID, making clients think they've found a known network."
   **Files:** `ConfigTab.tsx`, `constants.ts`.
10. **C5 — Better empty states** — replace generic `<Empty>` in `StatusTab` and `ClientsTab` with a custom `<RogueApEmptyState>` component: WiFi-themed SVG, short headline, description, and a `Button type="link"` that calls `onNavigateToConfig()` (passed via props) to switch to the Config tab (use `Tabs onChange` from parent). Render ghost skeleton table headers so users see what columns will appear. **Files:** new `components/RogueApEmptyState.tsx`, `StatusTab.tsx`, `ClientsTab.tsx`, `index.tsx` (activeKey state + setter).
11. **C7 — DHCP active leases table** — *already partially implemented* in `DhcpTab.tsx:90-105`. Verify against agent response shape, add empty-state row, add `clear expired` action. **Files:** `DhcpTab.tsx` only.
12. **C14 — Workflow guidance** — after a successful `handleStartRogueAP`, show a `notification.info` with an action button "Configure DHCP →" that sets tab activeKey to `dhcp` and pre-fills `dhcpForm.setFieldsValue({ interface: values.interface })`. Add a subtle `<Steps>` component at top of DHCP tab when AP is running on `selectedInterface`: `1. AP Running ✓  2. Configure DHCP ← you are here  3. Start DHCP`. **Files:** `index.tsx`, `DhcpTab.tsx`.

**Phase C.4 — Polish (C8, C9, C10, C11, C12, C13)**
13. **C8 — Certificate Subject column tooltip** — one-line change in `SetupTab.tsx` column definition: `ellipsis: { showTitle: true }` (or wrap render in `<Tooltip title={v}>`). **Files:** `SetupTab.tsx`.
14. **C9 — Active certificate indicator** — track `activeCertName` in parent state (reflects the value currently selected in the ConfigTab cert_name field). Pass to `SetupTab`. Render a `<Tag color="gold">Active</Tag>` column or a "Use this" action button that writes to `rogueApForm.setFieldsValue({ cert_name: name })`. **Files:** `SetupTab.tsx`, `types.ts`, `index.tsx`.
15. **C10 — Consistent Start button colors** — decide: both `type="primary" danger` (red, danger-style). Update `DhcpTab` Start DHCP button to match ConfigTab. **Files:** `DhcpTab.tsx`.
16. **C11 — Better sidebar icons** — update `src/App.tsx` (or wherever Refine resources are defined) to use `WifiOutlined` for Rogue AP and `KeyOutlined` for Handshakes. Verify no collision with existing routes using `WifiOutlined`. **Files:** `App.tsx`.
17. **C12 — "Scanning: Disabled" styled as error** — hunt down the scanner status display (likely `StatusBar.tsx` or a home-page card). Change `<CloseCircleOutlined />` red → `<MinusCircleOutlined />` gray when state is idle; reserve red for actual errors. **Files:** `StatusBar.tsx`.
18. **C13 — Dynamic page subtitle** — in `index.tsx`, derive subtitle from form values:
    - If `eapEnabled` → "WPA-Enterprise credential capture"
    - Else if `karmaEnabled` → "Karma — probe request impersonation"
    - Else if `needsPassword` → `${securityType.toUpperCase()} rogue access point`
    - Else → "Open rogue access point"
    **Files:** `index.tsx`.

**Shared files touched by this phase**
- New: `src/pages/rogue-ap/hooks/useDeviceOnline.ts`, `components/DeviceOfflineTooltipButton.tsx`, `components/RogueApEmptyState.tsx`, `hooks/useConfirm.ts` (optional)
- Modified: `index.tsx`, `ConfigTab.tsx`, `DhcpTab.tsx`, `StatusTab.tsx`, `ClientsTab.tsx`, `SetupTab.tsx`, `types.ts`, `constants.ts`, `App.tsx`, `StatusBar.tsx`

**Order of implementation (minimal rework)**
```
C.1 shared infra → C1 → C3 → C2 → C6 → C4 → C13 → C10 → C8 → C9 → C14 → C5 → C7 (verify) → C11 → C12
```

**Exit criteria per item** — each C item is considered done when (a) the UI change is visible in dev build, (b) `npx tsc --noEmit` is clean, (c) the task line is flipped to `[x]` in this file with a short Fix summary, (d) the associated roadmap file (`IMPROVEMENT_TASKS.md` here) reflects the change.

---

## Section D — New Features

### Phase 1 — Critical Fixes (hostapd correctness)

- [x] **D1 — WPA3/SAE missing `sae_pwe` directive** `agent/src/web/mana.rs`
  SAE negotiation fails on modern clients without `sae_pwe=2`.
  **Fix:** Verified — `generate_hostapd_config()` already emits `sae_pwe=2` on the line right after `ieee80211w=2` inside the `"wpa3"` security branch. Hash-to-element (H2E) is the only PWE method accepted by current Android/iOS/Windows SAE supplicants, so this is correct.

- [x] **D2 — `loud_mode` defaults to `true` when not sent** `agent/src/web/mana.rs`
  `unwrap_or(true)` silently activates loud mode if frontend omits the field.
  **Fix:** Verified — `mana_attack()` reads `payload.loud_mode.unwrap_or(false)`. The default is already safe; loud mode must be explicitly opted in.

- [ ] **D3 — Interface mode not restored on stop** `agent/src/web/mana.rs:336-371`
  After killing hostapd, interface stays in AP mode. Breaks scanner.
  **Fix:** Run `iw dev <iface> set type monitor` (or managed) after stop. *(Intentionally skipped — user opted out of this feature.)*

- [x] **D4 — BSSID set via both `ip link` and config** `agent/src/web/mana.rs`
  Dual BSSID setting causes conflicts. hostapd's `bssid=` directive takes precedence.
  **Fix:** Removed the `ip link set <iface> address <bssid>` call from `mana_attack()`. BSSID is now exclusively written into the hostapd config via the `bssid=` directive in `generate_hostapd_config()`. Avoids the race where hostapd rewrites the MAC after `ip link` sets it, and prevents leaving the interface with a stale address if hostapd crashes.

- [x] **D5 — WPA3 status detection wrong** `agent/src/web/mana.rs`
  `wpa=2` mapped to "wpa2" but WPA3-SAE also uses `wpa=2`. Distinguishing factor is `wpa_key_mgmt=SAE`.
  **Fix:** Verified — `mana_status()` reads `wpa_key_mgmt` first and explicitly matches `"SAE" => "wpa3"`, `"WPA-EAP" => "wpa-eap"`, `"WPA-PSK"` (and then uses `wpa=` to distinguish wpa vs wpa2). Open is detected via `wpa=0`. Status reporting is correct.

### Phase 2 — Show Existing Data

- [x] **D6 — Display captured handshakes in UI**
  Agent returns `handshakes[]` with BSSID, client MAC, SSID, message pair type. Not shown anywhere on Rogue AP page.
  **Fix:** `src/pages/rogue-ap/components/ClientsTab.tsx` — the WPA handshakes Card is now always rendered (not only when `handshakes.length > 0`) so an empty table is itself informative. BSSID and client MAC are `copyable`, SSID is shown strong with a `<hidden>` fallback, and the `message_pair` cell has a tooltip explaining the 4-way handshake terminology. Empty state reads "No handshakes captured yet. Clients joining the AP will trigger a 4-way handshake automatically."

- [x] **D7 — Display probed SSIDs**
  Agent returns `probed_ssids[]` — networks clients are actively looking for. Critical intel for evil twin targeting.
  **Fix:** `ClientsTab.tsx` — pivoted the bare `<Tag>` list into a proper "Probed Networks" table with SSID / probe count / requesting client MACs columns. The client MACs are derived by cross-referencing each SSID against `event_log` entries of type `karma_probe_resp` / `karma_probe_req` (substring match on message/details, MAC extracted via regex), so operators can see which device is asking for which name. MACs render as `copyable` code tags for quick pivot to deauth/evil-twin flows.

- [x] **D8 — Show historical session data when AP is stopped**
  Agent returns `historical_clients` and `captured_data` even when stopped, but UI shows "No data".
  **Fix:** `src/pages/rogue-ap/components/StatusTab.tsx` — added a "Last session on &lt;interface&gt;" `<Alert type="info">` banner at the top of the tab, rendered whenever `manaStatus` exists, `!manaStatus.running`, and there is any historical data (historical clients, handshakes, credentials, or log events). It summarises historical client count, handshake count, credential count, probed SSID count and the timestamp of the last event so operators can tell at a glance that they're looking at stored results, not live state.

- [x] **D9 — Auto-fill AP clone settings from target**
  Selecting target AP from dropdown only fills SSID. Channel, security, and BSSID are available but not populated.
  **Fix:** `src/pages/rogue-ap/components/ConfigTab.tsx` — the SSID select in "Select from Scan" mode now uses BSSID as its option value (avoiding the collision when multiple APs share an SSID). The `onChange` looks up the selected access point and writes `ssid`, `bssid`, `channel`, and `security` into `rogueApForm` via `setFieldsValue`, and calls `handleSecurityChange()` so the password field / EAP toggle reacts correctly. The option label now reads `"<ssid> · ch<channel> · <security>"` for quick disambiguation. A new `mapApSecurityToFormValue()` helper maps agent-side strings ("WPA2", "WPA3-SAE", "Open", "…EAP…") to the form's enum.

- [x] **D10 — Real-time event log on Status tab**
  Agent generates events (client connect, probe capture, credential received) but they're only in the event log array, not prominently displayed.
  **Fix:** `StatusTab.tsx` — event log timeline is already polled live, so "real-time" was in place. Added a type-filter control to the card `extra`: an AntD multi-select whose options are derived from the event types currently present in the log, each rendered as its colored `<Tag>`. The card title updates to `"last N of M filtered from T"` when a filter is active, and the empty state differentiates "no events yet" from "no events match the current filter". Filtering is local state in `StatusTab` via `useState` so it doesn't fight with the polling refresh.

### Phase 3 — Streamline Workflow

- [x] **D11 — Combined "Deploy" button**
  Start AP + assign interface IP + start DHCP + enable IP forwarding in one action.
  **Fix:** New "Deploy" tab with a 5-step wizard (Configure AP → Start AP → Configure Network → Deploy Network → Monitor). "Deploy Network Stack" button orchestrates DHCP start + NAT forwarding sequentially. "Tear Down All" button stops forwarding → DHCP → AP in reverse order. All state auto-derived from live polling (`hostapdAlive`, `isDhcpRunning`, `forwardingStatus`).

- [x] **D12 — Auto-assign IP to AP interface before DHCP**
  DHCP server fails if gateway IP isn't assigned to the interface. Neither agent nor dashboard handles this.
  **Fix:** Hardened `start_dhcp_server` in `agent/src/web/dhcp.rs`: after `ip addr add`, verifies the gateway IP is actually present on the interface via `ip addr show dev`. If not present, returns an error response instead of proceeding to start dnsmasq with an unreachable gateway. Also handles "RTNETLINK File exists" gracefully (IP already assigned).

- [x] **D13 — NAT/forwarding setup for internet access**
  Rogue AP clients can't reach internet without NAT. Makes AP less convincing.
  **Fix:** New `agent/src/web/network.rs` with 3 endpoints:
  - `POST /api/network/forward/start` — enables `ip_forward`, adds iptables MASQUERADE + FORWARD rules (AP→WAN and WAN→AP RELATED,ESTABLISHED). Tracks state in `FORWARDING_STATE` global for cleanup.
  - `POST /api/network/forward/stop` — removes the 3 iptables rules by exact match (`-D`), disables `ip_forward` only if no other forwarding pairs remain.
  - `GET /api/network/forward/status` — returns active pairs + ip_forward state.
  Dashboard proxy routes in `server/proxy.ts`, API functions in `attackApi.ts`, `ForwardingStatus` type in `types/attack.ts`. Integrated into polling in `rogue-ap/index.tsx`.

- [x] **D14 — Attack workflow wizard**
  Guide user through: Select target AP -> Clone settings -> Start Rogue AP -> Start DHCP -> Deauth target -> Monitor clients.
  **Fix:** New `DeployWizardTab.tsx` component using Ant Design `Steps` with 5 stages: Configure AP (inline form with interface/SSID/channel/security/Karma), Start AP, Configure Network (DHCP + WAN for NAT), Deploy Network Stack (sequential DHCP + forwarding start), Monitor (live stats: connected clients, total seen, DHCP leases, NAT status, Karma details, active leases). Step state auto-derived from `hostapdAlive` / `isDhcpRunning` / `forwardingStatus` so reopening the wizard resumes at the correct stage. "Tear Down All" Popconfirm button stops everything in reverse order. Added as the default first tab in the Rogue AP page (`RocketOutlined` icon). Existing individual tabs (Configuration, DHCP, etc.) preserved for power users.

- [ ] **D15 — Quick-start presets**
  Common profiles: "Open Karma AP", "WPA2 Evil Twin", "Enterprise Credential Capture".
  **Fix:** Preset selector that pre-fills the configuration form with one click.

### Phase 4 — New Capabilities

- [ ] **D16 — Log file streaming API**
  Agent writes to `mana_outfile`, `ssids_*.log`, `mana_creds.txt` but no way to view from dashboard.
  **Fix:** Add `GET /api/mana/{interface}/logs/stream` endpoint. Add "Logs" panel to UI with real-time tail.

- [ ] **D17 — Handshake file download endpoint**
  Agent captures WPA handshakes to `.hccapx` but no download API exists.
  **Fix:** Add `GET /api/mana/handshakes/download` serving the file for offline cracking.

- [ ] **D18 — Captive portal**
  "Capture Credentials" toggle exists but no portal UI — no template selection, no redirect URL, no landing page.
  **Fix:** Phase 1: Template selector (login page, WiFi splash). Phase 2: Lightweight HTTP server for redirect + form capture.

- [ ] **D19 — Traffic capture for rogue AP clients**
  No visibility into connected clients' traffic. No DNS queries, HTTP requests, packet capture.
  **Fix:** Integrate tcpdump/tshark. Display DNS queries and HTTP requests in real-time panel.

- [ ] **D20 — Data export (CSV/JSON)**
  No way to export captured APs, clients, credentials, or alerts for reporting or external analysis.
  **Fix:** Add export buttons on tables with format selection (CSV, JSON).

- [x] **D21 — Pentest report generation**
  No automated report summarizing findings, evidence, and attack timeline.
  **Fix:** End-to-end multidevice report generator built entirely on the dashboard backend — the Rust agent is **not** modified. Selectable item filter (sections), time filter, and PDF/HTML output. PCAP files are not bundled (referenced by filename only).
  - **Backend** (`wifi-analyzer-dashboard/server/`):
    - `database.ts` — new `reports` table (id, user_id, title, operator, scope, time_from, time_to, device_ids_json, sections_json, summary_json, status, html_path, pdf_path) plus CRUD helpers (`createReport`, `listReports`, `getReport`, `deleteReport`).
    - `reports/types.ts` — `ReportSection` union (`summary | access_points | clients | handshakes | probes | rogue_alerts | attacks | findings`), `ReportRequest`, `ReportData`, `Finding`, `ReportSummary`.
    - `reports/collector.ts` — for each selected device, fans out parallel GETs to `/info`, `/ap`, `/client`, `/handshakes`, `/probes`, `/rogue/alerts`, `/attack/active`. Tags every record with `_device_id` / `_device_name`, dedupes across sensors (same merge keys as `proxy.ts`), applies the time-window filter (range overlap for first/last_seen records, point-in-range for probes/handshakes/alerts), and derives offensive-security findings (open networks, WEP, WPS-enabled, captured handshakes, PNL leakage, active rogue alerts, WPA-Personal posture).
    - `reports/template.ts` — self-contained HTML with inline CSS. Cover (CONFIDENTIAL banner, operator, window, sensors, scope), executive summary with KPI grid + encryption posture table, findings (severity-coloured cards), per-section data tables. `@page A4`, page-break-aware tables, dark header rows.
    - `reports/render.ts` — Puppeteer-based PDF renderer. Lazy-launched, single shared `Browser` instance, auto-relaunch on disconnect. A4 with print backgrounds and footer pagination.
    - `reports/router.ts` — Express router mounted at `/api/reports` (authMiddleware): `POST /` (collect → render → store under `server/reports_storage/{user_id}/`), `GET /` (list), `GET /:id` (metadata), `GET /:id/download?format=pdf|html`, `DELETE /:id` (removes both files + row).
    - `index.ts` — mounts the new router; `package.json` adds `puppeteer ^23.0.0`.
  - **Frontend** (`src/`):
    - `services/reportApi.ts` — `listReports`, `createReport`, `deleteReport`, `downloadReport` (blob download to `<a download>`), plus `ALL_SECTIONS` / `SECTION_LABELS`.
    - `pages/reports/GenerateReportModal.tsx` — Ant Design modal with title, operator, scope (textarea), multi-select sensors (empty = all enabled), time-range picker, section checkbox group (item filter), output format radio (PDF / HTML / Both).
    - `pages/reports/index.tsx` — Reports list page with title, generated-at (RelativeTime), window, sensor count, highlight tags (APs / clients / handshakes / alerts / open / WEP), download buttons (PDF + HTML), delete with Popconfirm.
    - `App.tsx` — new `reports` resource under the Offensive group with `FileTextOutlined` icon, route `/reports`.
    - `pages/dashboard/index.tsx` — primary "Generate Report" button next to Refresh in the header that opens the same modal and navigates to `/reports` after creation.
  - **Multidevice ready**: collector resolves selected `device_ids` (or all enabled) via `getEnabledDevices()` / `getDevice()`, fan-outs in parallel, dedupes across sensors, and per-record `_device_name` shown in the report tables.
  - **Setup**: requires `npm install --legacy-peer-deps` to pull in `puppeteer` (Chromium ~170 MB on first run).

- [ ] **D22 — Automated hashcat cracking pipeline**
  Captured handshakes sit idle. No integration with cracking tools.
  **Fix:** Submit handshakes to hashcat with wordlist selection. Show progress and results in UI.

### Phase 5 — Polish & Professional Features

- [ ] **D23 — Session concept**
  Group all data from a single rogue AP run: start/end time, clients, handshakes, credentials, logs. Allow reviewing and comparing past sessions.

- [ ] **D24 — Client connection timeline**
  Visual timeline showing when each client joined, left, and what they probed for.

- [ ] **D25 — Toast notifications for client events**
  Real-time popup when clients connect/disconnect. WebSocket event exists (`rogue_ap_client_connected`) but UI only refreshes data silently.

- [x] **D26 — Alert integration on Rogue AP page** *(2026-12-04, = ROGUE_AP D3)*
  Show relevant defense alerts (evil_twin, karma_attack, beacon_flood) filtered to current device/interface.

- [ ] **D27 — Client history in SQLite**
  Move from `/tmp/` JSON files to SQLite. Currently lost on reboot.

- [ ] **D28 — Multi-device coordinated attacks**
  Orchestrate rogue AP on one device + deauth on another from a single UI.

- [x] **D29 — Spectrum analysis / channel utilization**
  Visual chart of channel usage and interference for optimal channel selection.
  **Fix:** End-to-end spectrum analysis page built entirely on data the sniffer already captures in `beacon::Station` (channel, frequency, signal, BSS Load IE, beacon/data/management counters, retry rate).
  - **Agent** (`agent/src/web/discovery.rs`): new `get_channel_analysis` handler aggregates per-channel stats in two passes — (1) walk `STATIONS` building accumulators, (2) compute `congestion_score` (density + utilization + retry + 2.4GHz ±4-channel overlap penalty, clamped 0-100). Response includes `ChannelStats[]` with avg/max signal, avg/max utilization, avg retry rate, total packet counts, bandwidth mix (20/40/80/160), security mix (open/wep/wpa/wpa2/wpa3/enterprise), and `overlapping_channels[]`. Route `/api/channels/analysis` registered in `main.rs`.
  - **Dashboard proxy** (`server/proxy.ts`): `mergeChannelAnalysis()` fan-out merge that sums counters across devices and weight-averages signal/utilization/retry/congestion by `ap_count`. Supports `?device_id=N` for single-device inspection.
  - **Frontend** (`src/pages/spectrum-analysis/`):
    - `index.tsx` — shell with band toggle (2.4/5/Both), polling every 5s, coverage warning banner when hopping is off (one-click enable).
    - `ChannelOccupancyChart.tsx` — recharts bar chart, bars coloured by congestion score, rich tooltip with full stats, click to filter.
    - `ChannelStatsTable.tsx` — per-channel detail table with Progress-bar utilization column, security/bandwidth mix tags, expandable rows listing individual APs on each channel (joined against `/api/access-points`), drill to AP detail.
    - `SignalOverlayChart.tsx` — pure-SVG 2.4GHz overlap view: each channel rendered as a 22MHz parabolic mask coloured by congestion, heights scaled to peak RSSI. Classic WiFi-analyzer style.
    - `BestChannelCard.tsx` — top-3 lowest-congestion channels, each with a "Set as current" button that pushes the channel to a selected monitor-mode interface via `/api/channel`.
    - `constants.ts` — congestion thresholds (LOW=25, MEDIUM=50, HIGH=75), colour ramp, 2.4/5GHz channel lists.
  - **Types** (`src/types/spectrum.ts`): `ChannelStats`, `ChannelAnalysisResponse`, `BandwidthMix`, `SecurityMix`, `OverlapEntry`.
  - **API client** (`src/services/apiService.ts`): `fetchChannelAnalysis(deviceId?)`.
  - **Routing** (`src/App.tsx`): new resource `spectrum-analysis` with `BarChartOutlined` icon under the Monitoring group, route `/spectrum-analysis`.

- [x] **D30 — Warn on Karma + WPA3 incompatibility** *(2026-12-04, = ROGUE_AP H2)*
  Karma only works on open/WPA-PSK. SAE handshake requires AP-specific PMK — Karma cannot impersonate. Currently silently fails.
  **Fix:** Frontend warning + agent rejection of the combination.

- [x] **D31 — 5GHz VHT configuration** *(2026-12-04, = ROGUE_AP H4)*
  When channel > 14, missing `vht_oper_chwidth`, `vht_oper_centr_freq_seg0_idx`, `ht_capab`. Falls back to 20MHz legacy.
  **Fix:** Calculate VHT center frequency from channel and add proper VHT config.

- [x] **D32 — Per-client "Associated SSID" column in Rogue AP**
  Under Karma a single BSSID serves many SSIDs, so the clients table should show which network each client *thought* they were joining.
  **Fix:** Sourced from hostapd's `KARMA-ASSOC sa=<mac> ssid=<ssid>` control event (hostap `src/ap/ieee802_11.c:4006`, emitted from `check_ssid()` which reads the client's Association Request SSID IE). No sniffer parsing needed.
  - **Agent** (`agent/src/web/mana.rs`): added `attempted_ssid: Option<String>` to `ManaClientInfo` (serde-default for back-compat with on-disk history), a new `KARMA_CLIENT_SSIDS` global (`interface -> mac -> ssid`), a `record_karma_assoc_ssid()` helper, and a `get_karma_assoc_ssid()` lookup. `get_mana_status()` decorates each live client via `ctrl.all_sta()` with the cached SSID. `save_clients_to_history()` preserves the field on merge and only overwrites when the new sample actually has a value, so a missing Karma lookup never erases history.
  - **Event wiring** (`agent/src/web/hostapd_ctrl.rs`): the `HostapdEvent::KarmaAssoc { mac, ssid }` handler now calls `super::mana::record_karma_assoc_ssid(&interface, mac, ssid)` alongside the existing event-log push.
  - **Frontend** (`src/types/attack.ts`, `src/pages/rogue-ap/index.tsx`): `ManaConnectedClient.attempted_ssid?: string | null` and a new "Associated SSID" column in `clientColumns` (rendered as a `geekblue` Tag), which applies to both Connected and Historical client tables since they share the same column definition.
  - **Requirement**: hostapd must be built with `CONFIG_KARMA=y`. Confirmed present in this project's hostap build.

---

## Implementation Priority

```
Phase 1 — Critical Fixes (correctness):
  A1, A2, A5, B1, C1, D1, D2, D3, D4, D5

Phase 2 — Code Quality & Stability:
  A3, A7, B2, B3, B4, B5, B7, B14, C3, C6

Phase 3 — Show Existing Data:
  D6, D7, D8, D9, D10, C5, C7, C14

Phase 4 — UX Polish:
  B9, B10, B13, C2, C4, C8, C10, C11, C12, C13, D15

Phase 5 — Workflow & Automation:
  D11, D12, D13, D14, D20, D21

Phase 6 — New Capabilities:
  D16, D17, D18, D19, D22

Phase 7 — Professional Features:
  D23, D24, D25, D26, D27, D28, D29, D30, D31
```

---

## Comparison vs Professional Tools

| Capability | This Platform | WiFi Pineapple | Airgeddon | Fluxion |
|-----------|:---:|:---:|:---:|:---:|
| Web UI Dashboard | Yes | Yes | No | Partial |
| Rogue AP / Evil Twin | Yes | Yes | Yes | Yes |
| Karma/MANA | Yes | Yes | Yes | No |
| EAP Credential Capture | Yes | Yes | No | No |
| Rogue Detection (21 types) | Yes | Yes | No | No |
| Multi-device Management | Yes | Yes | No | No |
| Captive Portal | No | Yes | Yes | Yes |
| Automated Cracking | No | Yes | Yes | No |
| Traffic Inspection | No | Yes | Yes | No |
| Report Generation | Yes | Yes | Yes | No |
| Attack Presets | No | Yes | No | No |
| Data Export | No | Yes | Yes | No |
