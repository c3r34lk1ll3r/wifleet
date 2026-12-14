# Rogue AP Section — Improvement Roadmap

Generated from full code audit + live UI review on 2026-03-24.

Legend: `[ ]` pending · `[x]` completed · `[~]` in progress

---

## Reconciliation (2026-12-04) — read this first

This file and `IMPROVEMENT_TASKS.md` predate the 35-commit hostapd-realign work
(now on `master`), which split `agent/src/web/mana.rs` into `agent/src/web/mana/`
(`config.rs`, `mod.rs`, `status.rs`, `logs.rs`, `events.rs`, `eap.rs`) and
implemented many items below **without ticking them**. The checkboxes further
down are therefore unreliable; the true state, verified against the code on
2026-12-04, is:

**Already implemented (evidence in current code):**
- **H1** `sae_pwe=2` — `mana/config.rs:127`.
- **H3** `loud_mode` defaults to `false` — `mana/config.rs:224`, `mana/mod.rs:399`.
- **H5** stop restores monitor mode — `mana/mod.rs:700-716`.
- **H6** the `ip link set <iface> address` call was removed; BSSID is the
  `bssid=` directive only — `mana/config.rs:24-26`, note at `mana/mod.rs:515`.
- **H7, H8, A0, A1 (log read), A2** — see their own `[x]` notes below.
- **A1 (hardcoded path)** / `IMPROVEMENT_TASKS` A1 — hostapd is run via `PATH`
  (`Command::new("hostapd")`, `mana/mod.rs:520`) with a capability probe
  (`check_hostapd_karma_support`), not a hardcoded path.
- **A4** `connected_time` is the real station duration (`status.rs:494`), not
  `Utc::now()`.
- **D1** captured handshakes shown (consolidated "Captured Data", see A1 note).
- **D4** historical data shown when stopped — `StatusTab.tsx` `hasHistoricalData`.
- **D5** SSID auto-fill — see its `[x]` note.
- **D7 / D8 / D10 / A6** DHCP-to-AP interface linkage, interface IP assignment,
  client traffic capture, and NAT/forwarding — `components/NatCaptureSection.tsx`.
- **U2** attack wizard — `DeployWizardTab.tsx` (`IMPROVEMENT_TASKS` D14).

**Open and done in this pass (2026-12-04), each verifiable without hardware:**
- **H2** guard Karma + WPA3 (incompatible) — reject/warn in config generation.
- **H4** 5 GHz VHT (80 MHz width + center-freq segment + capabs).
- **A5** only write client history when the client set changed.
- **D3 / `IMPROVEMENT_TASKS` D26** surface active rogue-detection alerts on the
  Rogue AP page.
- **D6** tag interface suitability (in-use / monitor) in the config dropdown.

**Deferred — need real WiFi hardware + root + hostapd to validate, or are large
new subsystems (not in this pass):** D2 (log streaming), D9 (captive portal),
A3 (client history → SQLite), U1 (presets), U3 (sessions), U5 (toasts), U6
(mode in status bar), the hashcat pipeline and multi-device coordinated attacks.

---

## Section 1 — Hostapd Config Logic Issues (Agent)

### High Priority

- [ ] **H1 — WPA3/SAE config missing `sae_pwe` directive** `agent/src/web/mana.rs:270-280`
  `generate_mana_config()` sets `wpa_key_mgmt=SAE` and `ieee80211w=2` but omits `sae_pwe=2` (or 1). On modern hostapd (>= 2.10), this causes SAE negotiation failures on most clients. Without it, SAE may fall back to hunting-and-pecking only, which some newer clients reject.
  **Fix:** Add `sae_pwe=2\n` after `ieee80211w=2` for hash-to-element + H&P support.

- [x] **H2 — WPA3 with MANA/Karma is incompatible** `agent/src/web/mana.rs:290-317`
  **Done (2026-12-04):** `mana/config.rs::karma_wpa3_warning()` (pure, unit-tested) returns a warning when `karma_enabled && security==wpa3`; `mana/mod.rs` appends it to the start response's message. The AP still starts (not rejected), matching the "at least warn" guidance.
  When `karma_enabled=true` and `security=wpa3`, the config generates both `enable_mana=1` and `wpa_key_mgmt=SAE`. hostapd-mana's Karma attack only works on open or WPA-PSK networks — SAE handshake requires AP-specific PMK derivation so Karma cannot impersonate networks. This will silently fail.
  **Fix:** Frontend should warn user that Karma + WPA3 is unsupported. Agent should reject the combination or at least return a warning in the response.

- [ ] **H3 — `loud_mode` defaults to `true` when not sent** `agent/src/web/mana.rs:98`
  `let loud_mode = payload.loud_mode.unwrap_or(true);` — if the frontend doesn't send `loud_mode` (e.g., missing from form), loud mode silently activates. This is dangerous as it broadcasts every SSID the AP sees to the airspace.
  **Fix:** Default should be `false` to match the frontend's default (`loud_mode: false` at line 434 of `index.tsx`).

### Medium Priority

- [x] **H4 — No 802.11ac VHT settings for 5GHz** `agent/src/web/mana.rs:236-242`
  **Done (2026-12-04):** `mana/config.rs::vht_seg0_center_channel()` maps a control channel to its 80 MHz segment-0 center; the `channel>14` branch emits `ht_capab=[HT40+/-]`, `vht_capab=[SHORT-GI-80]`, `vht_oper_chwidth=1`, `vht_oper_centr_freq_seg0_idx=<center>` for known 80 MHz blocks, else keeps 20 MHz. Unit-tested. NOTE: the on-air effect (that the adapter honours VHT80) is unverified — no WiFi hardware in the build env.
  When `channel > 14`, the config sets `hw_mode=a` + `ieee80211ac=1` but omits the required VHT capability and operating channel width settings (`vht_oper_chwidth`, `vht_oper_centr_freq_seg0_idx`, `ht_capab`). Without these, the AP falls back to 20MHz legacy mode, severely limiting throughput and making the rogue AP suspicious to users.
  **Fix:** Calculate VHT center frequency from the selected channel and add proper VHT configuration.

- [ ] **H5 — Missing interface mode restoration on stop** `agent/src/web/mana.rs:336-371`
  `stop_mana_attack()` kills the process but doesn't restore the interface to monitor mode or managed mode. The interface stays in AP mode, breaking sniffer functionality until manual reset.
  **Fix:** After killing the process, run `iw dev <iface> set type monitor` (or managed) and bring the interface back up.

- [ ] **H6 — BSSID set via `ip link` before hostapd overwrites it** `agent/src/web/mana.rs:147-151`
  The code sets the custom BSSID via `ip link set <iface> address <bssid>` before launching hostapd-mana, but hostapd itself has a `bssid=` config directive (line 230-232 of the same file). When both are present, hostapd's config takes precedence. When `bssid` is absent from config, hostapd reads the current interface MAC — so the `ip link` approach only works when the `bssid=` line is NOT in the config. Currently both are written.
  **Fix:** Remove the `ip link set address` command; rely solely on the `bssid=` directive in the hostapd config.

- [x] **H7 — Status security always reported as "open"** `agent/src/web/mana.rs:1039-1063`
  In `get_mana_status()`, the parser was looking up `wpa_key_mgmt` in hostapd's `GET_CONFIG` reply. The reply key is actually `key_mgmt` (the `wpa_` prefix is the *config-file directive* name only); the runtime field never matched, so `security` always stayed at the default `"open"` for any non-open AP. Also misreported WPA3-SAE as "wpa2" because the SAE distinction was tied to that same lookup.
  **Done:** Look up `key_mgmt` first (with `wpa_key_mgmt` as a fallback for fork compatibility) and use case-insensitive `contains` matching for `EAP` / `SAE` / `PSK`, so SAE is detected before the PSK branch and combined-mode strings (`"WPA-PSK SAE"`) resolve correctly.

- [x] **H8 — `handshakes_captured` always 0; hostapd had no handshake-output directive** `agent/src/web/mana.rs:1762`, hostap fork
  `get_captured_data()` reads `${WORK_DIR}/mana_wpa.hccapx` (hashcat-22000 text) to count captured 4-way handshakes, but nothing ever wrote that file. The local hostapd-mana fork (`../hostap/`) only knew the karma directives `karma`, `karma_loud`, `karma_loud_interval`, `karma_ssid_list_file`, `karma_mac_acl_policy`, `karma_mac_file`, `karma_eap_cred_file` (per `hostapd/config_file.c`). The agent's `mana_credout` / `mana_eapsuccess` / `mana_eaptls` directives were silently dropped by the parser. EAP creds worked (via `karma_eap_cred_file`), but WPA-PSK M2 capture had no path to disk.
  **Done:** Patched the fork to add a `karma_wpaout=<file>` directive — added `char *karma_wpaout` to `hostapd_bss_config` (`src/ap/ap_config.h`, freed in `ap_config.c`), parsed in `hostapd/config_file.c` next to `karma_eap_cred_file`, copied through to `wpa_auth_config` (`src/ap/wpa_auth.h`, `wpa_auth_glue.c`). In `wpa_auth.c::wpa_receive` after a `PAIRWISE_2` (M2) is validated, append a hashcat-22000 line `WPA*02*<MIC>*<MAC_AP>*<MAC_CLIENT>*<ESSID>*<ANONCE>*<EAPOL>*00` with the MIC field of the EAPOL copy zeroed (per spec), guarded by `#ifdef CONFIG_KARMA`. Agent emits `karma_wpaout=${WORK_DIR}/mana_wpa.hccapx` in every generated hostapd config (`agent/src/web/mana.rs:662-668`, line 668 is the `push_str`) — harmless for open APs since no M2 is exchanged. Rebuild + redeploy: `make -C ../hostap/hostapd && sudo make -C ../hostap/hostapd install` (replaces `/usr/local/bin/hostapd`).

---

## Section 2 — Missing Data & Features in Dashboard

### High Priority

- [ ] **D1 — Captured handshakes not displayed** `wifi-analyzer-dashboard/src/pages/rogue-ap/index.tsx:894-906`
  The Status tab's "Captured Data" card only shows `credentials_captured` count. The agent returns rich handshake data (`handshakes[]` with BSSID, client MAC, SSID, message pair type) and `probed_ssids[]`, but none of this is displayed.
  **Fix:** Add a handshakes table showing BSSID, client MAC, SSID, and capture type (EAPOL/PMKID). Add a probed SSIDs list showing what networks clients are looking for (critical intel for evil twin targeting).

- [ ] **D2 — No log viewer / live output**
  The agent writes MANA activity to log files (`mana_outfile`, `ssids_*.log`) and captures credentials to `mana_creds.txt`, but there's no way to view these in the dashboard. Operators must SSH into the device to read logs.
  **Fix:** Add an API endpoint to stream/tail log files, and add a "Logs" tab or panel to the Rogue AP page showing real-time MANA output.

- [x] **D3 — No connection between Rogue AP and detected threats**
  **Done (2026-12-04):** `components/RogueApAlerts.tsx` — an "Active threats on this device" card at the top of the Status tab, using the shared `useAlerts(deviceId, true)` query (device-scoped, "…across all devices" in All). Priority types (evil_twin, karma_attack, beacon_flood, auth_flood) first (`alertDisplay.ts`, unit-tested); rows link to `/defense/alerts/:id`.
  The dashboard has a full rogue detection system (21 alert types, whitelist, config) under Defense > Configuration, but the Rogue AP page has no link to it. An operator running a rogue AP doesn't see if their own AP is triggering detections on other monitored devices — or more importantly, if competing rogue APs are detected.
  **Fix:** Add an "Alerts" panel or badge to the Rogue AP page showing relevant active alerts (especially `evil_twin`, `karma_attack`, `beacon_flood`) filtered to the current device/interface.

### Medium Priority

- [ ] **D4 — Status tab is empty when no attack is running**
  When no Rogue AP is active, the Status tab just says "Select an interface to view Rogue AP status" or "No Rogue AP running on {interface}". Historical data (past clients, past handshakes, past credentials) exists in the agent but isn't surfaced.
  **Fix:** Show historical session data: last run time, total clients seen historically, captured handshakes from previous sessions. The agent already returns `historical_clients` and `captured_data` even when stopped (lines 518-543 of `mana.rs`).

- [x] **D5 — No SSID auto-fill from selected AP**
  When selecting an AP from the dropdown in "Select from APs" mode, only the SSID is populated. The channel, security type, and BSSID of the target AP are not auto-filled, even though this data is available from `accessPoints`.
  **Fix:** When an AP is selected from the dropdown, auto-fill channel, security, and optionally BSSID to clone the target AP accurately.
  **Done:** Implemented in `ConfigTab.tsx` via the Target BSSID `AutoComplete` (auto-fills SSID, channel, security on select), and the same picker is now mirrored in `DeployWizardTab.tsx` so the Deploy section's Configure-AP step gets the same clone-from-scan behavior.

- [x] **D6 — No indication of which interface modes are suitable**
  **Done (2026-12-04):** both interface dropdowns in `ConfigTab.tsx` tag each option by suitability — `master` → "in use" (warning), `monitor` → "monitor", managed/unknown → untagged. Informational; options stay enabled.
  The interface dropdown shows all interfaces with their current mode (e.g., "wlan0 (master)"), but doesn't indicate which are suitable for AP mode. An interface already in "master" mode means hostapd is already running on it.
  **Fix:** Filter or tag interfaces by suitability. Warn if the selected interface is already in use (master/monitor mode).

- [ ] **D7 — DHCP interface not auto-linked to Rogue AP interface**
  The DHCP section has its own separate interface dropdown. The user must manually select the same interface they chose for the Rogue AP. This is error-prone.
  **Fix:** Auto-select the DHCP interface to match the Rogue AP interface. Optionally, offer a "Start AP + DHCP" combined action.

- [ ] **D8 — No IP address assignment for the AP interface**
  Before DHCP can work, the rogue AP interface needs an IP address assigned (e.g., `ip addr add 192.168.1.1/24 dev wlan0`). Neither the agent nor the dashboard handles this. The DHCP server will fail if the gateway IP isn't assigned to the interface.
  **Fix:** The agent's DHCP start handler should automatically assign the gateway IP to the interface if not already set.

### Low Priority

- [ ] **D9 — No captive portal configuration**
  "Capture Credentials" toggle exists but there's no captive portal setup — no template selection, no redirect URL configuration, no landing page preview. The toggle sets a flag but the actual credential capture mechanism isn't wired up beyond the MANA credential output file.
  **Fix:** Phase 1: Add a portal template selector (login page, WiFi splash page, etc.). Phase 2: Integrate with a lightweight HTTP server (e.g., nodogsplash or a custom one) that redirects clients and captures form submissions.

- [ ] **D10 — No traffic monitoring / packet capture for rogue AP clients**
  Once clients connect to the rogue AP, there's no visibility into their traffic. No DNS queries, no HTTP requests, no packet capture option.
  **Fix:** Add optional tcpdump/tshark integration to capture traffic from rogue AP clients. Display DNS queries and HTTP requests in real-time.

---

## Section 3 — Agent API Gaps

### High Priority

- [x] **A0 — Removed dead `ap.rs` (`/api/attack/create_ap*`) module** `agent/src/web/ap.rs` (deleted)
  The `ap.rs` module shipped a parallel "create_ap" hostapd flow with four routes (`POST /create_ap`, `POST /create_ap/stop`, `GET /create_ap/status`, `GET /create_ap/{ssid}/clients`) but: (1) no frontend page or service ever called them; (2) the spawned hostapd was not registered with `attack_registry`, so it never appeared in `/api/attack/active`; (3) `stop_access_point` ran `pkill -x hostapd`, which would also kill any rogue-AP hostapd started via `mana.rs`; (4) the misnamed proxy `GET /api/rogue-ap/status` forwarded to `/attack/create_ap/status` — the wrong endpoint for actual rogue-AP state, which lives in `mana.rs::get_mana_status`.
  **Done:** Deleted `agent/src/web/ap.rs`, the four `pub use ap::*` lines in `web/mod.rs`, the four routes in `main.rs`, the orphaned `is_zombie_process` helper in `web/common.rs`, the four proxy routes in `wifi-analyzer-dashboard/server/proxy.ts` (`/attacks/create_ap`, `/attacks/create_ap/stop`, `/attacks/create_ap/:ssid/clients`, `/rogue-ap/status`), and the `'create_ap'` entry from `AttackType` / `AttackInfo` in `src/types/attack.ts`. Both `cargo check` and `tsc --noEmit` (frontend + server) pass clean.

- [x] **A1 — No endpoint to read MANA log files remotely** `agent/src/web/mana.rs`, `wifi-analyzer-dashboard/src/pages/rogue-ap/components/ClientsTab.tsx`
  `get_mana_logs()` previously only returned probed SSIDs and basic connected client info; the credential file (`mana_creds.txt`), WPA handshake file (`mana_wpa.hccapx`), and per-event SSID probe log were not streamable.
  **Done:** Expanded `GET /api/attack/mana/{interface}/logs` to return a `ManaLogsResponse` with: parsed handshakes from `mana_wpa.hccapx` (BSSID, client MAC, SSID, message-pair) plus file path/size; raw `mana_creds.txt` lines (capped at 1000, with `raw_credentials_truncated` flag); EAP credentials parsed from `karma_creds_<iface>.log`; and a structured `ssid_probe_log` (timestamp + spoofed SSID + client MAC) derived from the `karma_probe_resp` event log. Existing `probed_ssids` / `connected_clients` fields are preserved for back-compat. Also fixed a long-standing parser bug in `get_captured_data()`: the hccapx reader used `line.split('\t').nth(1)` but the hashcat-22000 hashline format is `*`-separated only — every existing capture silently parsed as zero handshakes. New parser splits on `*`, decodes `parts[1]` (`01`=PMKID, `02`=EAPOL, `03`=both), and dedupes by (bssid, client, ssid, type). Dashboard side: dropped the duplicate "Capture Summary" card from the Status tab and consolidated everything captured (clients, handshakes, EAP creds, raw `mana_creds.txt`, SSID probe-response timeline, probed-network cross-reference) into a single "Captured Data" tab with a six-stat header card and live auto-refresh while hostapd is alive. `cargo check` and frontend + server `tsc --noEmit` pass clean; verified via Playwright that the consolidated tab renders the SSID probe timeline pulled from the new endpoint.

- [x] **A2 — No endpoint to download captured handshake files** `agent/src/web/mana.rs`, `wifi-analyzer-dashboard/server/proxy.ts`, `wifi-analyzer-dashboard/src/services/attackApi.ts`, `.../components/ClientsTab.tsx`
  The agent captured WPA handshakes to `/tmp/agent_mana/mana_wpa.hccapx` but there was no download endpoint. Users could not retrieve the hashcat-22000 file for offline cracking.
  **Done:** Added `GET /api/attack/mana/{interface}/handshakes/download` returning the file as `application/octet-stream` with a forensic-friendly `Content-Disposition` filename. Optional `?bssid=...&client_mac=...` query parameters narrow the response to matching hashlines (case-insensitive, colon optional) and the filename echoes the filter so analysts can keep two downloads apart on disk. Dashboard side: stream-proxy route with `device_id` support, `downloadManaHandshakes()` service helper that triggers a hidden-anchor download, a "Download all" button on the WPA Handshakes card header, and a per-row download icon column. End-to-end verified via Playwright (whole file → 4-line `mana_wpa.hc22000`; per-row → `mana_wpa_5c628bfc7cfe_82ed66710d0e.hc22000`).

### Medium Priority

- [ ] **A3 — Client history stored in `/tmp/` — lost on reboot**
  `save_clients_to_history()` writes to `/tmp/agent_mana/clients_history_{interface}.json`. This is lost on reboot. All other persistent data (whitelist, alerts, detection config) is in SQLite.
  **Fix:** Store client history in the SQLite database alongside alerts and whitelist entries.

- [ ] **A4 — `connected_time` is always "now" instead of actual connection time** `agent/src/web/mana.rs:682`
  `get_detailed_clients()` sets `connected_time: Utc::now().to_rfc3339()` for every poll cycle. The actual connection time is lost — it should be tracked from first appearance.
  **Fix:** Track first-seen time in the client history. Only set `connected_time` when a client appears for the first time; preserve it on subsequent polls.

- [x] **A5 — No rate limiting on config file writes**
  **Done (2026-12-04):** `mana/status.rs::merge_client_history()` (pure, unit-tested) reports a `changed` flag; `save_clients_to_history` skips the serialize+write when nothing changed.
  Every call to `get_mana_status()` (polled every 5s) calls `save_clients_to_history()` which writes a JSON file. Under normal operation this is fine, but with many interfaces or aggressive polling it could cause I/O overhead.
  **Fix:** Only write history when the client set has actually changed (compare MACs before writing).

- [ ] **A6 — Missing `iptables` NAT/forwarding setup**
  For the rogue AP to provide internet access (making it more convincing), NAT masquerading and IP forwarding need to be enabled. The agent doesn't handle this.
  **Fix:** Add optional internet forwarding setup: `iptables -t nat -A POSTROUTING -o <wan_iface> -j MASQUERADE` + `echo 1 > /proc/sys/net/ipv4/ip_forward`. Clean up rules on stop.

---

## Section 4 — UX Improvements

- [ ] **U1 — Add a "Quick Start" preset system**
  Common attack profiles (Open Karma AP, WPA2 clone of target, Evil Twin + deauth) should be one-click presets. Currently the user must manually configure every parameter.

- [ ] **U2 — Add attack workflow / wizard**
  Guide the user through: Select target AP → Clone settings → Start Rogue AP → Start DHCP → Start deauth on target → Monitor clients. Currently these are all separate manual steps across different pages.

- [ ] **U3 — Add session concept**
  Group all data from a single rogue AP run into a "session": start time, end time, clients, handshakes, credentials, logs. Allow reviewing past sessions. Currently historical data is an unstructured flat list.

- [ ] **U4 — Combined Start/Stop button**
  "Start Rogue AP" should optionally also start DHCP, assign the interface IP, and enable forwarding — a single "Deploy" button that does all steps.

- [ ] **U5 — Real-time client notifications**
  WebSocket notifications for new client connections exist (`rogue_ap_client_connected`) but the UI only refreshes data silently. Add visible toast notifications or a client connection timeline showing when each client joined/left.

- [ ] **U6 — Interface mode indicator in status bar**
  The global status bar shows "Scanning: Disabled" and "Active Attacks: N" but doesn't show the current interface mode. When a Rogue AP is running, the interface is in AP mode and cannot be used for scanning — this should be clearly indicated.

---

## Implementation Priority Order

**Phase 1 — Critical Fixes** (hostapd correctness):
H1, H3, H5, H6, H7

**Phase 2 — Missing Data Display** (show data the agent already has):
D1, D4, D5, D7, A4

**Phase 3 — Usability** (streamline the workflow):
D8, U4, U2, D6, H2

**Phase 4 — New Features** (extend capabilities):
~~A1~~ (done), ~~A2~~ (done), D2, D3, D10, A6

**Phase 5 — Polish** (long-term improvements):
U1, U3, U5, U6, D9, A3, A5, H4

---

# Rogue AP — hostapd-fork Realignment Refactor (plan, 2026-11-30)

Goal: align the existing MANA/karma rogue-AP code to the directives and
control-socket commands the **installed** hostapd actually supports
(`/usr/local/bin/hostapd v2.12-devel …g3f9b7ae07+`, built from
the Karma fork, `third_party/hostapd-karma`). This is a *realignment*, not a
green-field build — karma config, EAP capture, the Unix-socket client, cert
management, and the dashboard tabs already exist and largely work.

Legend: `[ ]` pending · `[x]` done · `[~]` in progress · `[?]` blocked on decision

**Decision (2026-11-30, confirmed by user):** the Karma fork (`third_party/hostapd-karma`)
is the **only** hostapd fork — there is no mana-capable build anywhere. The
`mana_eapsuccess` / `mana_eaptls` / `mana_credout` directives in `config.rs` were
a typo/error introduced by an earlier session, never a real feature. Therefore
`wpa_sycophant` is removed end-to-end (RB1 / RB1-ui unblocked); it cannot be made
to work without writing new C and is out of scope.

## Evidence (verified in fork source, not assumed)

- Fork config parser (`hostap/hostapd/config_file.c`) knows only:
  `karma`, `karma_loud`, `karma_loud_interval`, `karma_ssid_list_file`,
  `karma_mac_acl_policy`, `karma_mac_file`, `karma_eap_cred_file`,
  `karma_wpaout`. There is **no** `mana_eapsuccess` / `mana_eaptls` /
  `mana_credout` anywhere on disk (checked `hostap/`, `hostapd.zip`, and a
  full home-directory grep — the strings survive only in old `.copilot`
  session backups).
- Unknown directive is **fatal**: `config_file.c:5008` final `else` →
  `return 1`; caller `:5097` → `hostapd_config_free(conf); return NULL`.
  So emitting `mana_*` makes hostapd abort on launch (confirmed, not silent).
- Fork control socket (`hostapd/ctrl_iface.c`): `KARMA_STATUS` emits
  `karma_enabled / karma_loud / karma_loud_interval / karma_ssid_count /
  num_sta` (+ optional `karma_eap_cred_file`). `KARMA_RELOAD_SSIDS` exists.
  ACL subcommands are `ACCEPT_ACL ADD_MAC|DEL_MAC|SHOW|CLEAR` (and DENY_ACL).
  `POLL_STA <mac>` and `STOP_AP` exist. There is **no** `ALL_STA`; only
  `STA-FIRST`/`STA-NEXT` (current code already uses these — keep).
- Event strings (`src/common/wpa_ctrl.h:446-450`) and the `[epoch] …`
  cred-file format (`src/eap_server/eap_server.c:2156`) match the Rust
  parsers in `hostapd_ctrl.rs` / `mana/eap.rs` exactly — no change needed.

## Confirmed bugs against the installed binary

- **RB1 — `wpa_sycophant` crashes hostapd.** `mana/config.rs` emits
  `mana_eapsuccess/eaptls/credout` → fatal unknown-directive → AP never starts.
- **RB2 — ACL add/del is a no-op.** `hostapd_ctrl.rs` sends `ACCEPT_ACL ADD`/`DEL`;
  fork requires `ADD_MAC`/`DEL_MAC`. SHOW/CLEAR are fine.
- **RB3 — missing TODO socket commands.** `POLL_STA` and `STOP_AP` are not in
  the Rust client despite the fork supporting them.

## Plan

### Phase 0 — Safety net
- [x] RP0 Snapshot test for `generate_hostapd_config()` across open / WPA2 /
  WPA3 / WPA-EAP / karma-loud, so the directive refactor can't silently regress.

### Phase 1 — Agent config generation (`mana/config.rs`)
- [x] RB1 Remove the `wpa_sycophant` block + drop `wpa_sycophant` from
  `ManaRequest`. *(Unblocked: installed fork is the only target; the `mana_*`
  directives were an erroneous guess. The legacy `mana_creds.txt` readers in
  `status.rs`/`logs.rs` are KEPT — harmless (file simply never written now,
  counts stay 0); removing them would churn the response contract + dashboard
  for no gain.)*
- [x] RP1a Keep `karma_wpaout` and the EAP block; keep `private_key_passwd=`
  empty (our certs are `openssl -nodes`).
- [ ] RP1b (optional) bump generated DH to 3072-bit in `certs.rs` to match the
  reference config example.

### Phase 2 — Socket control layer (`web/hostapd_ctrl.rs`)
- [x] RB2 Map ACL `ADD`→`ADD_MAC`, `DEL`→`DEL_MAC` in `accept_acl`/`deny_acl`.
- [x] RB3a Add `poll_sta(mac)` → `POLL_STA <mac>`.
- [x] RB3b Add `stop_ap()` → `STOP_AP`.
- [x] RP2a Parse `karma_ssid_count` into `KarmaStatus`.
- [x] RP2b Remove `[DIAG]` tracing noise + the stale commented dev-path line
  (`mana/mod.rs:407`).

### Phase 3 — Agent handlers + routes (`mana/mod.rs`, `main.rs`)
- [x] RB3c Handlers `poll_client` + `stop_ap`, routes
  `POST /api/attack/mana/poll` and `/api/attack/mana/stop-ap`.
- [~] RP3 Surface `karma_ssid_count` in `ManaStatusResponse` (done). `wps_status`
  left out of the status poll on purpose — it has its own on-demand endpoint
  (`GET …/wps/status`), and fetching it every 3 s adds socket round-trips for
  data only relevant mid-WPS. Deferred unless a UI need appears.

### Phase 4 — Dashboard (`src/pages/rogue-ap/*`, `types/attack.ts`, `services/attackApi.ts`)
- [x] RB1-ui Remove the WPA Sycophant toggle (`ConfigTab.tsx:262`), its constant
  (`TOOLTIP_WPA_SYCOPHANT`), and the `wpa_sycophant` type field. *(Unblocked.)*
- [x] RB3-ui Add Poll (per-client, `ClientsTab`) + Stop AP (`StatusTab`) buttons
  and the `attackApi` calls.
- [x] RP4 Show `karma_ssid_count` / broadcast count in `StatusTab`.

### Phase 5 — Verify + document
- [x] RP5a `cargo fmt` / `clippy -D warnings` / `cargo test`; dashboard
  `tsc --noEmit` (front + server) / `npm test`.
- [ ] RP5b Live smoke test on the real binary: karma-loud + EAP starts without a
  config-parse exit; ACL add works; poll; stop-ap.
- [~] RP5c Update this roadmap + per-dir `CLAUDE.md`.

### Deferred (per "previous specification" scope steer)
- Karma per-MAC allow/deny via `karma_mac_acl_policy` + `karma_mac_file`
  (supported by the fork, not requested) — future pass.
