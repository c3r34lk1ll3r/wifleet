# Additional WiFi Attack Detection Types

## Currently Implemented (17 types)

| # | Attack | Detection Method | Severity | Configurable |
|---|--------|-----------------|----------|-------------|
| 1 | Evil Twin | Unknown BSSID claiming whitelisted SSID | HIGH | Toggle |
| 2 | Downgrade Attack | Security level lower than expected | HIGH | Toggle |
| 3 | Suspicious Channel | Channel mismatch from whitelist | MEDIUM | Toggle |
| 4 | Unknown SSID | SSID not in whitelist | LOW | Toggle |
| 5 | Karma/MANA Attack | Single BSSID responding to multiple SSIDs | HIGH | Toggle |
| 6 | Deauth Flood | Rapid deauth frames to same target | HIGH | Toggle + threshold/window |
| 7 | Beacon Flood | Global new-AP rate exceeds threshold; blocks insertion and purges single-beacon fakes | HIGH | Toggle + threshold/window |
| 8 | Auth Flood | Many auth frames to same target | HIGH | Toggle + threshold/window |
| 9 | WPS Brute-Force | Rapid WPS/EAP attempts to same AP | HIGH | Toggle |
| 10 | Disassociation Flood | Rapid disassoc frames targeting same BSSID (sliding window) | HIGH | Toggle + threshold/window |
| 11 | Probe Request Flood | Many probe requests from single source MAC in short window | MEDIUM | Toggle + threshold/window |
| 12 | SSID Spoofing (Homoglyph) | SSID visually similar to whitelisted SSID via Unicode normalization + Levenshtein distance (≥80% similarity) | HIGH | Toggle |
| 15 | Rapid BSSID Change | Same SSID appearing with many new BSSIDs in short window | HIGH | Toggle + threshold/window |
| 17 | Null Probe Response | AP sends probe responses with empty/null SSID — hidden network reconnaissance | LOW | Toggle + threshold/window |
| 20 | Association Flood | Many unique MACs send association requests to same AP in short window | HIGH | Toggle + threshold/window |
| 22 | RTS/CTS Abuse | Excessive RTS or spoofed CTS frames from single source — channel reservation DoS | MEDIUM | Toggle + threshold/window |
| 16 | PMKID Attack | Repeated EAPOL M1 with PMKID without handshake completion — PMKID harvesting | HIGH | Toggle + threshold/window |

### Implementation Details

**#10 Disassociation Flood** — `track_disassoc_frame()` in `rogue.rs`. Sliding window per target BSSID. Code is ready but currently unused (`#[allow(dead_code)]`) because libwifi 0.4.6 does not expose a disassociation frame type in its parser. Will activate when libwifi adds support or when manual frame subtype parsing is added.

**#11 Probe Request Flood** — `track_probe_request_flood()` in `rogue.rs`, called from `parsing_probe_request()`. Tracks per-source-MAC probe count in a sliding window. Configurable threshold (default: 50) and window (default: 10s).

**#12 SSID Spoofing (Homoglyph)** — `check_ssid_spoofing()` in `rogue.rs`, called from `check_for_rogue_ap()` when an SSID is not in the whitelist. Three-layer detection:
1. **Homoglyph normalization** — Replaces Cyrillic→Latin lookalikes (а→a, о→o, с→c, р→p, е→e, х→x, і→i, ѕ→s, у→y) and other visual confusables with ASCII equivalents.
2. **Post-normalization exact match** — If normalized forms match case-insensitively, similarity = 95% (pure homoglyph attack).
3. **Levenshtein distance** — For near-misses, computes edit distance on normalized lowercase strings. Similarity = `1 - (distance / max_length)`.
Alerts fire at ≥80% similarity. Requires a populated whitelist to compare against.

**#15 Rapid BSSID Change** — `track_bssid_for_ssid()` in `rogue.rs`, called from `parsing_beacon()`. Tracks unique BSSIDs per SSID in a sliding window. Configurable threshold (default: 5 BSSIDs) and window (default: 30s). Detects automated evil twin rotation or targeted beacon floods using real SSID names.

**#7 Beacon Flood (redesigned)** — Detects mdk4-style attacks where each fake beacon uses a different random BSSID. Global new-AP rate tracking instead of per-BSSID. Features:
- **30-second grace period** after sniffer start to prevent false positives during initial AP discovery in dense environments.
- **Track-before-insert** — `track_new_ap_for_flood()` is called before station insertion; if flood is active, the station is never stored.
- **Smart purge** — On first detection, purges APs with `beacon_count == 1` (likely fakes), preserving APs that accumulated multiple beacons (likely real).
- **Self-healing** — When flood entries age out of the window (attack stopped), flood mode deactivates automatically. Rejected APs do not feed back into the tracker, preventing self-reinforcing false positives.
- **Side-attack prevention** — Rogue AP detection (evil twin, SSID spoofing, etc.) still runs on every beacon even when insertion is blocked, so an attacker cannot use a beacon flood to mask other attacks.

**#17 Null Probe Response** — `track_null_probe_response()` in `rogue.rs`, called from `parsing_probe_response()`. A normal probe response always contains the real SSID — an empty one is abnormal. Detection checks the raw SSID field for all evasion variants:
- `None` (missing SSID IE entirely)
- Empty string (zero-length)
- Null bytes only (`\0\0\0`)
- Whitespace-only (spaces, tabs)
- Non-printable/control characters only

Tracks per-BSSID count in a sliding window. Configurable threshold (default: 3) and window (default: 30s). Alert includes the destination MAC to show who was being probed.

**#20 Association Flood** — `track_assoc_request()` in `rogue.rs`, called from `parsing_assoc_request()`. Tracks per-target-BSSID the unique source MACs sending association requests in a sliding window. An association flood exhausts the AP's client association table, causing denial of service for legitimate clients. Uses a `HashSet` to count unique sources (not raw frame count) so repeated requests from the same MAC don't inflate the count. Configurable threshold (default: 15 unique MACs) and window (default: 10s).

**#22 RTS/CTS Abuse** — Two functions in `rogue.rs`, called from `sniffer.rs` where RTS/CTS frames are already parsed by libwifi:
- `track_rts_frame(source, destination)` — Tracks per-source-MAC RTS frame rate. An attacker sends rapid RTS frames to monopolize the channel via NAV (Network Allocation Vector). RTS frames have both source and destination MACs.
- `track_cts_frame(destination)` — Tracks per-destination-MAC CTS frame rate. A spoofed CTS flood forges CTS frames with a victim's MAC as destination, causing all stations in range to defer. CTS frames have no source field (only destination).

Both share a single toggle (`detect_rts_cts_abuse`) and threshold/window config (default: 100 frames in 5s). Both fire `rts_cts_abuse` alerts. The short default window (5s) and high threshold (100) reflect that RTS/CTS frames are common in normal operation — only extreme rates indicate abuse.

**#16 PMKID Attack** — Two functions in `rogue.rs`, called from `parsing_eapol()`:
- `track_pmkid_m1(ap_bssid, client_mac)` — Called when EAPOL Message 1 contains a non-zero PMKID. Records (client_mac, timestamp) per AP BSSID. When the count of unanswered M1s exceeds the threshold, fires a `pmkid_attack` alert.
- `clear_pmkid_m2(ap_bssid, client_mac)` — Called when EAPOL Message 2 is received. Removes the matching M1 entry from the tracker, since M2 means the client is completing a legitimate handshake.

The attack pattern: attacker triggers Auth→Assoc→M1(with PMKID)→disconnect, repeat. The AP includes the PMKID in M1's Key Data (RSN IE, OUI 00:0F:AC type 04). The attacker harvests this offline-crackable value without ever sending M2. The existing `extract_pmkid()` function already parses the PMKID from M1 Key Data, so detection hooks directly into the existing code.

Key design: tracks per-AP (not per-client) because the attacker's MAC may vary but the target AP is constant. M2 clears the most recent matching entry using `rposition` (last-in match). Configurable threshold (default: 3 unanswered M1s) and window (default: 60s).

No interaction with other detections:
- Auth flood (#8) counts unique sources per target — PMKID attack is typically single-source, won't trigger
- Assoc flood (#20) counts unique MACs — same single-source pattern
- WPS brute-force (#9) triggers on EAP-Packet/EAP-Start (type 0/1), not EAPOL-Key (type 3)
- Handshake capture continues to work normally — detection runs alongside without interference

## Proposed Additional Attack Types

### High Priority — Feasible with current packet capture

| # | Attack | Detection Method | Severity | Notes |
|---|--------|-----------------|----------|-------|
| 13 | **Signal Strength Anomaly** | BSSID matches whitelist but signal strength is significantly different from historical baseline | MEDIUM | A rogue AP physically closer or farther will have different RSSI. Requires tracking per-BSSID signal history (already stored in `signal_history`). |
| 14 | **AP Impersonation (Vendor Mismatch)** | BSSID matches expected OUI but vendor info in beacon IEs doesn't match known AP model | MEDIUM | If whitelist entry specifies expected vendor, compare against actual beacon vendor IE. |

### Medium Priority — Require additional parsing or heuristics

| # | Attack | Detection Method | Severity | Notes |
|---|--------|-----------------|----------|-------|
| 18 | **Client Isolation Bypass** | Detect data frames between clients that should be isolated (requires knowledge of network policy) | MEDIUM | Requires knowing which clients belong to same AP and whether isolation is expected. |
| 19 | **Fragmentation Attack** | Detect unusual fragmentation patterns in 802.11 frames | MEDIUM | FragAttacks-style; detect fragment sequences that don't follow normal patterns. |

### Lower Priority — Nice to have

| # | Attack | Detection Method | Severity | Notes |
|---|--------|-----------------|----------|-------|
| 21 | **Krack Replay** | Detect EAPOL key reinstallation patterns (repeated message 3 or group key message 1) | HIGH | Complex to implement correctly; requires tracking full 4-way handshake state machine. |
| 23 | **Power Save Attack** | Detect spoofed power-save poll frames attempting to intercept buffered frames | HIGH | Requires tracking client power-save state. |
| 24 | **Beacon Timing Anomaly** | Beacon interval doesn't match advertised interval (irregular timing) | LOW | Rogue APs using software-based beaconing may have timing jitter. |

## Recommendations for Next Implementation Phase

**Immediate wins** (can be added with minimal agent changes):
1. **Disassociation Flood activation** (#10) — Code exists, needs manual frame subtype parsing to bypass libwifi limitation

**High impact** (require moderate effort):
2. **Signal Strength Anomaly** (#13) — Already have RSSI data and signal_history per AP
3. **AP Impersonation (Vendor Mismatch)** (#14) — Whitelist already has BSSID, could add expected vendor field

These attack types cover the most common WiFi attack vectors encountered in real-world penetration testing and rogue AP deployments.
