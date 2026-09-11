# Rogue AP Detection API

Base URL: `http://127.0.0.1:8080`

The rogue detection system passively monitors beacon and probe-response frames and compares them against a user-defined whitelist of legitimate APs. Alerts are stored in memory and pushed in real time over WebSocket.

---

## Alert types

| `alert_type`         | Severity | Trigger |
|----------------------|----------|---------|
| `evil_twin`          | high     | Same SSID seen from a BSSID not in the whitelist |
| `downgrade_attack`   | high     | Same SSID+BSSID but weaker security than expected |
| `suspicious_channel` | medium   | Same SSID+BSSID but on a different channel than expected |
| `unknown_ssid`       | low      | SSID not in whitelist (only when `alert_unknown_ssids=true`) |
| `karma_attack`       | high     | Single BSSID responded to ≥ N distinct SSIDs (Karma/MANA) |

Alerts are deduplicated: only one active (non-dismissed) alert per `(alert_type, ssid, bssid)` is kept.

---

## Whitelist

### `GET /api/rogue/whitelist`
List all whitelist entries.

**Response**
```json
{
  "entries": [
    {
      "id": "wl_a1b2c3d4",
      "ssid": "HomeNetwork",
      "bssid": "AA:BB:CC:DD:EE:FF",
      "security": "WPA2-PSK/CCMP",
      "channel": 6,
      "added_at": "2026-01-28T10:00:00Z",
      "notes": "Living room router"
    }
  ]
}
```

---

### `POST /api/rogue/whitelist`
Add a new whitelist entry.

**Request body**
```json
{
  "ssid": "HomeNetwork",
  "bssid": "AA:BB:CC:DD:EE:FF",
  "security": "WPA2-PSK/CCMP",
  "channel": 6,
  "notes": "Living room router"
}
```

| Field | Required | Notes |
|-------|----------|-------|
| `ssid` | yes | |
| `bssid` | no | Omit or leave empty to accept any BSSID (disables evil-twin detection for this SSID) |
| `security` | no | Omit to skip security downgrade check |
| `channel` | no | Omit to skip channel check |
| `notes` | no | Free-text label |

**Response** — the created entry (same shape as list above).

---

### `DELETE /api/rogue/whitelist/{id}`
Remove a whitelist entry by id.

**Response** — `204 No Content` on success, `404` if not found.

---

## Alerts

### `GET /api/rogue/alerts`
List all alerts.

**Query params**
- `?dismissed=false` — return only active (non-dismissed) alerts.

**Response**
```json
{
  "alerts": [
    {
      "id": "alert_f1e2d3c4",
      "alert_type": "evil_twin",
      "ssid": "HomeNetwork",
      "bssid": "DE:AD:BE:EF:00:01",
      "details": "BSSID DE:AD:BE:EF:00:01 is not a known legitimate AP for SSID 'HomeNetwork'. Known BSSIDs: AA:BB:CC:DD:EE:FF",
      "severity": "high",
      "timestamp": "2026-01-28T10:15:00Z",
      "dismissed": false
    }
  ],
  "total": 5,
  "active": 1
}
```

---

### `POST /api/rogue/alerts/{id}/dismiss`
Dismiss an alert. Dismissed alerts no longer count as active and are hidden by `?dismissed=false`. Detection will re-fire a new alert for the same combination after the dismissed one is cleared.

**Response** — `200 OK` on success, `404` if not found.

---

### `DELETE /api/rogue/alerts`
Clear all alerts (dismissed and active).

**Response** — `204 No Content`.

---

## Detection Config

### `GET /api/rogue/config`
Get the current detection configuration.

**Response**
```json
{
  "alert_unknown_ssids": false,
  "karma_threshold": 3
}
```

| Field | Default | Description |
|-------|---------|-------------|
| `alert_unknown_ssids` | `false` | When `true` and the whitelist is non-empty, any SSID not in the whitelist triggers a `unknown_ssid` alert |
| `karma_threshold` | `3` | Number of distinct SSIDs a single BSSID must respond to before a `karma_attack` alert fires |

---

### `POST /api/rogue/config`
Update the detection configuration. All fields are optional — only provided fields are changed.

**Request body**
```json
{
  "alert_unknown_ssids": true,
  "karma_threshold": 5
}
```

**Response** — the updated config object.

---

## Karma Tracker

### `GET /api/rogue/karma`
Inspect the raw table used for Karma/MANA detection: each BSSID mapped to the list of SSIDs it has been observed responding to via probe-response frames.

**Response**
```json
{
  "entries": {
    "DE:AD:BE:EF:00:01": ["HomeNetwork", "Starbucks", "ATT-WIFI-123"],
    "AA:BB:CC:DD:EE:FF": ["HomeNetwork"]
  }
}
```

---

## WebSocket

Connect to `ws://127.0.0.1:8080/api/ws/notifications` to receive real-time events for all notification types.

All messages are JSON with a `type` field as discriminator.

---

### `new_access_point`
Fired when a new AP is seen for the first time.
```json
{
  "type": "new_access_point",
  "ssid": "HomeNetwork",
  "bssid": "AA:BB:CC:DD:EE:FF",
  "channel": 6,
  "security": "WPA2-PSK/CCMP",
  "signal_strength": -55,
  "timestamp": "2026-01-28T10:00:00Z"
}
```

---

### `new_handshake`
Fired when an EAPOL handshake (full or partial) is captured.
```json
{
  "type": "new_handshake",
  "id": "hs_a1b2c3d4",
  "ssid": "HomeNetwork",
  "bssid": "AA:BB:CC:DD:EE:FF",
  "client_mac": "11:22:33:44:55:66",
  "message_pair": "M1M2M3M4",
  "capture_type": "full",
  "timestamp": "2026-01-28T10:05:00Z"
}
```

---

### `rogue_ap_client_connected`
Fired when a client connects to a rogue AP created by this tool.
```json
{
  "type": "rogue_ap_client_connected",
  "interface": "wlan1",
  "client_mac": "11:22:33:44:55:66",
  "signal_strength": -40,
  "timestamp": "2026-01-28T10:10:00Z"
}
```

---

### `rogue_alert_detected`
Fired when the passive detection engine identifies a suspicious AP.
```json
{
  "type": "rogue_alert_detected",
  "id": "alert_f1e2d3c4",
  "alert_type": "evil_twin",
  "ssid": "HomeNetwork",
  "bssid": "DE:AD:BE:EF:00:01",
  "details": "BSSID DE:AD:BE:EF:00:01 is not a known legitimate AP for SSID 'HomeNetwork'. Known BSSIDs: AA:BB:CC:DD:EE:FF",
  "severity": "high",
  "timestamp": "2026-01-28T10:15:00Z"
}
```
