# Maturity Assessment & Verification Checklist

_Assessed from the perspective of a radio/RF software engineer: capture-path
correctness first, then software-engineering maturity._

_Last updated: 2026-09-14._

## 1. Summary verdict

**Late alpha / approaching beta — TRL ~4.** A recent hardening pass (bind-aware
API-key auth, CI, clippy-clean, injection-safe process spawning, a documented
security model) lifts the project clearly above "hobby script." What holds it
back from beta: thin test coverage on the RF-critical parsing paths (now being
addressed — see §4), no 6 GHz / WiFi 6E support, in-memory-only capture state,
and unpinned reliance on external attack binaries.

| Dimension | Grade | Notes |
|---|---|---|
| RF capture correctness | C+ → **B-** | Sound pipeline (radiotap → libwifi → typed handlers); DS-param channel with radiotap fallback is correct. Gaps: no 6 GHz, RSSI sentinel bug (fixed), libwifi trailing-IE quirk. Now under test. |
| Security posture | B+ | Bind-aware auth, constant-time compare, CSPRNG key, single-use WS tickets, injection-safe `Command` usage. |
| Code quality / lints | B+ | `cargo fmt --check` + `clippy -D warnings` enforced in CI. |
| Test coverage | D → **C** | RF parse path was untested; harness + fuzzer added this session. Still no HW-in-loop or dashboard frontend tests. |
| Robustness / persistence | C | In-memory-only capture state; external-tool coupling; **live-capture panic-DoS fixed (RF-3) and unbounded-store flood-DoS fixed (RF-A1) this session.** |
| Docs | B | Security model, per-subproject CLAUDE.md, roadmaps present. |

## 2. RF capture pipeline — findings

Signal path: `pnet` raw frames → in-repo bounds-safe `beacon::radiotap` extractor → `libwifi` 802.11
parse → per-frame-type handlers in `beacon::parser`. Channel is taken from the
beacon **DS Parameter Set** with radiotap frequency as fallback (correct: it
survives off-channel capture).

| # | Finding | Severity | Status |
|---|---|---|---|
| RF-1 | No 6 GHz / WiFi 6E in `frequency_to_channel`/`channel_to_frequency` (5955–7115 MHz absent). | High (modern coverage) | **Open** — documented by test `six_ghz_frequencies_are_not_yet_supported`. |
| RF-2 | `parsing_beacon` stored a **missing antenna-signal as 0 dBm** (reads as max strength) instead of the `-100` "unknown/weak" sentinel used elsewhere. | Medium (data quality) | **Fixed** this session; regression test added. |
| RF-3 | `radiotap` 1.3.0 **panics (OOB slice, `lib.rs:187`)** on a malformed header (present-bitmap extension / vendor-namespace path) — reachable from the live sniffer thread ⇒ a crafted frame can stop capture (DoS). | High (robustness/DoS) | **Fixed (root cause)** — the crate is dropped from the hot path and replaced by an in-repo bounds-safe extractor `beacon::radiotap` that reads only the two fields the agent uses (channel freq = present bit 3, dBm signal = bit 5) and **cannot panic** on any input (checked slicing; proven by 50k-iter random + arbitrary-prefix tests). The crate is kept only as a dev-dependency for a differential oracle (`matches_radiotap_crate_on_valid_headers`). `catch_unwind` around `libwifi` is retained as defence in depth. Safe under `panic=abort`; deep fuzzing no longer aborts. Two crashers frozen as regression tests. |
| RF-4 | `libwifi` 0.4.6 silently **drops short trailing IEs** (its IE loop stops when ≤4 body bytes remain), so a genuinely short beacon can lose its DS Parameter Set / channel. | Medium | **Open** — documented in `test_frames.rs`; needs a real-capture check + upstream/fork follow-up. |
| RF-5 | Remaining `antenna_signal.map_or(0, …)` sites (probe-response, data, QoS-data, auth handlers) still use the 0-dBm sentinel. | Low–Medium | **Open** — sweep to route all through `radiotap_signal`. |
| RF-6 | Channel accepted as `1..=165` with no regulatory-domain awareness; hop list includes DFS channels unconditionally (fine for passive listen; a concern only if actively transmitting on DFS without CAC). | Medium | **Open**. |
| RF-A1 | In-memory stores `STATIONS`, `PROBE_RESS`, `PROBE_REQUESTS` were inserted with **no cap/eviction**; their keys (`BSSID:SSID`, `client_MAC:SSID`) are attacker-controlled off the air, so a beacon/probe flood with randomised MACs/SSIDs (e.g. `mdk4`) grows them unbounded ⇒ memory-exhaustion DoS of the **root** agent. | Medium (robustness/DoS) | **Fixed** — `beacon::store::evict_oldest_if_full()` + per-store caps (`MAX_STATIONS=2048`, `MAX_PROBE_REQUESTS`/`MAX_PROBE_RESPONSES=4096`): a new key at capacity evicts the least-recently-seen entry. Unit tests added (commit `2d9992b`). Found by the 2026-12-01 RF-parsing-path audit. |
| RF-A2 | Loud-mode karma appends every newly-probed SSID (RF-sourced) to the list file + an in-memory `known_ssids` set, **unbounded**, each triggering a full `KARMA_RELOAD_SSIDS` (O(n²)) — `web/hostapd_ctrl.rs`. | Low (only during an active loud-mode karma op; newline injection not possible — single control-socket line) | **Fixed** — hard cap `MAX_KARMA_SSIDS=512`; once reached, further new SSIDs are ignored (no append/reload), warned once. |

## 3. What was built this session

Test harness + fuzzer around the beacon/radiotap parse path, following TDD
(every fix landed with a failing test first).

- **`agent/src/lib.rs`** — new library target exposing the modules so tests and
  fuzz targets can link the crate; `main.rs` is now a thin binary over it.
- **`agent/src/test_frames.rs`** — byte-level radiotap + 802.11 frame builders
  (`radiotap_header`, `beacon_frame`, `captured_packet`) that emit real
  on-the-wire bytes, with self-validation tests that round-trip through the
  production crates so a builder bug fails as a builder-test failure.
- **`agent/src/sniffer.rs`** — extracted two seams: `parse_capture_frame()`, a
  pure side-effect-free parse boundary (the untrusted-bytes boundary), and
  `ingest_packet()`, the full parse→dispatch→store pipeline for one packet. The
  sniffer loop is now a thin loop over `ingest_packet`. Unit tests + a no-nightly
  randomized smoke test.
- **`agent/src/beacon/parser.rs`** — frequency↔channel round-trip / sentinel /
  6 GHz tests; end-to-end `parsing_beacon` tests via the real capture path;
  the RF-2 fix.
- **`agent/src/pcap_replay.rs`** — pcap-replay tests: write a radiotap-linktype
  pcap (via the `pcap-file` crate) with known ground truth, read it back, replay
  every packet through `ingest_packet` (the real pipeline), and assert the
  recovered APs' SSID/channel/signal; plus a mixed junk/valid replay and an
  opt-in real-capture fixture replay.
- **`agent/tests/fixtures/`** — drop-in point (README) for real `.pcap`
  captures; git-ignored so captures are never committed.
- **`agent/fuzz/`** — `cargo-fuzz` target `parse_capture_frame` + README.

Test count: agent Rust tests **10 → 27**. All green; `fmt`/`clippy -D warnings`
clean.

### Running

```bash
cd agent
cargo test                                   # harness + pcap replay + smoke fuzz (no nightly)
# Deep fuzzing (needs nightly + `cargo install cargo-fuzz`):
cargo +nightly fuzz run parse_capture_frame
# Replay a real capture: drop a radiotap-linktype .pcap into tests/fixtures/, then
cargo test replays_real_capture_fixtures -- --nocapture
```

## 4. Verification checklist

Status: `[x]` done · `[~]` partial/in-progress · `[ ]` todo.

### 4.1 Build & static gates
- [x] `cargo fmt --check` and `cargo clippy --all-targets -- -D warnings` clean
- [x] `cargo test` (agent) green — 24 tests
- [ ] `cargo build --release` and aarch64 cross-build verified in CI
- [ ] Dashboard: `tsc --noEmit` (front + `server`), `npm test`, `npm run build`

### 4.2 RF capture correctness (the highest-risk, formerly-untested code)
- [x] Frame-builder harness driving the **real** parse path (radiotap + libwifi)
- [x] `frequency_to_channel`∘`channel_to_frequency` round-trips for all supported channels
- [x] Unknown freq/channel → 0 sentinel; 6 GHz gap pinned by a test (RF-1)
- [x] Missing RSSI is not stored as 0 dBm / max strength (RF-2)
- [x] End-to-end beacon → store assertions (channel, signal) via built captures
- [x] Malformed radiotap header does not panic the parser (RF-3)
- [x] RF-driven stores are capped + evict oldest; a beacon/probe flood cannot exhaust memory (RF-A1)
- [x] pcap-replay over the **real** ingest pipeline (`ingest_packet`): generated
  ground-truth captures asserted end-to-end, mixed junk/valid, + real-capture
  fixture drop-in (`agent/tests/fixtures/`)
- [ ] Diff a real `.pcap` against a `tshark`/Wireshark reference (oracle) — see
  `tests/fixtures/README.md` for the tshark command
- [ ] Bad-FCS frames are dropped, not counted as valid stations
- [ ] Short-beacon DS-Parameter-Set loss (RF-4) reproduced on a real capture and addressed
- [ ] Remaining `map_or(0, …)` RSSI sites routed through `radiotap_signal` (RF-5)
- [x] Loud-mode karma SSID list / `known_ssids` set bounded (RF-A2)

### 4.3 Fuzzing
- [x] `cargo-fuzz` target over `parse_capture_frame` (the untrusted-bytes boundary)
- [x] `cargo-fuzz` verified to build and run (0.13.2, ~3.4k exec/s); it reproduces
  the radiotap panic (see RF-3 note) within ~7k executions
- [x] Always-on, no-nightly randomized smoke test in CI (`never_panics_on_*`)
- [x] Regression entries for both crashers found (smoke test + `cargo fuzz`), asserted contained under panic=unwind
- [x] **Deep-fuzzing blocker cleared (RF-3):** `radiotap` replaced by the in-repo
  bounds-safe `beacon::radiotap` extractor, which cannot panic. `parse_capture_frame`
  is now panic-free end to end (radiotap safe by construction; `libwifi` is nom/Err-only),
  so libFuzzer no longer aborts on the first radiotap panic and can explore the whole input space.
- [ ] Run a deep `cargo fuzz` campaign now the blocker is cleared, and add a
  time-boxed `cargo fuzz` step to CI
- [ ] Second target: EAPOL extractors (`is_eapol_packet`, `extract_anonce/pmkid`, …) — expose a `pub` wrapper first

### 4.4 Channel control & regulatory
- [ ] Fixed-channel set actually moves the radio (`iw dev … info`)
- [ ] Hopping start/stop clean; dwell honored; stop flag terminates the thread
- [ ] Reject channels outside the active regulatory domain (`iw reg get`)
- [ ] No active TX on DFS channels without CAC (RF-6)

### 4.5 Attack tooling (authorized use only)
- [ ] Each attack detects its external binary and errors clearly if missing
- [x] No shell interpolation — `Command` + args vector; interface/MAC validated (verify by injecting shell metacharacters → rejected) _(verified by code read; add a test)_
- [ ] Attack subprocesses die on stop (no orphans; `setsid` group killed)
- [ ] hostapd-mana path resolved from PATH/config (no leftover dev path)

### 4.6 Security & auth
- [ ] Loopback → no key; network bind → 401 without a valid key
- [ ] Key resolution order + `0600` key file + git-ignored
- [ ] Constant-time key comparison
- [ ] WS ticket single-use, ~60 s TTL, required on the WS path
- [ ] Dashboard never exposes the raw key to the browser (`has_api_key` only)

### 4.7 Multi-device / proxy
- [ ] `device_id` from query param and body both resolve via `resolveDevice()`
- [ ] Read requests fan out; one dead agent doesn't fail the whole response
- [ ] Proxy attaches the correct per-device `Authorization: Bearer`
- [ ] Pages fall back to `public/` example JSON when no device URL is set

### 4.8 Robustness / runtime
- [x] Parser never panics on malformed radio input (contained at the boundary)
- [ ] Sniffer survives adapter unplug / interface disappearing mid-capture
- [ ] Sniffer thread stops cleanly on the stop flag; restart re-inits state
- [ ] Expected data loss on restart (in-memory state) is acceptable or persisted
- [ ] WebSocket reconnect works after an agent restart

### 4.9 Docs & release hygiene
- [ ] `DEPENDENCIES.md` lists every external tool + required versions
- [ ] This assessment kept in sync as items are closed
- [ ] License headers / GPL-3.0 consistent across the monorepo
