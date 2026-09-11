# Multi-Device Support — Implementation Plan

## Goal

Allow one user to configure and use multiple simultaneous WiFi capture devices.
All data from multiple devices is aggregated, deduplicated, and presented as a single
unified view. The sniffing devices themselves are **never modified** — they continue to
expose their existing REST API exactly as today. The browser **never calls devices directly**;
it always calls the local Express server (port 3001), which fans out to each device,
merges results, and returns a single clean response.

---

## Architecture Before vs. After

### Before (current)

```
Browser → getSettingsWithFallback(userId) → one api_url
        → fetch(api_url + "/access-points")   ← direct call to device
        → single device responds
```

### After

```
Browser → fetch("/api/proxy/access-points")   ← always calls Express on :3001
        → Express reads devices[] from DB
        → Promise.allSettled([device1, device2, ...N])
        → merge + deduplicate
        → returns unified list
```

Device credentials (URLs, API keys) move **entirely to the server side**. The browser
only knows the local Express server exists; it never holds a device URL.

---

## New Data Model

### TypeScript interface (shared between server and frontend types)

```typescript
// A configured capture device belonging to a user
interface Device {
  id: number;
  user_id: number;
  name: string;          // user-assigned label, e.g. "Alfa Card - Attic"
  api_url: string;       // e.g. "http://192.168.1.100/api"
  api_key: string | null;
  enabled: boolean;      // soft-disable without deleting
  created_at: string;
}

// What the frontend receives (no api_key — never sent to browser)
interface DevicePublic {
  id: number;
  name: string;
  enabled: boolean;
  created_at: string;
  // status fields populated by the proxy health check:
  online: boolean;
  last_seen: string | null;
}
```

### Extended AP type (aggregated result carries device metadata)

```typescript
// Extends the existing AccessPoint type — extra field added by proxy
interface AccessPoint {
  // ... all existing fields unchanged ...
  _detected_by: number[];    // list of device IDs that saw this BSSID+channel
  _best_device_id: number;   // device with strongest signal → used for action routing
}
```

The `_detected_by` and `_best_device_id` fields are prefixed with `_` to make clear they
are aggregation metadata, not data from the device itself.

---

## Phase 1 — Database (server/database.ts)

### 1.1 New `devices` table

Add the following table definition inside the `db.exec(...)` block (alongside the
existing `users`, `user_profiles`, `sessions` tables):

```sql
CREATE TABLE IF NOT EXISTS devices (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL,
  name        TEXT NOT NULL,
  api_url     TEXT NOT NULL,
  api_key     TEXT,
  enabled     INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_devices_user_id ON devices(user_id);
```

### 1.2 Migration from `user_profiles` single device

When the server starts, if a `user_profiles` row has `device_ip` set AND that user has
zero rows in `devices`, automatically create one `devices` row from the existing profile
data. This ensures existing single-device users are not broken.

Migration logic (runs once at startup after table creation):

```typescript
// For each user_profile that has device_ip set:
const profiles = db.prepare(`
  SELECT up.user_id, up.device_ip, up.device_port, up.api_key
  FROM user_profiles up
  LEFT JOIN devices d ON d.user_id = up.user_id
  WHERE up.device_ip IS NOT NULL
  GROUP BY up.user_id
  HAVING COUNT(d.id) = 0
`).all();

for (const p of profiles) {
  const apiUrl = `http://${p.device_ip}:${p.device_port}/api`;
  db.prepare(`
    INSERT INTO devices (user_id, name, api_url, api_key)
    VALUES (?, 'Default Device', ?, ?)
  `).run(p.user_id, apiUrl, p.api_key);
}
```

### 1.3 New prepared statements

Add these to the `statements` object in `server/database.ts`:

```typescript
// Devices
listDevices:    db.prepare(`SELECT * FROM devices WHERE user_id = ? ORDER BY created_at`),
getDevice:      db.prepare(`SELECT * FROM devices WHERE id = ? AND user_id = ?`),
insertDevice:   db.prepare(`INSERT INTO devices (user_id, name, api_url, api_key, enabled) VALUES (?, ?, ?, ?, 1)`),
updateDevice:   db.prepare(`UPDATE devices SET name=?, api_url=?, api_key=?, enabled=? WHERE id=? AND user_id=?`),
deleteDevice:   db.prepare(`DELETE FROM devices WHERE id = ? AND user_id = ?`),
enabledDevices: db.prepare(`SELECT * FROM devices WHERE user_id = ? AND enabled = 1`),
```

### 1.4 New exported functions

```typescript
export const listDevices  = (userId: number): Device[]
export const getDevice    = (userId: number, deviceId: number): Device | null
export const createDevice = (userId: number, name: string, apiUrl: string, apiKey: string | null): Device
export const updateDevice = (userId: number, deviceId: number, data: Partial<Device>): Device
export const deleteDevice = (userId: number, deviceId: number): void
export const getEnabledDevices = (userId: number): Device[]
```

Validation inside `createDevice` / `updateDevice`:
- `name`: required, max 100 chars, sanitized
- `api_url`: required, must parse as a valid URL (use `new URL(...)`)
- `api_key`: optional, max 256 chars, sanitized

---

## Phase 2 — Backend: Device CRUD Routes (server/index.ts)

Add a new route group `/api/devices` protected by `authMiddleware`.
These routes let the frontend manage the list of configured devices.

```
GET    /api/devices          → list all devices for the authenticated user
                               (returns DevicePublic[], api_key NOT included)
POST   /api/devices          → create a new device
                               body: { name, api_url, api_key? }
GET    /api/devices/:id      → get one device (no api_key)
PUT    /api/devices/:id      → update name / api_url / api_key / enabled
DELETE /api/devices/:id      → delete device
GET    /api/devices/:id/ping → health-check: Express calls the device's /info endpoint
                               and returns { online: true/false, latency_ms: number }
```

The `/ping` endpoint is important for the settings UI so the user can test connectivity
before saving, without the frontend ever needing the device URL.

---

## Phase 3 — Backend: Proxy Routes (server/proxy.ts — new file)

This is the core of the multi-device feature. Create a new file `server/proxy.ts` that
contains all proxy routes. It is mounted in `server/index.ts` as:

```typescript
import proxyRouter from './proxy.js';
app.use('/api/proxy', authMiddleware, proxyRouter);
```

### 3.1 Helper: fan-out fetch

A reusable utility that calls the same relative path on all enabled devices in parallel
and returns per-device results (both successes and failures):

```typescript
interface DeviceResult<T> {
  device: Device;
  ok: boolean;
  data?: T;
  error?: string;
}

async function fanOut<T>(
  devices: Device[],
  path: string,           // e.g. "/access-points"
  options?: RequestInit   // for POST/PUT with body
): Promise<DeviceResult<T>[]>
```

Implementation:
1. `Promise.allSettled` over all enabled devices
2. For each device, build `device.api_url + path`, add `Authorization: Bearer api_key`
   header if `api_key` is set, fetch, parse JSON
3. Return array of `DeviceResult` — callers always get all results including failures

### 3.2 Data-read proxy endpoints

Each endpoint calls `fanOut`, then calls the appropriate merge function, then responds.

```
GET /api/proxy/info              → DeviceInfo per device (no merge, returns array)
GET /api/proxy/access-points     → merged AccessPoint[]
GET /api/proxy/clients           → merged Client[]
GET /api/proxy/probes            → merged Probe[]
GET /api/proxy/handshakes        → merged Handshake[]
GET /api/proxy/access-points/:bssid  → merged AccessPointDetail (signal history from all devices)
GET /api/proxy/clients/:mac      → merged ClientDetail
GET /api/proxy/rogue/alerts      → merged from all devices
GET /api/proxy/rogue/whitelist   → from first device (whitelist is global, not per-device)
GET /api/proxy/rogue/config      → from first device
GET /api/proxy/rogue/karma       → merged from all devices
```

### 3.3 Command/action proxy endpoints

These are **routed to a specific device**, not fanned out. The target device is resolved
using the `_best_device_id` field stored in the aggregated result (see Phase 3.4).

The frontend sends the target `device_id` in the request body or query string:

```
POST /api/proxy/scan/start           body: { device_id, ...scanConfig }
POST /api/proxy/scan/stop            body: { device_id, interface }
POST /api/proxy/channel              body: { device_id, ...channelConfig }
POST /api/proxy/hopping/start        body: { device_id, ...hoppingConfig }
POST /api/proxy/hopping/stop         body: { device_id, interface }
GET  /api/proxy/hopping/status?device_id=N
POST /api/proxy/attacks/deauth       body: { device_id, ...attackParams }
POST /api/proxy/attacks/beacon_flood body: { device_id, ...attackParams }
POST /api/proxy/attacks/auth_flood   body: { device_id, ...attackParams }
POST /api/proxy/attacks/jam          body: { device_id, ...attackParams }
POST /api/proxy/attacks/wps          body: { device_id, ...attackParams }
POST /api/proxy/attacks/stop         body: { device_id, pid }
GET  /api/proxy/attacks/active?device_id=N  (or all if no device_id)
POST /api/proxy/rogue/alerts/:id/dismiss  body: { device_id }
POST /api/proxy/rogue/alerts/clear        body: { device_id }
PUT  /api/proxy/rogue/config              body: { device_id, ...config }
POST /api/proxy/rogue/whitelist           body: { device_id, ...entry }  ← routes to first device
DELETE /api/proxy/rogue/whitelist/:id     body: { device_id }
POST /api/proxy/rogue-ap/start            body: { device_id, ...params }
POST /api/proxy/rogue-ap/stop             body: { device_id }
GET  /api/proxy/rogue-ap/status?device_id=N
```

Action routing logic inside each command handler:

```typescript
const { device_id, ...rest } = req.body;
const device = getDevice(req.user.id, device_id);
if (!device || !device.enabled) {
  return res.status(404).json({ error: 'Device not found or disabled' });
}
// forward request to device
const response = await fetch(`${device.api_url}/scan/start`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(device.api_key ? { Authorization: `Bearer ${device.api_key}` } : {}) },
  body: JSON.stringify(rest),
});
const data = await response.json();
res.json(data);
```

### 3.4 Aggregation & deduplication (server-side merge functions)

These pure functions live in `server/proxy.ts` (or a separate `server/aggregate.ts`).

#### Access Points

Primary key: **(bssid, channel)** — same BSSID on different channels is a legitimate
separate entry (dual-band AP on 2.4 GHz + 5 GHz).

```typescript
function mergeAccessPoints(results: DeviceResult<AccessPointsResponse>[]): AccessPoint[] {
  const map = new Map<string, AccessPoint & { _detected_by: number[]; _best_device_id: number }>();

  for (const result of results) {
    if (!result.ok || !result.data) continue;
    for (const ap of result.data.access_points) {
      const key = `${ap.bssid}::${ap.channel}`;
      const existing = map.get(key);
      if (!existing) {
        map.set(key, {
          ...ap,
          _detected_by: [result.device.id],
          _best_device_id: result.device.id,
        });
      } else {
        // Keep the record with the strongest signal
        existing._detected_by.push(result.device.id);
        if (ap.signal_strength > existing.signal_strength) {
          Object.assign(existing, ap); // update all fields from better source
          existing._best_device_id = result.device.id;
          // restore metadata that Object.assign may have overwritten:
          existing._detected_by = [...existing._detected_by]; // already updated above
        }
      }
    }
  }

  return Array.from(map.values());
}
```

#### Clients

Primary key: **mac_address** (a client MAC is globally unique).

Same merge strategy: keep the entry with the strongest signal; record all device IDs.

#### Probes

Primary key: **(client_mac, ssid, timestamp rounded to 1 second)** — probes are high-volume
events and may genuinely arrive from multiple devices within a short window. Round timestamps
to the nearest second for deduplication.

Alternative simpler approach: deduplicate by **(client_mac, ssid)** keeping the most recent
timestamp — acceptable for a dashboard context.

#### Handshakes

Primary key: **id** (server-assigned by each device — these may collide across devices).
Better deduplication key: **(client_mac, ap_mac, timestamp rounded to 5 seconds)**.
A real 4-way handshake captured by two devices within 5 seconds is the same event.

#### Rogue Alerts

Primary key: **id** if devices share a backend (unlikely); more safely: **(bssid, alert_type,
timestamp rounded to 10 seconds)**.

#### AP Detail (signal history)

When multiple devices have data for the same BSSID, merge `signal_history` arrays (append
from all devices, tag each entry with `device_id` for display, sort by timestamp).
Connected clients: deduplicate by `mac_address`.

---

## Phase 4 — Frontend Service Layer

### 4.1 Remove client-side device resolution

The files `src/services/database.ts`, `src/services/apiService.ts`,
`src/services/attackApi.ts`, and `src/services/rogueDetectionApi.ts` all currently call
`getSettingsWithFallback(userId)` to get the device URL, then call the device directly.

After this change:
- `getSettingsWithFallback` is no longer needed by these service files
- All `fetch(...)` calls to device endpoints change to `fetch(/api/proxy/...)` with the
  session token in the Authorization header — exactly like calls to `localhost:3001/api/auth/*`
  already work today

**`src/services/apiService.ts` — every function changes from:**
```typescript
const settings = await getSettingsWithFallback(userId);
const apiUrl = `${settings.api_url}/access-points`;
const response = await fetch(apiUrl, { headers: { Authorization: `Bearer ${settings.api_key}` } });
```

**To:**
```typescript
// No userId, no device URL, no api_key needed
const token = localStorage.getItem('auth_token');
const response = await fetch('/api/proxy/access-points', {
  headers: { Authorization: `Bearer ${token}` }
});
```

The `userId` parameter can be removed from all service functions since the Express server
identifies the user from the session token.

**Files to update:**
- `src/services/apiService.ts` — all ~15 exported functions
- `src/services/attackApi.ts` — all ~7 exported functions
- `src/services/rogueDetectionApi.ts` — all ~9 exported functions

### 4.2 New device management service

Create `src/services/deviceApi.ts`:

```typescript
export const listDevices  = (): Promise<DevicePublic[]>
export const createDevice = (name: string, apiUrl: string, apiKey?: string): Promise<DevicePublic>
export const updateDevice = (id: number, data: Partial<DevicePublic & { api_url: string; api_key: string }>): Promise<DevicePublic>
export const deleteDevice = (id: number): Promise<void>
export const pingDevice   = (id: number): Promise<{ online: boolean; latency_ms: number }>
```

All functions call `localhost:3001/api/devices/*` with the session token.

### 4.3 Action routing — passing device_id

Since aggregated AP/client objects now carry `_best_device_id`, action functions must
pass it to the proxy:

```typescript
// Example — startDeauthAttack before:
export const startDeauthAttack = async (userId: number, params: DeauthParams) => {
  // ...direct device call...
}

// After:
export const startDeauthAttack = async (params: DeauthParams & { device_id: number }) => {
  const token = localStorage.getItem('auth_token');
  return fetch('/api/proxy/attacks/deauth', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(params),   // device_id is included in params
  }).then(r => r.json());
}
```

All call sites in `src/pages/offensive-tools/index.tsx`, `src/pages/rogue-ap/index.tsx`,
and `src/pages/access-points/detail.tsx` must be updated to pass `device_id` from the
AP/client record they are acting on.

### 4.4 Client-side settings cache (`src/services/database.ts`)

`getSettingsWithFallback(userId)` is still used by the WebSocket context. After Phase 6,
it will be replaced by a call that returns a list of device WebSocket URLs. In the interim,
it can be kept for backwards compatibility but will be progressively unused.

---

## Phase 5 — Frontend UI Changes

### 5.1 Settings page (`src/pages/settings/index.tsx`)

Replace the single "Device API URL" / "API Key" input with a device management section:

- Table listing all configured devices (name, URL, enabled toggle, ping status, delete button)
- "Add Device" button → opens a modal/drawer with fields: Name, API URL, API Key (optional)
- "Test Connection" button per device → calls `/api/devices/:id/ping` and shows latency or error
- Edit button per row → opens the same modal pre-populated
- The existing user profile fields (display name, preferred band, etc.) remain unchanged

The `api_url` / `api_key` fields in `UserProfile` are still used internally for the migration
but the settings UI no longer exposes them directly.

### 5.2 Dashboard — Device Status card

The current card shows one device. Replace with:
- A row of device cards (one per configured device) each showing name, online/offline badge,
  hostname, IP, channel, scanning state
- The "Device Controls" card (scan/hop/channel) needs a device selector — a `<Select>` at the
  top of the card that lists enabled online devices. All control actions send the selected
  `device_id`.

### 5.3 Offensive Tools page (`src/pages/offensive-tools/index.tsx`)

The "Interface" select currently lists interfaces from a single device. With multi-device:
- Add a "Device" selector at the top (above the Tabs)
- The selected device determines which interfaces appear in each attack form
- The selected device's `id` is sent with every attack start/stop command

The `DeviceInfo` for each device is fetched separately via `GET /api/proxy/info`
which returns an array of per-device info objects.

### 5.4 AP table & detail (`src/pages/access-points/index.tsx`, `detail.tsx`)

- Add a "Seen by" column in the AP list showing a count badge (e.g. "2 devices") with a
  tooltip listing device names. This uses the `_detected_by` array.
- The "Add to Whitelist" button on detail.tsx needs to pass `device_id` (from `_best_device_id`)
  since whitelist is managed per-device.
- Signal history chart on detail.tsx can optionally color-code lines by source device.

### 5.5 Status Bar (`src/components/StatusBar.tsx`)

Currently polls one device. Update to poll all enabled devices and show an aggregate status
(e.g. "2/3 devices online").

---

## Phase 6 — WebSocket Multi-Connection (`src/contexts/WebSocketContext.tsx`)

Currently opens one WebSocket to one device URL. Must become a connection manager:

### New logic

1. On mount, fetch the list of enabled devices from `/api/devices`
2. Open one WebSocket per device (to `ws://{device_url}/ws/notifications`)
3. Tag every incoming event with the `device_id` of the connection it arrived on:
   ```typescript
   window.dispatchEvent(new CustomEvent('ws-notification', {
     detail: { ...notif, _device_id: device.id }
   }));
   ```
4. Reconnect logic runs independently per connection (each has its own timeout ref)
5. If a device is added/removed/enabled/disabled, the manager closes stale connections
   and opens new ones

### State changes

```typescript
// Before
const [connected, setConnected] = useState(false);

// After
const [deviceStatuses, setDeviceStatuses] = useState<Record<number, boolean>>({});
// connected = all devices connected, or at least one connected — expose both
```

---

## Migration Strategy (zero-downtime for existing users)

1. Server starts → creates `devices` table
2. Migration runs → for each `user_profiles` row with `device_ip`, inserts one `devices` row
   named "Default Device"
3. New proxy routes are registered alongside old `/api/settings` routes (both work)
4. Frontend is updated to call `/api/proxy/*` — at this point settings UI also changes
5. Once all frontends are updated, old `/api/settings` API endpoint can be deprecated
   (keep it for a while for safety, eventually remove)

The `user_profiles.device_ip` / `device_port` columns can be kept as historical data or
nulled out after migration; no DROP COLUMN needed.

---

## File-by-File Change Summary

| File | Change type | Summary |
|---|---|---|
| `server/database.ts` | Modify | Add `devices` table, migration, 6 new prepared statements, 5 new exported functions |
| `server/index.ts` | Modify | Import new db functions, add `/api/devices` CRUD routes |
| `server/proxy.ts` | **Create** | All proxy routes, `fanOut` helper, merge functions for each data type |
| `src/services/deviceApi.ts` | **Create** | Frontend calls to `/api/devices/*` |
| `src/services/apiService.ts` | Modify | Remove `userId` param, replace all fetch URLs with `/api/proxy/*` |
| `src/services/attackApi.ts` | Modify | Same as apiService.ts, add `device_id` to all action params |
| `src/services/rogueDetectionApi.ts` | Modify | Same as apiService.ts, add `device_id` to action params |
| `src/services/database.ts` | Modify | Remove `getSettingsWithFallback` (no longer needed by service layer) |
| `src/contexts/WebSocketContext.tsx` | Modify | Multi-connection manager, tag events with `device_id` |
| `src/pages/settings/index.tsx` | Modify | Replace single URL input with full device management CRUD UI |
| `src/pages/dashboard/index.tsx` | Modify | Multi-device status cards, device selector for controls |
| `src/pages/offensive-tools/index.tsx` | Modify | Add device selector, pass `device_id` to all attacks |
| `src/pages/rogue-ap/index.tsx` | Modify | Add device selector, pass `device_id` |
| `src/pages/access-points/index.tsx` | Modify | Add "seen by" column |
| `src/pages/access-points/detail.tsx` | Modify | Pass `device_id` on whitelist action, multi-device signal history |
| `src/pages/rogue-detection/index.tsx` | Modify | Pass `device_id` on whitelist/dismiss actions |
| `src/components/StatusBar.tsx` | Modify | Aggregate status across multiple devices |
| `src/types/accessPoint.ts` | Modify | Add `_detected_by`, `_best_device_id` to `AccessPoint` |
| `src/types/device.ts` | Modify | Add `Device`, `DevicePublic` interfaces |

---

## Recommended Implementation Order

The phases are ordered by dependency — each phase must be complete before the next starts.

1. **Phase 1** — `server/database.ts`: new table + migration + DB functions
2. **Phase 2** — `server/index.ts`: `/api/devices` CRUD routes + ping endpoint
   - At this point: test device management with curl/Postman before touching frontend
3. **Phase 3** — `server/proxy.ts`: proxy routes, read-only first (access-points, clients, probes, handshakes, device info)
   - Test aggregation output manually with multiple real or mocked devices
4. **Phase 3 continued** — add command/action proxy routes to `server/proxy.ts`
5. **Phase 4** — update `src/services/apiService.ts` to call `/api/proxy/*`
   - This is the switch-over point: from here the frontend no longer calls devices directly
6. **Phase 4 continued** — update `src/services/attackApi.ts` and `src/services/rogueDetectionApi.ts`
7. **Phase 5** — settings page device management UI + `src/services/deviceApi.ts`
8. **Phase 5 continued** — dashboard multi-device status, offensive tools device selector,
   AP "seen by" column, detail page updates
9. **Phase 6** — WebSocket multi-connection

---

## Key Invariants to Maintain Throughout

- **No device URL ever reaches the browser** after Phase 4 is complete
- **All proxy routes are behind `authMiddleware`** — never exposed without authentication
- **Partial device failure is non-fatal**: if 1 of 3 devices is offline, the other 2 still
  return data. The response should include a `_warnings` array listing offline device names.
- **BSSID + channel is the AP identity key**, not BSSID alone (dual-band APs)
- **The `_best_device_id` field drives all action routing** — the device with the strongest
  signal to an AP is the preferred one for injection/deauth/scan commands
- **`device_id` is always required for action (write) endpoints** on the proxy —
  never fan-out a write operation to all devices

---

## Estimated Effort Per Phase

| Phase | Estimated effort |
|---|---|
| 1 — DB | 2–3 hours |
| 2 — Device CRUD routes | 3–4 hours |
| 3 — Proxy routes + aggregation | 2–3 days |
| 4 — Frontend service layer | 1 day |
| 5 — Frontend UI | 2–3 days |
| 6 — WebSocket | 4–6 hours |
| Testing & edge cases | 1–2 days |
| **Total** | **~8–12 days** |

The largest single block of work is Phase 3 (proxy + aggregation), specifically writing
correct merge functions for each data type and handling partial failures gracefully.
