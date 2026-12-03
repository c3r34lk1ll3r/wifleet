import { getErrorMessage } from './errors.js';
import { debugLog } from './logger.js';
/**
 * proxy.ts — Multi-device proxy router.
 *
 * Mounted at /api/proxy (with authMiddleware applied in index.ts).
 * Fans out read requests to all enabled devices, merges/deduplicates results.
 * Routes action/command requests to a specific device via device_id.
 *
 * Error-response convention (codified in P2.6):
 *   • 404 — device id is unknown, disabled, or no devices configured for the user.
 *           Shape: { error: string }
 *   • 502 — device exists but the upstream agent could not be reached or returned
 *           an error.  Shape: { error: string, _offline: true, ...optional graceful payload }
 *           Use `respondOffline()` to construct it consistently.
 *   • 4xx other — input validation problems (bad query params, malformed body).
 *           Shape: { error: string }
 */

import { Router, Request, Response } from 'express';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { getEnabledDevices, getDevice, Device } from './database.js';
import { readCertFiles } from './certs.js';
import {
  DeviceResult,
  extractDeviceId,
  stripDeviceId,
  buildWarnings,
  classifyLookup,
  scopeDevices,
  apKey,
  clientKey,
  probeKey,
  mergeStats,
  statsFromLists,
  type AgentStats,
} from './proxyHelpers.js';

const router = Router();

// [B8] Named timeout constants (milliseconds)
const PROXY_FANOUT_TIMEOUT_MS = 8000;
const PROXY_ACTION_TIMEOUT_MS = 10000;
const PROXY_DOWNLOAD_TIMEOUT_MS = 30000;

// [P2.6] Standard 502 builder for "device unreachable / agent error".
// `extra` lets callers attach a graceful fallback payload (e.g. `running: false`)
// so the UI can render a meaningful empty state instead of a hard error.
function respondOffline(res: Response, error: string, extra: Record<string, unknown> = {}) {
  res.status(502).json({ ...extra, error, _offline: true });
}

// [P3.3] Hard upper bound for any single download passing through the proxy.
// Anything larger and we 502 instead of buffering / streaming it. Pcap captures
// in practice rarely exceed a few hundred MB; pick 512 MB as a generous limit.
const PROXY_DOWNLOAD_MAX_BYTES = 512 * 1024 * 1024;

// [P3.3] Stream a fetch Response body straight to an Express Response. Avoids the
// `await r.arrayBuffer()` pattern that previously buffered the entire pcap/hccapx
// in memory — OOM risk on large captures. Returns true on success.
async function pipeFetchToResponse(r: globalThis.Response, res: Response): Promise<boolean> {
  const contentDisposition = r.headers.get('Content-Disposition');
  if (contentDisposition) res.setHeader('Content-Disposition', contentDisposition);
  res.setHeader('Content-Type', r.headers.get('Content-Type') ?? 'application/octet-stream');

  const contentLengthHeader = r.headers.get('Content-Length');
  if (contentLengthHeader) {
    const len = Number(contentLengthHeader);
    if (Number.isFinite(len) && len > PROXY_DOWNLOAD_MAX_BYTES) {
      respondOffline(res, `Download exceeds size cap (${len} > ${PROXY_DOWNLOAD_MAX_BYTES})`);
      return false;
    }
    res.setHeader('Content-Length', contentLengthHeader);
  }

  if (!r.body) {
    res.end();
    return true;
  }
  await pipeline(Readable.fromWeb(r.body as any), res);
  return true;
}

// ── Types ────────────────────────────────────────────────────────────────────

interface AuthenticatedRequest extends Request {
  user?: { id: number; email: string };
}


// ── Helper: fan-out fetch ─────────────────────────────────────────────────────

async function fanOut<T>(
  devices: Device[],
  path: string,
  options?: RequestInit
): Promise<DeviceResult<T>[]> {
  const results = await Promise.allSettled(
    devices.map(async (device): Promise<DeviceResult<T>> => {
      const url = device.api_url.endsWith('/')
        ? `${device.api_url}${path.startsWith('/') ? path.slice(1) : path}`
        : `${device.api_url}${path.startsWith('/') ? path : '/' + path}`;

      const headers: HeadersInit = {};
      if (device.api_key) {
        headers['Authorization'] = `Bearer ${device.api_key}`;
      }

      try {
        debugLog(`[proxy→device] GET ${url} (device: ${device.name})`);
        const r = await fetch(url, {
          ...options,
          headers: { ...headers, ...(options?.headers as Record<string, string> ?? {}) },
          signal: AbortSignal.timeout(PROXY_FANOUT_TIMEOUT_MS),
        });

        if (!r.ok) {
          debugLog(`[proxy←device] GET ${url} → ${r.status} ${r.statusText} (device: ${device.name})`);
          return { device, ok: false, status: r.status, error: `HTTP ${r.status} ${r.statusText}` };
        }

        const data = (await r.json()) as T;
        debugLog(`[proxy←device] GET ${url} → ${r.status} OK (device: ${device.name})`);
        return { device, ok: true, status: r.status, data };
      } catch (err: unknown) {
        debugLog(`[proxy←device] GET ${url} → ERROR: ${getErrorMessage(err, 'Connection failed')} (device: ${device.name})`);
        return { device, ok: false, error: getErrorMessage(err, 'Connection failed') };
      }
    })
  );

  // [P3.5] The inner async fn catches its own fetch/json errors, so a rejection
  // here can only come from something outside the try/catch (e.g. reading
  // `device.api_url` on a malformed Device row). Map back to the original device
  // by index, never `r.reason` — that was the audit's index-misalignment bug.
  return results.map((r, i) =>
    r.status === 'fulfilled'
      ? r.value
      : {
          device: devices[i]!,
          ok: false,
          error: (r.reason as Error)?.message ?? 'Unexpected error',
        },
  );
}

// [F5] Devices a fan-out read covers: the one named by ?device_id, or every
// enabled device. Sends 404 and returns null for an unknown / disabled id.
function readScope(req: AuthenticatedRequest, res: Response): Device[] | null {
  const scope = scopeDevices(extractDeviceId(req), getEnabledDevices(req.user!.id));
  if (scope === 'not_found') {
    res.status(404).json({ error: 'Device not found or disabled' });
    return null;
  }
  return scope;
}

// Helper: forward action to one specific device
async function forwardAction(
  device: Device,
  path: string,
  method: string,
  body: object
): Promise<{ ok: boolean; status: number; data: any }> {
  const url = device.api_url.endsWith('/')
    ? `${device.api_url}${path.startsWith('/') ? path.slice(1) : path}`
    : `${device.api_url}${path.startsWith('/') ? path : '/' + path}`;

  const headers: HeadersInit = {};
  // Only set Content-Type for requests that have a body
  if (method !== 'GET' && method !== 'HEAD') {
    headers['Content-Type'] = 'application/json';
  }
  if (device.api_key) {
    headers['Authorization'] = `Bearer ${device.api_key}`;
  }

  const bodyStr = method !== 'GET' ? JSON.stringify(body) : undefined;
  debugLog(`[proxy→device] ${method} ${url}${bodyStr ? ` body=${bodyStr}` : ''}`);
  try {
    const r = await fetch(url, {
      method,
      headers,
      body: bodyStr,
      signal: AbortSignal.timeout(PROXY_ACTION_TIMEOUT_MS),
    });

    const data = await r.json().catch(() => ({}));
    debugLog(`[proxy←device] ${method} ${url} → ${r.status} ${r.ok ? 'OK' : r.statusText} data=${JSON.stringify(data)}`);
    return { ok: r.ok, status: r.status, data };
  } catch (err: unknown) {
    debugLog(`[proxy←device] ${method} ${url} → ERROR: ${getErrorMessage(err, 'Connection failed')}`);
    return { ok: false, status: 502, data: { error: getErrorMessage(err, 'Connection failed') } };
  }
}

// ── Merge / deduplication functions ──────────────────────────────────────────

function mergeAccessPoints(results: DeviceResult<any>[]): any[] {
  const map = new Map<string, any>();

  for (const result of results) {
    if (!result.ok || !result.data) continue;
    const aps: any[] = Array.isArray(result.data)
      ? result.data
      : result.data.access_points ?? result.data.aps ?? [];

    for (const ap of aps) {
      const key = apKey(ap.bssid, ap.channel);
      const existing = map.get(key);
      if (!existing) {
        map.set(key, {
          ...ap,
          _detected_by: [result.device.id],
          _best_device_id: result.device.id,
        });
      } else {
        existing._detected_by.push(result.device.id);
        // Keep data from device with strongest signal
        if ((ap.signal_strength ?? ap.signal ?? -200) > (existing.signal_strength ?? existing.signal ?? -200)) {
          const detectedBy = existing._detected_by as number[];
          // Preserve non-empty array fields that may be empty in the stronger device
          const preservedArrays: Record<string, any> = {};
          for (const f of ['capabilities', 'extended_capabilities', 'ht_capabilities',
                           'vht_capabilities', 'he_capabilities', 'supported_rates']) {
            const cur = existing[f];
            const next = ap[f];
            if (Array.isArray(cur) && cur.length > 0 && (!Array.isArray(next) || next.length === 0)) {
              preservedArrays[f] = cur;
            }
          }
          // Same for key scalar fields
          for (const f of ['encryption_cipher', 'authentication_method', 'vendor',
                           'country_code', 'bandwidth', 'max_data_rate']) {
            if (existing[f] && !ap[f]) preservedArrays[f] = existing[f];
          }
          Object.assign(existing, ap, preservedArrays);
          existing._detected_by = detectedBy;
          existing._best_device_id = result.device.id;
        } else {
          // Weaker signal, but fill in any empty fields on the existing entry
          for (const f of ['capabilities', 'extended_capabilities', 'ht_capabilities',
                           'vht_capabilities', 'he_capabilities', 'supported_rates']) {
            const cur = existing[f];
            const next = ap[f];
            if ((!Array.isArray(cur) || cur.length === 0) && Array.isArray(next) && next.length > 0) {
              existing[f] = next;
            }
          }
          for (const f of ['encryption_cipher', 'authentication_method', 'vendor',
                           'country_code', 'bandwidth', 'max_data_rate']) {
            if (!existing[f] && ap[f]) existing[f] = ap[f];
          }
        }
      }
    }
  }

  return Array.from(map.values());
}

function mergeClients(results: DeviceResult<any>[]): any[] {
  const map = new Map<string, any>();

  for (const result of results) {
    if (!result.ok || !result.data) continue;
    const clients: any[] = Array.isArray(result.data)
      ? result.data
      : result.data.clients ?? [];

    for (const client of clients) {
      const key = clientKey(client.client_mac ?? client.mac_address ?? client.mac ?? '');
      if (!key) continue;
      const existing = map.get(key);
      if (!existing) {
        map.set(key, {
          ...client,
          _detected_by: [result.device.id],
          _best_device_id: result.device.id,
        });
      } else {
        existing._detected_by.push(result.device.id);
        // Keep strongest signal
        if ((client.signal_strength ?? client.signal ?? -200) > (existing.signal_strength ?? existing.signal ?? -200)) {
          existing.signal_strength = client.signal_strength ?? client.signal;
          existing._best_device_id = result.device.id;
          existing.vendor = client.vendor ?? existing.vendor;
          existing.randomized_mac = client.randomized_mac ?? existing.randomized_mac;
        }
        // Merge associated_aps arrays
        const existingAps = new Set((existing.associated_aps ?? []).map((a: string) => a.toLowerCase()));
        for (const ap of (client.associated_aps ?? [])) {
          if (!existingAps.has(ap.toLowerCase())) {
            existing.associated_aps = existing.associated_aps ?? [];
            existing.associated_aps.push(ap);
          }
        }
        // Keep latest last_seen
        if ((client.last_seen ?? '') > (existing.last_seen ?? '')) {
          existing.last_seen = client.last_seen;
        }
        // Keep earliest first_seen
        if (existing.first_seen && client.first_seen && client.first_seen < existing.first_seen) {
          existing.first_seen = client.first_seen;
        }
      }
    }
  }

  return Array.from(map.values());
}

function mergeProbes(results: DeviceResult<any>[]): any[] {
  const map = new Map<string, any>();

  for (const result of results) {
    if (!result.ok || !result.data) continue;
    const probes: any[] = Array.isArray(result.data)
      ? result.data
      : result.data.probes ?? [];

    for (const probe of probes) {
      const key = probeKey(probe.client_mac ?? probe.mac ?? '', probe.ssid);
      const existing = map.get(key);
      if (!existing) {
        map.set(key, { ...probe, _detected_by: [result.device.id] });
      } else {
        // [U1] Track every device that heard it (the Devices column).
        const detectedBy: number[] = existing._detected_by.includes(result.device.id)
          ? existing._detected_by
          : [...existing._detected_by, result.device.id];
        // Keep the most recent
        const existingTs = new Date(existing.timestamp ?? 0).getTime();
        const newTs = new Date(probe.timestamp ?? 0).getTime();
        map.set(key, { ...(newTs > existingTs ? probe : existing), _detected_by: detectedBy });
      }
    }
  }

  return Array.from(map.values());
}

function mergeHandshakes(results: DeviceResult<any>[]): any[] {
  const map = new Map<string, any>();

  for (const result of results) {
    if (!result.ok || !result.data) continue;
    const handshakes: any[] = Array.isArray(result.data)
      ? result.data
      : result.data.handshakes ?? [];

    for (const hs of handshakes) {
      const clientMac = (hs.client_mac ?? '').toLowerCase();
      const apMac = (hs.ap_mac ?? hs.bssid ?? '').toLowerCase();
      // Round timestamp to 5-second window for dedup
      const ts = Math.floor(new Date(hs.timestamp ?? 0).getTime() / 5000);
      const key = `${clientMac}::${apMac}::${ts}`;
      if (!map.has(key)) {
        map.set(key, { ...hs, _device_id: result.device.id });
      }
    }
  }

  return Array.from(map.values());
}

function mergeAlerts(results: DeviceResult<any>[]): any[] {
  const map = new Map<string, any>();

  for (const result of results) {
    if (!result.ok || !result.data) continue;
    const alerts: any[] = result.data.alerts ?? (Array.isArray(result.data) ? result.data : []);

    for (const alert of alerts) {
      const bssid = (alert.bssid ?? '').toLowerCase();
      const alertType = alert.alert_type ?? alert.type ?? '';
      const ts = Math.floor(new Date(alert.timestamp ?? 0).getTime() / 10000);
      const key = `${bssid}::${alertType}::${ts}`;
      if (!map.has(key)) {
        map.set(key, { ...alert });
      }
    }
  }

  return Array.from(map.values());
}

// [D29] Merge per-channel analysis responses from multiple devices.
// Each device sniffs its own slice of the air, so the same channel can appear
// on several devices with different AP counts. We sum counts and re-weight
// averages (signal, utilization, retry) by ap_count. Bandwidth and security
// mix counters are summed. Congestion score is re-averaged weighted by
// ap_count. Overlapping_channels is taken from the device with the most APs
// on that channel since it's deterministic per-channel anyway.
function mergeChannelAnalysis(results: DeviceResult<any>[]): {
  channels: any[];
  total_aps: number;
} {
  const map = new Map<number, any>();
  let total_aps = 0;

  for (const result of results) {
    if (!result.ok || !result.data) continue;
    const channels: any[] = result.data.channels ?? [];
    total_aps += result.data.total_aps ?? 0;

    for (const c of channels) {
      const key = c.channel as number;
      const existing = map.get(key);
      if (!existing) {
        map.set(key, {
          ...c,
          _detected_by: [result.device.id],
          // Keep running weighted sums to derive averages at the end.
          _signal_sum: (c.avg_signal ?? 0) * (c.ap_count ?? 0),
          _util_sum: (c.avg_utilization ?? 0) * (c.ap_count ?? 0),
          _retry_sum: (c.avg_retry_rate ?? 0) * (c.ap_count ?? 0),
          _cong_sum: (c.congestion_score ?? 0) * (c.ap_count ?? 0),
          _best_ap_count: c.ap_count ?? 0,
        });
      } else {
        existing._detected_by.push(result.device.id);
        existing.ap_count = (existing.ap_count ?? 0) + (c.ap_count ?? 0);
        existing.hidden_ap_count = (existing.hidden_ap_count ?? 0) + (c.hidden_ap_count ?? 0);
        existing.total_beacons = (existing.total_beacons ?? 0) + (c.total_beacons ?? 0);
        existing.total_data_packets = (existing.total_data_packets ?? 0) + (c.total_data_packets ?? 0);
        existing.total_management_packets =
          (existing.total_management_packets ?? 0) + (c.total_management_packets ?? 0);

        existing.max_signal = Math.max(existing.max_signal ?? -200, c.max_signal ?? -200);
        existing.min_signal = Math.min(existing.min_signal ?? 0, c.min_signal ?? 0);
        existing.max_utilization = Math.max(existing.max_utilization ?? 0, c.max_utilization ?? 0);

        existing._signal_sum += (c.avg_signal ?? 0) * (c.ap_count ?? 0);
        existing._util_sum += (c.avg_utilization ?? 0) * (c.ap_count ?? 0);
        existing._retry_sum += (c.avg_retry_rate ?? 0) * (c.ap_count ?? 0);
        existing._cong_sum += (c.congestion_score ?? 0) * (c.ap_count ?? 0);

        // Merge SSID lists (dedup, cap at 8)
        const ssidSet = new Set<string>([...(existing.ssids ?? []), ...(c.ssids ?? [])]);
        existing.ssids = Array.from(ssidSet).slice(0, 8);

        // Sum bandwidth_mix / security_mix buckets
        for (const k of ['bw20', 'bw40', 'bw80', 'bw160']) {
          existing.bandwidth_mix[k] = (existing.bandwidth_mix?.[k] ?? 0) + (c.bandwidth_mix?.[k] ?? 0);
        }
        for (const k of ['open', 'wep', 'wpa', 'wpa2', 'wpa3', 'wpa_enterprise', 'other']) {
          existing.security_mix[k] = (existing.security_mix?.[k] ?? 0) + (c.security_mix?.[k] ?? 0);
        }

        // Use overlap list from the device reporting the most APs on this channel
        if ((c.ap_count ?? 0) > (existing._best_ap_count ?? 0)) {
          existing.overlapping_channels = c.overlapping_channels ?? [];
          existing._best_ap_count = c.ap_count;
        }
      }
    }
  }

  // Finalise weighted averages and strip temporary fields.
  const out: any[] = [];
  for (const existing of map.values()) {
    const n = existing.ap_count || 1;
    existing.avg_signal = existing._signal_sum / n;
    existing.avg_utilization = existing._util_sum / n;
    existing.avg_retry_rate = existing._retry_sum / n;
    existing.congestion_score = existing._cong_sum / n;
    delete existing._signal_sum;
    delete existing._util_sum;
    delete existing._retry_sum;
    delete existing._cong_sum;
    delete existing._best_ap_count;
    out.push(existing);
  }
  out.sort((a, b) => a.channel - b.channel);
  return { channels: out, total_aps };
}

// ── Data-read proxy routes ────────────────────────────────────────────────────

// Mint a short-lived WebSocket ticket for one device. The browser can't send
// the Authorization header on a WS handshake, so it asks us (we hold the key)
// and we forward to the agent's Bearer-protected /auth/ws-ticket endpoint.
// `ticket: null` means the agent is loopback-bound and needs no auth.
router.get('/ws-ticket', async (req: AuthenticatedRequest, res: Response) => {
  const deviceId = extractDeviceId(req);
  if (!deviceId) {
    res.status(400).json({ error: 'device_id is required' });
    return;
  }
  const device = getDevice(req.user!.id, deviceId);
  if (!device || !device.enabled) {
    res.status(404).json({ error: 'Device not found or disabled' });
    return;
  }
  if (!device.api_key) {
    res.json({ ticket: null });
    return;
  }
  const result = await forwardAction(device, '/auth/ws-ticket', 'GET', {});
  res.status(result.ok ? 200 : result.status).json(result.data);
});

router.get('/info', async (req: AuthenticatedRequest, res: Response) => {
  const deviceIdParam = extractDeviceId(req);

  if (deviceIdParam) {
    // Single-device mode: return raw device info
    const device = getDevice(req.user!.id, deviceIdParam);
    if (!device || !device.enabled) {
      res.status(404).json({ error: 'Device not found or disabled' });
      return;
    }
    const result = await forwardAction(device, '/info', 'GET', {});
    res.status(result.ok ? 200 : result.status).json(result.data);
    return;
  }

  // Fan-out mode: aggregate all enabled devices
  const devices = getEnabledDevices(req.user!.id);
  if (devices.length === 0) {
    res.json({ devices: [], _warnings: ['No devices configured'] });
    return;
  }
  const results = await fanOut<any>(devices, '/info');
  const deviceInfos = results.map((r) => ({
    device_id: r.device.id,
    device_name: r.device.name,
    online: r.ok,
    ...(r.ok ? r.data : { error: r.error }),
  }));
  res.json({ devices: deviceInfos, _warnings: buildWarnings(results) });
});

router.get('/access-points', async (req: AuthenticatedRequest, res: Response) => {
  const devices = readScope(req, res);
  if (!devices) return;
  if (devices.length === 0) {
    res.json({ access_points: [], _warnings: ['No devices configured'] });
    return;
  }
  const results = await fanOut<any>(devices, '/ap');
  const merged = mergeAccessPoints(results);
  res.json({ access_points: merged, _warnings: buildWarnings(results) });
});

router.get('/access-points/:bssid', async (req: AuthenticatedRequest, res: Response) => {
  const devices = getEnabledDevices(req.user!.id);
  if (devices.length === 0) {
    res.status(404).json({ error: 'No devices configured' });
    return;
  }
  const bssid = encodeURIComponent(req.params.bssid as string);
  const results = await fanOut<any>(devices, `/ap/${bssid}`);
  const successful = results.filter((r) => r.ok && r.data?.access_point);
  const outcome = classifyLookup(results, (d: any) => !!d?.access_point);
  if (outcome === 'unreachable') {
    res.status(502).json({ error: 'No capture device could be reached', _warnings: buildWarnings(results) });
    return;
  }
  if (outcome === 'not_found') {
    res.status(404).json({ error: 'AP not found', _warnings: buildWarnings(results) });
    return;
  }
  // Collect signal history and connected clients from EVERY successful device in one pass.
  // Each signal entry is tagged with _device_id so the frontend can draw per-device lines.
  // Doing it in one pass avoids the chain-dependency bug where device[0] lacking signal_history
  // would silently prevent all other devices' histories from being included.
  const allSignalHistory: any[] = [];
  const clientsMap = new Map<string, any>();
  for (const r of successful) {
    for (const entry of (r.data.access_point?.signal_history ?? [])) {
      allSignalHistory.push({ ...entry, _device_id: r.device.id });
    }
    for (const client of (r.data.access_point?.connected_clients ?? [])) {
      const mac = (client.mac_address ?? client.mac ?? '').toLowerCase();
      if (mac && !clientsMap.has(mac)) clientsMap.set(mac, client);
    }
  }
  allSignalHistory.sort((a: any, b: any) =>
    new Date(a.timestamp ?? 0).getTime() - new Date(b.timestamp ?? 0).getTime()
  );

  // Sort by signal strength so the strongest-signal device becomes the base.
  successful.sort((a, b) => {
    const sigA = a.data.access_point?.signal_strength ?? -200;
    const sigB = b.data.access_point?.signal_strength ?? -200;
    return sigB - sigA;
  });

  const base: any = { ...successful[0].data };
  if (base.access_point) {
    // Merge array fields (capabilities, rates) from all devices — use the
    // first non-empty value found so capabilities aren't lost when the
    // strongest-signal device happens to have empty arrays.
    const arrayFields = [
      'capabilities', 'extended_capabilities', 'ht_capabilities',
      'vht_capabilities', 'he_capabilities', 'supported_rates',
    ];
    const mergedArrays: Record<string, any> = {};
    for (const field of arrayFields) {
      for (const r of successful) {
        const arr = r.data.access_point?.[field];
        if (Array.isArray(arr) && arr.length > 0) {
          mergedArrays[field] = arr;
          break;
        }
      }
    }

    // Also pick non-empty scalar fields that might be missing from the base
    const scalarFields = [
      'encryption_cipher', 'authentication_method', 'vendor',
      'country_code', 'bandwidth', 'max_data_rate',
    ];
    const mergedScalars: Record<string, any> = {};
    for (const field of scalarFields) {
      if (!base.access_point[field]) {
        for (const r of successful) {
          const val = r.data.access_point?.[field];
          if (val) {
            mergedScalars[field] = val;
            break;
          }
        }
      }
    }

    base.access_point = {
      ...base.access_point,
      ...mergedArrays,
      ...mergedScalars,
      signal_history: allSignalHistory,
      ...(clientsMap.size > 0 ? { connected_clients: [...clientsMap.values()] } : {}),
    };
  }
  res.json({ ...base, _best_device_id: successful[0].device.id, _detected_by: successful.map(r => r.device.id), _warnings: buildWarnings(results) });
});

// [D29] Spectrum analysis — fan out to every enabled device and merge
// per-channel stats. Supports ?device_id=N for single-device inspection.
router.get('/channels/analysis', async (req: AuthenticatedRequest, res: Response) => {
  const deviceIdParam = extractDeviceId(req);
  if (deviceIdParam) {
    const device = getDevice(req.user!.id, deviceIdParam);
    if (!device || !device.enabled) {
      res.status(404).json({ error: 'Device not found or disabled' });
      return;
    }
    const result = await forwardAction(device, '/channels/analysis', 'GET', {});
    res.status(result.ok ? 200 : result.status).json(result.data);
    return;
  }

  let devices = getEnabledDevices(req.user!.id);

  const deviceIdsParam = req.query.device_ids;
  if (typeof deviceIdsParam === 'string' && deviceIdsParam.trim()) {
    const wanted = new Set(
      deviceIdsParam
        .split(',')
        .map((s) => parseInt(s.trim(), 10))
        .filter((n) => Number.isFinite(n)),
    );
    if (wanted.size > 0) devices = devices.filter((d) => wanted.has(d.id));
  }

  if (devices.length === 0) {
    res.json({ channels: [], total_aps: 0, generated_at: new Date().toISOString(), _warnings: ['No devices configured'] });
    return;
  }
  const results = await fanOut<any>(devices, '/channels/analysis');
  const { channels, total_aps } = mergeChannelAnalysis(results);
  res.json({
    channels,
    total_aps,
    generated_at: new Date().toISOString(),
    _warnings: buildWarnings(results),
  });
});

router.get('/clients', async (req: AuthenticatedRequest, res: Response) => {
  const devices = readScope(req, res);
  if (!devices) return;
  if (devices.length === 0) {
    res.json({ clients: [], _warnings: ['No devices configured'] });
    return;
  }
  const results = await fanOut<any>(devices, '/client');
  const merged = mergeClients(results);
  res.json({ clients: merged, _warnings: buildWarnings(results) });
});

router.get('/clients/:mac', async (req: AuthenticatedRequest, res: Response) => {
  const allDevices = getEnabledDevices(req.user!.id);
  if (allDevices.length === 0) {
    res.status(404).json({ error: 'No devices configured' });
    return;
  }
  // If device_id is provided, query only that device; otherwise fan-out to all
  const deviceIdParam = extractDeviceId(req);
  const targets = deviceIdParam
    ? [getDevice(req.user!.id, deviceIdParam)].filter((d): d is Device => !!d && d.enabled)
    : allDevices;
  if (targets.length === 0) {
    res.status(404).json({ error: 'Device not found or disabled' });
    return;
  }
  const mac = encodeURIComponent(req.params.mac as string);
  const results = await fanOut<any>(targets, `/client/${mac}`);
  const successful = results.filter((r) => r.ok && r.data?.client);
  const outcome = classifyLookup(results, (d: any) => !!d?.client);
  if (outcome === 'unreachable') {
    res.status(502).json({ error: 'No capture device could be reached', _warnings: buildWarnings(results) });
    return;
  }
  if (outcome === 'not_found') {
    res.status(404).json({ error: 'Client not found', _warnings: buildWarnings(results) });
    return;
  }
  // Collect signal history from EVERY successful device in one pass (same pattern as AP detail).
  const allSignalHistory: any[] = [];
  for (const r of successful) {
    for (const entry of (r.data.client?.signal_history ?? [])) {
      allSignalHistory.push({ ...entry, _device_id: r.device.id });
    }
  }
  allSignalHistory.sort((a: any, b: any) =>
    new Date(a.timestamp ?? 0).getTime() - new Date(b.timestamp ?? 0).getTime()
  );

  // Sort successful by signal strength (strongest first)
  successful.sort((a, b) => {
    const sigA = a.data.client?.avg_signal_strength ?? -200;
    const sigB = b.data.client?.avg_signal_strength ?? -200;
    return sigB - sigA;
  });

  // Merge associated_aps from all devices (dedupe by bssid, sum data)
  const apsMap = new Map<string, any>();
  for (const r of successful) {
    for (const ap of (r.data.client?.associated_aps ?? [])) {
      const key = (ap.bssid ?? '').toLowerCase();
      if (!key) continue;
      const existing = apsMap.get(key);
      if (!existing) {
        apsMap.set(key, { ...ap });
      } else {
        existing.data_transmitted = (existing.data_transmitted ?? 0) + (ap.data_transmitted ?? 0);
        existing.data_received = (existing.data_received ?? 0) + (ap.data_received ?? 0);
        if ((ap.last_seen ?? '') > (existing.last_seen ?? '')) existing.last_seen = ap.last_seen;
        if (ap.first_seen && ap.first_seen < (existing.first_seen ?? ap.first_seen)) existing.first_seen = ap.first_seen;
        existing.total_duration = Math.max(existing.total_duration ?? 0, ap.total_duration ?? 0);
        if ((ap.avg_signal_strength ?? -200) > (existing.avg_signal_strength ?? -200)) {
          existing.avg_signal_strength = ap.avg_signal_strength;
        }
      }
    }
  }
  const mergedAps = [...apsMap.values()];

  // Sum total data across devices
  let totalTx = 0, totalRx = 0;
  for (const ap of mergedAps) { totalTx += ap.data_transmitted ?? 0; totalRx += ap.data_received ?? 0; }

  const base: any = { ...successful[0].data };
  if (base.client) {
    base.client = {
      ...base.client,
      signal_history: allSignalHistory,
      associated_aps: mergedAps,
      total_data_transmitted: totalTx,
      total_data_received: totalRx,
    };
  }
  res.json({ ...base, _best_device_id: successful[0].device.id, _detected_by: successful.map(r => r.device.id), _warnings: buildWarnings(results) });
});

router.get('/probes', async (req: AuthenticatedRequest, res: Response) => {
  const devices = readScope(req, res);
  if (!devices) return;
  if (devices.length === 0) {
    res.json({ probes: [], _warnings: ['No devices configured'] });
    return;
  }
  const results = await fanOut<any>(devices, '/probes');
  const merged = mergeProbes(results);
  res.json({ probes: merged, _warnings: buildWarnings(results) });
});

// [P2.1] Probe responses (raw beacon::Packet vector on the agent side). Agent
// route: GET /api/probe_res. Aggregates across all enabled devices, or scopes
// to a single one via ?device_id=N. No merging logic — entries are appended
// with a _device_id tag for downstream filtering.
router.get('/probe_res', async (req: AuthenticatedRequest, res: Response) => {
  const deviceIdParam = extractDeviceId(req);
  if (deviceIdParam) {
    const device = getDevice(req.user!.id, deviceIdParam);
    if (!device || !device.enabled) {
      res.status(404).json({ error: 'Device not found or disabled' });
      return;
    }
    const result = await forwardAction(device, '/probe_res', 'GET', {});
    res.status(result.status).json(result.data);
    return;
  }
  const devices = getEnabledDevices(req.user!.id);
  if (devices.length === 0) {
    res.json({ probe_responses: [], _warnings: ['No devices configured'] });
    return;
  }
  const results = await fanOut<any>(devices, '/probe_res');
  const all: any[] = [];
  for (const r of results) {
    if (!r.ok || !Array.isArray(r.data)) continue;
    for (const pkt of r.data) {
      all.push({ ...pkt, _device_id: r.device.id, _device_name: r.device.name });
    }
  }
  res.json({ probe_responses: all, _warnings: buildWarnings(results) });
});

router.get('/handshakes', async (req: AuthenticatedRequest, res: Response) => {
  const devices = readScope(req, res);
  if (!devices) return;
  if (devices.length === 0) {
    res.json({ handshakes: [], _warnings: ['No devices configured'] });
    return;
  }
  const results = await fanOut<any>(devices, '/handshakes');
  const merged = mergeHandshakes(results);
  res.json({ handshakes: merged, _warnings: buildWarnings(results) });
});

// Capture config (per-data-type gates: access_points / clients / handshakes)
// [F5] Counts for the dashboard, without the lists. Each agent answers
// GET /api/stats; across several devices the proxy also asks for the
// de-duplication keys so a client seen by two sensors counts once (as in the
// merged lists). Scoped by ?device_id like the list routes.
router.get('/stats', async (req: AuthenticatedRequest, res: Response) => {
  const devices = readScope(req, res);
  if (!devices) return;
  if (devices.length === 0) {
    res.json({ ...mergeStats([]), _warnings: ['No devices configured'] });
    return;
  }
  const keys = devices.length > 1 ? '?keys=true' : '';
  const results = await fanOut<AgentStats>(devices, `/stats${keys}`);
  // An agent older than /api/stats answers 404: count its lists instead.
  const filled = await Promise.all(
    results.map((r) => (!r.ok && r.status === 404 ? statsViaLists(r.device) : Promise.resolve(r))),
  );
  res.json({ ...mergeStats(filled), _warnings: buildWarnings(filled) });
});

// The fallback downloads five lists, so cache its result briefly: an old agent
// then costs what it did when the dashboard polled lists every 30 s, not that
// times three at the stats poll rate. Keyed by device id + URL (an edited
// device starts fresh).
const STATS_FALLBACK_TTL_MS = 25_000;
const statsFallbackCache = new Map<string, { at: number; result: DeviceResult<AgentStats> }>();

async function statsViaLists(device: Device): Promise<DeviceResult<AgentStats>> {
  const cacheKey = `${device.id}|${device.api_url}`;
  const hit = statsFallbackCache.get(cacheKey);
  if (hit && Date.now() - hit.at < STATS_FALLBACK_TTL_MS) return { ...hit.result, device };
  const result = await statsViaListsUncached(device);
  if (result.ok) statsFallbackCache.set(cacheKey, { at: Date.now(), result });
  else statsFallbackCache.delete(cacheKey);
  return result;
}

async function statsViaListsUncached(device: Device): Promise<DeviceResult<AgentStats>> {
  const paths = ['/ap', '/client', '/probes', '/handshakes', '/rogue/alerts'];
  const parts = await Promise.all(paths.map((p) => fanOut<any>([device], p).then((r) => r[0]!)));
  const failed = parts.find((p) => !p.ok);
  if (failed) return { device, ok: false, status: failed.status, error: failed.error };
  const [aps, clients, probes, handshakes, alerts] = parts.map((p) => p.data);
  return { device, ok: true, status: 200, data: statsFromLists({ aps, clients, probes, handshakes, alerts }) };
}

router.get('/capture/config', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const result = await forwardAction(device, '/capture/config', 'GET', {});
  res.status(result.status).json(result.data);
});

router.post('/capture/config', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const body = stripDeviceId(req.body);
  const result = await forwardAction(device, '/capture/config', 'POST', body);
  res.status(result.status).json(result.data);
});

router.get('/rogue/alerts', async (req: AuthenticatedRequest, res: Response) => {
  const devices = readScope(req, res);
  if (!devices) return;
  if (devices.length === 0) {
    res.json({ alerts: [], total: 0, active: 0, _warnings: ['No devices configured'] });
    return;
  }
  const qs = req.query.dismissed === 'false' ? '?dismissed=false' : '';
  const results = await fanOut<any>(devices, `/rogue/alerts${qs}`);
  const merged = mergeAlerts(results);
  const active = merged.filter((a) => !a.dismissed).length;
  res.json({ alerts: merged, total: merged.length, active, _warnings: buildWarnings(results) });

  // Fire-and-forget: forward new alerts to enabled SIEM connectors
  if (merged.length > 0) {
    import('./siem.js').then(({ forwardNewAlerts }) => {
      forwardNewAlerts(req.user!.id, merged).catch(() => {});
    });
  }
});

// [P2.2] Whitelist is per-device. Three call patterns are supported:
//   1. ?device_id=N         → returns the single device's whitelist (forwarded verbatim).
//   2. ?device_ids=a,b,c    → fans out and tags each entry with _device_id for the UI.
//   3. (no params)          → fans out across every enabled device (same tagging).
// The old behaviour silently picked devices[0] and hid other sensors' entries; the new
// no-params path returns *every* device's data so multi-sensor users see what they own.
router.get('/rogue/whitelist', async (req: AuthenticatedRequest, res: Response) => {
  const allDevices = getEnabledDevices(req.user!.id);
  if (allDevices.length === 0) {
    res.json({ entries: [], _warnings: ['No devices configured'] });
    return;
  }

  const singleId = extractDeviceId(req);
  if (singleId) {
    const device = getDevice(req.user!.id, singleId);
    if (!device || !device.enabled) {
      res.status(404).json({ error: 'Device not found or disabled' });
      return;
    }
    const results = await fanOut<any>([device], '/rogue/whitelist');
    if (!results[0].ok) {
      res.status(502).json({ error: results[0].error, _offline: true, _warnings: buildWarnings(results) });
      return;
    }
    res.json({ ...results[0].data, _warnings: buildWarnings(results) });
    return;
  }

  // Multi-device fan-out (either explicit ?device_ids= subset or all enabled devices).
  let targets = allDevices;
  if (req.query.device_ids) {
    const wanted = new Set(
      String(req.query.device_ids)
        .split(',')
        .map((s) => parseInt(s, 10))
        .filter((n) => Number.isFinite(n)),
    );
    targets = allDevices.filter((d) => wanted.has(d.id));
    if (targets.length === 0) {
      res.status(404).json({ error: 'No matching enabled devices for device_ids' });
      return;
    }
  }

  const results = await fanOut<any>(targets, '/rogue/whitelist');
  const merged: any[] = [];
  for (const r of results) {
    if (!r.ok || !Array.isArray(r.data?.entries)) continue;
    for (const entry of r.data.entries) {
      merged.push({ ...entry, _device_id: r.device.id, _device_name: r.device.name });
    }
  }
  res.json({ entries: merged, _warnings: buildWarnings(results) });
});

router.get('/rogue/config', async (req: AuthenticatedRequest, res: Response) => {
  const deviceIdParam = extractDeviceId(req);
  const devices = getEnabledDevices(req.user!.id);
  if (devices.length === 0) {
    res.status(404).json({ error: 'No devices configured' });
    return;
  }
  const target = deviceIdParam
    ? devices.find(d => d.id === deviceIdParam) ?? devices[0]
    : devices[0];
  const results = await fanOut<any>([target], '/rogue/config');
  if (!results[0].ok) {
    // [P2.6] Standardized 502 + _offline flag for device-unreachable failures.
    respondOffline(res, results[0].error ?? 'Device unreachable');
    return;
  }
  res.json(results[0].data);
});

router.get('/rogue/karma', async (req: AuthenticatedRequest, res: Response) => {
  const devices = getEnabledDevices(req.user!.id);
  if (devices.length === 0) {
    res.json({ entries: {}, _warnings: ['No devices configured'] });
    return;
  }
  const results = await fanOut<any>(devices, '/rogue/karma');
  // Merge karma entries (union of all device entries)
  const merged: Record<string, string[]> = {};
  for (const r of results) {
    if (!r.ok || !r.data?.entries) continue;
    for (const [key, vals] of Object.entries(r.data.entries)) {
      if (!merged[key]) merged[key] = [];
      for (const v of vals as string[]) {
        if (!merged[key].includes(v)) merged[key].push(v);
      }
    }
  }
  res.json({ entries: merged, _warnings: buildWarnings(results) });
});

router.get('/hopping/status', async (req: AuthenticatedRequest, res: Response) => {
  const deviceIdParam = extractDeviceId(req);
  const allDevices = getEnabledDevices(req.user!.id);
  const device = deviceIdParam ? getDevice(req.user!.id, deviceIdParam) : (allDevices[0] ?? null);
  if (!device || !device.enabled) {
    res.status(404).json({ error: 'Device not found or disabled' });
    return;
  }
  const result = await forwardAction(device, '/hopping/status', 'GET', {});
  res.status(result.status).json(result.data);
});

// [P2.7] Single- and multi-device modes now share the same response shape:
//   { success, count, attacks: [...], _warnings: string[] }
// Previously single-device forwarded the agent's raw response and multi-device
// wrapped it differently, forcing callers to branch on shape.
router.get('/attacks/active', async (req: AuthenticatedRequest, res: Response) => {
  const deviceIdParam = req.query.device_id;
  if (deviceIdParam) {
    const device = getDevice(req.user!.id, parseInt(deviceIdParam as string));
    if (!device || !device.enabled) {
      res.status(404).json({ error: 'Device not found or disabled' });
      return;
    }
    const result = await forwardAction(device, '/attack/active', 'GET', {});
    if (!result.ok) {
      respondOffline(res, (result.data as any)?.error ?? 'Device unreachable', {
        success: false,
        count: 0,
        attacks: [],
      });
      return;
    }
    const agentData: any = result.data ?? {};
    const attacks: any[] = (agentData.attacks ?? agentData.active_attacks ?? []).map((a: any) => ({
      ...a,
      _device_id: device.id,
      _device_name: device.name,
    }));
    res.json({ success: true, count: attacks.length, attacks, _warnings: [] });
    return;
  }

  // Fan-out to all devices and aggregate.
  const devices = getEnabledDevices(req.user!.id);
  const results = await fanOut<any>(devices, '/attack/active');
  const allAttacks: any[] = [];
  for (const r of results) {
    if (!r.ok || !r.data) continue;
    const attacks: any[] = r.data.attacks ?? r.data.active_attacks ?? (Array.isArray(r.data) ? r.data : []);
    for (const a of attacks) {
      allAttacks.push({ ...a, _device_id: r.device.id, _device_name: r.device.name });
    }
  }
  res.json({
    success: true,
    count: allAttacks.length,
    attacks: allAttacks,
    _warnings: buildWarnings(results),
  });
});

// ── DHCP proxy routes ─────────────────────────────────────────────────────────

router.get('/dhcp/:iface/info', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const result = await forwardAction(device, `/dhcp/${encodeURIComponent(req.params.iface as string)}/info`, 'GET', {});
  if (!result.ok) {
    // [B7] Offline fallback
    res.status(502).json({ running: false, interface: req.params.iface, active_leases: [], total_leases: 0, _offline: true });
    return;
  }
  res.json(result.data);
});

router.post('/dhcp/start', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const body = stripDeviceId(req.body);
  const result = await forwardAction(device, '/dhcp/start', 'POST', body);
  res.status(result.status).json(result.data);
});

router.post('/dhcp/stop', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const body = stripDeviceId(req.body);
  const result = await forwardAction(device, '/dhcp/stop', 'POST', body);
  res.status(result.status).json(result.data);
});

// ── Network interfaces (egress picker for the NAT tunnel) ─────────────────────
router.get('/interfaces', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const result = await forwardAction(device, '/interfaces', 'GET', {});
  if (!result.ok) {
    res.status(502).json({ interfaces: [], _offline: true });
    return;
  }
  res.json(result.data);
});

// ── tcpdump packet capture ────────────────────────────────────────────────────
router.post('/capture/tcpdump/start', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const result = await forwardAction(device, '/capture/tcpdump/start', 'POST', stripDeviceId(req.body));
  res.status(result.status).json(result.data);
});

router.post('/capture/tcpdump/stop', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const result = await forwardAction(device, '/capture/tcpdump/stop', 'POST', stripDeviceId(req.body));
  res.status(result.status).json(result.data);
});

router.get('/capture/tcpdump/:iface/status', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const result = await forwardAction(device, `/capture/tcpdump/${encodeURIComponent(req.params.iface as string)}/status`, 'GET', {});
  if (!result.ok) {
    res.status(502).json({ active: false, file: null, size_bytes: 0, _offline: true });
    return;
  }
  res.json(result.data);
});

// tcpdump pcap download (stream proxy) — mirrors the handshake download route.
router.get('/capture/tcpdump/:iface/download', async (req: AuthenticatedRequest, res: Response) => {
  const deviceId = extractDeviceId(req);
  const devices = getEnabledDevices(req.user!.id);
  const device = deviceId ? getDevice(req.user!.id, deviceId) : (devices[0] ?? null);
  if (!device || !device.enabled) {
    res.status(404).json({ error: 'Device not found or disabled' });
    return;
  }
  const iface = encodeURIComponent(req.params.iface as string);
  // device.api_url already includes the `/api` prefix (see forwardAction), so the
  // path appended here must NOT repeat it — mirrors the handshake download route.
  const base = device.api_url.endsWith('/') ? device.api_url.slice(0, -1) : device.api_url;
  const url = `${base}/capture/tcpdump/${iface}/download`;
  const headers: HeadersInit = {};
  if (device.api_key) headers['Authorization'] = `Bearer ${device.api_key}`;
  try {
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(PROXY_DOWNLOAD_TIMEOUT_MS) });
    if (!r.ok) {
      res.status(r.status).json({ error: `Device returned ${r.status}` });
      return;
    }
    await pipeFetchToResponse(r, res);
  } catch (err: unknown) {
    if (!res.headersSent) respondOffline(res, getErrorMessage(err, 'Connection failed'));
    else res.destroy(err instanceof Error ? err : undefined);
  }
});

// ── NAT/Forwarding proxy routes (D13) ─────────────────────────────────────────

router.post('/network/forward/start', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const body = stripDeviceId(req.body);
  const result = await forwardAction(device, '/network/forward/start', 'POST', body);
  res.status(result.status).json(result.data);
});

router.post('/network/forward/stop', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const body = stripDeviceId(req.body);
  const result = await forwardAction(device, '/network/forward/stop', 'POST', body);
  res.status(result.status).json(result.data);
});

router.get('/network/forward/status', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const result = await forwardAction(device, '/network/forward/status', 'GET', {});
  if (!result.ok) {
    res.status(502).json({ ip_forward_enabled: false, active_pairs: [], _offline: true });
    return;
  }
  res.json(result.data);
});

// ── Action/command proxy routes (routed to a specific device) ─────────────────

// Middleware: extract device_id from body or query and attach device to req.
//
// [P1.5] Phase 1 keeps the legacy "fall back to devices[0]" behaviour but logs a
// warning whenever it fires, so we can flush out every front-end call that forgets
// to send device_id before flipping the fallback to a hard 400 in Phase 2 (P2.8).
function resolveDevice(req: AuthenticatedRequest, res: Response): Device | null {
  const deviceId = extractDeviceId(req);
  if (deviceId) {
    const device = getDevice(req.user!.id, deviceId);
    if (!device || !device.enabled) {
      res.status(404).json({ error: 'Device not found or disabled' });
      return null;
    }
    return device;
  }
  // No device_id specified — fall back to the first enabled device.
  const devices = getEnabledDevices(req.user!.id);
  if (devices.length === 0) {
    res.status(404).json({ error: 'No devices configured' });
    return null;
  }
  console.warn(
    `[proxy] resolveDevice fallback: route=${req.method} ${req.originalUrl} ` +
    `user=${req.user!.id} -> device_id=${devices[0].id} (fix the caller; will 400 in Phase 2)`,
  );
  return devices[0];
}

// Scan
// [P2.1] Scan status per device. Agent route: GET /api/scan/status -> { is_scanning, interface }.
// With ?device_id=N → forwarded directly. Without → per-device map for the multi-device UI.
router.get('/scan/status', async (req: AuthenticatedRequest, res: Response) => {
  const deviceIdParam = extractDeviceId(req);
  if (deviceIdParam) {
    const device = getDevice(req.user!.id, deviceIdParam);
    if (!device || !device.enabled) {
      res.status(404).json({ error: 'Device not found or disabled' });
      return;
    }
    const result = await forwardAction(device, '/scan/status', 'GET', {});
    res.status(result.status).json(result.data);
    return;
  }
  const devices = getEnabledDevices(req.user!.id);
  if (devices.length === 0) {
    res.json({ statuses: [], _warnings: ['No devices configured'] });
    return;
  }
  const results = await fanOut<any>(devices, '/scan/status');
  const statuses = results.map((r) => ({
    device_id: r.device.id,
    device_name: r.device.name,
    online: r.ok,
    is_scanning: r.ok ? !!r.data?.is_scanning : false,
    interface: r.ok ? (r.data?.interface ?? null) : null,
  }));
  res.json({ statuses, _warnings: buildWarnings(results) });
});

router.post('/scan/start', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const body = stripDeviceId(req.body);
  const r = await forwardAction(device, '/scan/start', 'POST', body);
  res.status(r.status).json(r.data);
});

router.post('/scan/stop', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const body = stripDeviceId(req.body);
  const r = await forwardAction(device, '/scan/stop', 'POST', body);
  res.status(r.status).json(r.data);
});

// Channel
router.post('/channel', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const body = stripDeviceId(req.body);
  const r = await forwardAction(device, '/channel', 'POST', body);
  res.status(r.status).json(r.data);
});

// Hopping
router.post('/hopping/start', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const body = stripDeviceId(req.body);
  const r = await forwardAction(device, '/hopping/start', 'POST', body);
  res.status(r.status).json(r.data);
});

router.post('/hopping/stop', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const body = stripDeviceId(req.body);
  const r = await forwardAction(device, '/hopping/stop', 'POST', body);
  res.status(r.status).json(r.data);
});

// Interface mode
router.post('/interface/mode', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const body = stripDeviceId(req.body);
  const r = await forwardAction(device, '/interface/mode', 'POST', body);
  res.status(r.status).json(r.data);
});

// Attacks
router.post('/attacks/deauth', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const body = stripDeviceId(req.body);
  const r = await forwardAction(device, '/attack/deauth', 'POST', body);
  res.status(r.status).json(r.data);
});

router.post('/attacks/beacon_flood', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const body = stripDeviceId(req.body);
  const r = await forwardAction(device, '/attack/beacon_flood', 'POST', body);
  res.status(r.status).json(r.data);
});

router.post('/attacks/auth_flood', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const body = stripDeviceId(req.body);
  const r = await forwardAction(device, '/attack/auth_flood', 'POST', body);
  res.status(r.status).json(r.data);
});

router.post('/attacks/jam', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const body = stripDeviceId(req.body);
  const r = await forwardAction(device, '/attack/jam', 'POST', body);
  res.status(r.status).json(r.data);
});

router.post('/attacks/mana', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const body = stripDeviceId(req.body);

  // If EAP is enabled, upload the certificate set to the agent first
  if (body.eap_enabled && body.cert_name) {
    try {
      const files = await readCertFiles(body.cert_name);
      if (!files['server.pem'] || !files['server.key']) {
        res.status(400).json({ success: false, message: `Certificate set '${body.cert_name}' is missing required files (server.pem, server.key)` });
        return;
      }
      const uploadResult = await forwardAction(device, '/certs/upload', 'POST', {
        name: body.cert_name,
        files,
      });
      if (!uploadResult.ok) {
        res.status(502).json({ success: false, message: `Failed to upload certificates to agent: ${(uploadResult.data as any)?.message ?? 'unknown error'}` });
        return;
      }
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: `Failed to read local certificates: ${getErrorMessage(err)}` });
      return;
    }
  }

  const r = await forwardAction(device, '/attack/mana', 'POST', body);
  res.status(r.status).json(r.data);
});

router.post('/attacks/mana/stop', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const body = stripDeviceId(req.body);
  const r = await forwardAction(device, '/attack/mana/stop', 'POST', body);
  res.status(r.status).json(r.data);
});

router.post('/attacks/wps', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const body = stripDeviceId(req.body);
  const r = await forwardAction(device, '/attack/wps', 'POST', body);
  res.status(r.status).json(r.data);
});

router.post('/attacks/stop', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const body = stripDeviceId(req.body);
  if (!body.attack_id) { res.status(400).json({ error: 'attack_id required' }); return; }
  const r = await forwardAction(device, '/attack/stop', 'POST', body);
  res.status(r.status).json(r.data);
});

// Rogue detection actions
router.post('/rogue/alerts/:id/dismiss', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const r = await forwardAction(device, `/rogue/alerts/${req.params.id}/dismiss`, 'POST', {});
  res.status(r.status).json(r.data);
});

router.delete('/rogue/alerts', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const r = await forwardAction(device, '/rogue/alerts', 'DELETE', {});
  res.status(r.status).json(r.data);
});

router.post('/rogue/config', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const body = stripDeviceId(req.body);
  const r = await forwardAction(device, '/rogue/config', 'POST', body);
  res.status(r.status).json(r.data);
});

// [M1 fix] Whitelist entries live per device (each agent has its own ids).
// When the caller names a device (device_id in body or query), act on that
// device only; the routes below used to ignore it and always fan out, which
// duplicated "add to one device" on every device and made edit / delete fail
// for entries that weren't on the first device.
async function forwardToNamedDevice(
  req: AuthenticatedRequest,
  res: Response,
  path: string,
  method: string,
  body: object,
): Promise<boolean> {
  if (extractDeviceId(req) === null) return false;
  const device = resolveDevice(req, res);
  if (!device) return true; // resolveDevice already answered 404
  const r = await forwardAction(device, path, method, body);
  res.status(r.status).json(r.data);
  return true;
}

router.post('/rogue/whitelist', async (req: AuthenticatedRequest, res: Response) => {
  const devices = getEnabledDevices(req.user!.id);
  if (devices.length === 0) { res.status(404).json({ error: 'No devices configured' }); return; }
  const body = stripDeviceId(req.body);
  if (await forwardToNamedDevice(req, res, '/rogue/whitelist', 'POST', body)) return;
  // No device named: fan out to ALL enabled devices so every sensor shares the same whitelist
  const results = await Promise.allSettled(devices.map(d => forwardAction(d, '/rogue/whitelist', 'POST', body)));
  const first = results[0];
  if (first.status === 'rejected' || !first.value.ok) {
    // [P2.6] Primary device unreachable when fanning out a whitelist insert.
    respondOffline(res, 'Failed to add whitelist entry on primary device');
    return;
  }
  res.status(first.value.status).json(first.value.data);
});

router.put('/rogue/whitelist/:id', async (req: AuthenticatedRequest, res: Response) => {
  const devices = getEnabledDevices(req.user!.id);
  if (devices.length === 0) { res.status(404).json({ error: 'No devices configured' }); return; }
  const id = req.params.id as string;
  const body = stripDeviceId(req.body);
  if (await forwardToNamedDevice(req, res, `/rogue/whitelist/${id}`, 'PUT', body)) return;
  // No device named: fan out to ALL enabled devices — find matching entry on each and update it
  if (devices.length === 1) {
    const r = await forwardAction(devices[0], `/rogue/whitelist/${id}`, 'PUT', body);
    res.status(r.status).json(r.data);
    return;
  }
  // Fetch the entry from the primary device to get SSID+BSSID for matching on other devices
  const masterWl = await fanOut<{ entries: any[] }>([devices[0]], '/rogue/whitelist');
  // [P3.6] Guard against malformed agent payloads where `entries` isn't an array.
  const masterEntries = Array.isArray(masterWl[0].data?.entries) ? masterWl[0].data!.entries : [];
  const masterEntry = masterWl[0].ok
    ? masterEntries.find((e: any) => e.id === id)
    : null;
  // Update on all devices in parallel
  const updateResults = await Promise.allSettled([
    forwardAction(devices[0], `/rogue/whitelist/${id}`, 'PUT', body),
    ...devices.slice(1).map(async (d) => {
      if (!masterEntry) return { ok: true, status: 200, data: {} };
      const wlResult = await fanOut<{ entries: any[] }>([d], '/rogue/whitelist');
      if (!wlResult[0].ok) return { ok: false, status: 502, data: {} };
      // [P3.6] Guard against malformed agent payloads where `entries` isn't an array.
      const entries = Array.isArray(wlResult[0].data?.entries) ? wlResult[0].data!.entries : [];
      const match = entries.find(
        (e: any) => e.ssid === masterEntry.ssid && (!masterEntry.bssid || e.bssid === masterEntry.bssid)
      );
      if (!match) return { ok: true, status: 200, data: {} };
      return forwardAction(d, `/rogue/whitelist/${match.id}`, 'PUT', body);
    }),
  ]);
  const first = updateResults[0];
  if (first.status === 'rejected') {
    // [P2.6] Primary device unreachable when fanning out a whitelist update.
    respondOffline(res, 'Failed to update whitelist entry');
    return;
  }
  res.status(first.value.status).json(first.value.data);
});

router.delete('/rogue/whitelist/:id', async (req: AuthenticatedRequest, res: Response) => {
  const devices = getEnabledDevices(req.user!.id);
  if (devices.length === 0) { res.status(404).json({ error: 'No devices configured' }); return; }
  const id = req.params.id as string;
  if (await forwardToNamedDevice(req, res, `/rogue/whitelist/${id}`, 'DELETE', {})) return;
  if (devices.length === 1) {
    const r = await forwardAction(devices[0], `/rogue/whitelist/${id}`, 'DELETE', {});
    res.status(r.status).json(r.data);
    return;
  }
  // Fetch the entry from the primary device to get SSID+BSSID for matching on other devices
  const masterWl = await fanOut<{ entries: any[] }>([devices[0]], '/rogue/whitelist');
  // [P3.6] Guard against malformed agent payloads where `entries` isn't an array.
  const masterEntries = Array.isArray(masterWl[0].data?.entries) ? masterWl[0].data!.entries : [];
  const masterEntry = masterWl[0].ok
    ? masterEntries.find((e: any) => e.id === id)
    : null;
  // Delete from all devices in parallel
  const delResults = await Promise.allSettled([
    forwardAction(devices[0], `/rogue/whitelist/${id}`, 'DELETE', {}),
    ...devices.slice(1).map(async (d) => {
      if (!masterEntry) return { ok: true, status: 204, data: {} };
      const wlResult = await fanOut<{ entries: any[] }>([d], '/rogue/whitelist');
      if (!wlResult[0].ok) return { ok: false, status: 502, data: {} };
      // [P3.6] Guard against malformed agent payloads where `entries` isn't an array.
      const entries = Array.isArray(wlResult[0].data?.entries) ? wlResult[0].data!.entries : [];
      const match = entries.find(
        (e: any) => e.ssid === masterEntry.ssid && (!masterEntry.bssid || e.bssid === masterEntry.bssid)
      );
      if (!match) return { ok: true, status: 204, data: {} };
      return forwardAction(d, `/rogue/whitelist/${match.id}`, 'DELETE', {});
    }),
  ]);
  const first = delResults[0];
  if (first.status === 'rejected') {
    // [P2.6] Primary device unreachable when fanning out a whitelist delete.
    respondOffline(res, 'Failed to delete whitelist entry');
    return;
  }
  res.status(first.value.status).json(first.value.data);
});

// ── DELETE proxy routes ───────────────────────────────────────────────────────

router.delete('/access-points', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const r = await forwardAction(device, '/ap', 'DELETE', {});
  res.status(r.status).json(r.data);
});

router.post('/access-points/bulk-delete', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const r = await forwardAction(device, '/ap/bulk-delete', 'POST', req.body);
  res.status(r.status).json(r.data);
});

router.delete('/access-points/:bssid', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const r = await forwardAction(device, `/ap/${encodeURIComponent(req.params.bssid as string)}`, 'DELETE', {});
  res.status(r.status).json(r.data);
});

router.delete('/clients', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const r = await forwardAction(device, '/client', 'DELETE', {});
  res.status(r.status).json(r.data);
});

router.post('/clients/bulk-delete', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const r = await forwardAction(device, '/client/bulk-delete', 'POST', req.body);
  res.status(r.status).json(r.data);
});

router.delete('/clients/:mac', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const r = await forwardAction(device, `/client/${encodeURIComponent(req.params.mac as string)}`, 'DELETE', {});
  res.status(r.status).json(r.data);
});

router.delete('/handshakes/:id', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const r = await forwardAction(device, `/handshake/${req.params.id}`, 'DELETE', {});
  res.status(r.status).json(r.data);
});

router.delete('/rogue/alerts/:id', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const r = await forwardAction(device, `/rogue/alerts/${req.params.id}`, 'DELETE', {});
  res.status(r.status).json(r.data);
});

// Handshake download (stream proxy)
router.get('/handshakes/:id/download', async (req: AuthenticatedRequest, res: Response) => {
  const deviceId = extractDeviceId(req);
  const devices = getEnabledDevices(req.user!.id);
  const device = deviceId ? getDevice(req.user!.id, deviceId) : (devices[0] ?? null);
  if (!device || !device.enabled) {
    res.status(404).json({ error: 'Device not found or disabled' });
    return;
  }
  const url = device.api_url.endsWith('/')
    ? `${device.api_url}handshake/${req.params.id}/download`
    : `${device.api_url}/handshake/${req.params.id}/download`;
  const headers: HeadersInit = {};
  if (device.api_key) headers['Authorization'] = `Bearer ${device.api_key}`;
  try {
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(PROXY_DOWNLOAD_TIMEOUT_MS) });
    if (!r.ok) {
      res.status(r.status).json({ error: `Device returned ${r.status}` });
      return;
    }
    // [P3.3] Stream the body straight to the client — no full buffering.
    await pipeFetchToResponse(r, res);
  } catch (err: unknown) {
    // [P2.6] Standardized 502 + _offline flag for download fetch failures.
    if (!res.headersSent) respondOffline(res, getErrorMessage(err, 'Connection failed'));
    else res.destroy(err instanceof Error ? err : undefined);
  }
});

// [A2] hccapx download (stream proxy). Optional bssid / client_mac query
// parameters narrow the download to lines matching either or both.
router.get('/attacks/mana/:interface/handshakes/download', async (req: AuthenticatedRequest, res: Response) => {
  const deviceId = extractDeviceId(req);
  const devices = getEnabledDevices(req.user!.id);
  const device = deviceId ? getDevice(req.user!.id, deviceId) : (devices[0] ?? null);
  if (!device || !device.enabled) {
    res.status(404).json({ error: 'Device not found or disabled' });
    return;
  }
  const iface = encodeURIComponent(req.params.interface as string);
  const filterParams = new URLSearchParams();
  if (req.query.bssid) filterParams.set('bssid', String(req.query.bssid));
  if (req.query.client_mac) filterParams.set('client_mac', String(req.query.client_mac));
  const qs = filterParams.toString() ? `?${filterParams.toString()}` : '';
  const base = device.api_url.endsWith('/') ? device.api_url.slice(0, -1) : device.api_url;
  const url = `${base}/attack/mana/${iface}/handshakes/download${qs}`;
  const headers: HeadersInit = {};
  if (device.api_key) headers['Authorization'] = `Bearer ${device.api_key}`;
  try {
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(PROXY_DOWNLOAD_TIMEOUT_MS) });
    if (!r.ok) {
      res.status(r.status).json({ error: `Device returned ${r.status}` });
      return;
    }
    // [P3.3] Stream the body straight to the client — no full buffering.
    await pipeFetchToResponse(r, res);
  } catch (err: unknown) {
    // [P2.6] Standardized 502 + _offline flag for download fetch failures.
    if (!res.headersSent) respondOffline(res, getErrorMessage(err, 'Connection failed'));
    else res.destroy(err instanceof Error ? err : undefined);
  }
});

// Mana/WPS sub-resource GET endpoints
router.get('/attacks/mana/:interface/logs', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const r = await forwardAction(device, `/attack/mana/${encodeURIComponent(req.params.interface as string)}/logs`, 'GET', {});
  // [B7] Offline fallback — matches the agent's ManaLogsResponse shape.
  if (!r.ok) {
    res.status(502).json({
      probed_ssids: [], connected_clients: [], ssid_probe_log: [],
      handshakes: [], handshakes_count: 0, handshake_file: null, handshake_file_size: null,
      eap_credentials: [],
      raw_credentials: [], raw_credentials_count: 0, raw_credentials_truncated: false,
      credentials_file: null,
      _offline: true,
    });
    return;
  }
  res.json(r.data);
});

router.get('/attacks/mana/:interface/status', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const r = await forwardAction(device, `/attack/mana/${encodeURIComponent(req.params.interface as string)}/status`, 'GET', {});
  if (!r.ok) {
    // [B7] Offline fallback
    res.status(502).json({ running: false, connected_clients: [], historical_clients: [], client_count: 0, total_clients_seen: 0, _offline: true });
    return;
  }
  res.json(r.data);
});

router.get('/attacks/mana/:interface/ping', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const r = await forwardAction(device, `/attack/mana/${encodeURIComponent(req.params.interface as string)}/ping`, 'GET', {});
  if (!r.ok) { res.json({ alive: false, interface: req.params.interface }); return; }
  res.json(r.data);
});

router.get('/attacks/mana/:interface/events', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const r = await forwardAction(device, `/attack/mana/${encodeURIComponent(req.params.interface as string)}/events`, 'GET', {});
  if (!r.ok) { res.json({ events: [] }); return; }
  res.json(r.data);
});

// ── Clear data routes (mana) ─────────────────────────────────────────────────

router.post('/attacks/mana/clear/eap', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const body = stripDeviceId(req.body);
  const r = await forwardAction(device, '/attack/mana/clear/eap', 'POST', body);
  res.status(r.status).json(r.data);
});

router.post('/attacks/mana/clear/clients', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const body = stripDeviceId(req.body);
  const r = await forwardAction(device, '/attack/mana/clear/clients', 'POST', body);
  res.status(r.status).json(r.data);
});

router.post('/attacks/mana/clear/events', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const body = stripDeviceId(req.body);
  const r = await forwardAction(device, '/attack/mana/clear/events', 'POST', body);
  res.status(r.status).json(r.data);
});

// ── Hostapd control routes (mana) ─────────────────────────────────────────────

router.post('/attacks/mana/deauth', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const body = stripDeviceId(req.body);
  const r = await forwardAction(device, '/attack/mana/deauth', 'POST', body);
  res.status(r.status).json(r.data);
});

router.post('/attacks/mana/disassociate', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const body = stripDeviceId(req.body);
  const r = await forwardAction(device, '/attack/mana/disassociate', 'POST', body);
  res.status(r.status).json(r.data);
});

router.post('/attacks/mana/poll', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const body = stripDeviceId(req.body);
  const r = await forwardAction(device, '/attack/mana/poll', 'POST', body);
  res.status(r.status).json(r.data);
});

router.post('/attacks/mana/acl', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const body = stripDeviceId(req.body);
  const r = await forwardAction(device, '/attack/mana/acl', 'POST', body);
  res.status(r.status).json(r.data);
});

router.post('/attacks/mana/enable', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const body = stripDeviceId(req.body);
  const r = await forwardAction(device, '/attack/mana/enable', 'POST', body);
  res.status(r.status).json(r.data);
});

router.post('/attacks/mana/disable', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const body = stripDeviceId(req.body);
  const r = await forwardAction(device, '/attack/mana/disable', 'POST', body);
  res.status(r.status).json(r.data);
});

router.post('/attacks/mana/stop-ap', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const body = stripDeviceId(req.body);
  const r = await forwardAction(device, '/attack/mana/stop-ap', 'POST', body);
  res.status(r.status).json(r.data);
});

router.post('/attacks/mana/wps/pin', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const body = stripDeviceId(req.body);
  const r = await forwardAction(device, '/attack/mana/wps/pin', 'POST', body);
  res.status(r.status).json(r.data);
});

router.post('/attacks/mana/wps/check', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const body = stripDeviceId(req.body);
  const r = await forwardAction(device, '/attack/mana/wps/check', 'POST', body);
  res.status(r.status).json(r.data);
});

router.post('/attacks/mana/wps/pbc', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const body = stripDeviceId(req.body);
  const r = await forwardAction(device, '/attack/mana/wps/pbc', 'POST', body);
  res.status(r.status).json(r.data);
});

router.post('/attacks/mana/wps/cancel', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const body = stripDeviceId(req.body);
  const r = await forwardAction(device, '/attack/mana/wps/cancel', 'POST', body);
  res.status(r.status).json(r.data);
});

router.get('/attacks/mana/:interface/wps/status', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const r = await forwardAction(device, `/attack/mana/${encodeURIComponent(req.params.interface as string)}/wps/status`, 'GET', {});
  if (!r.ok) { res.json({ status: 'inactive' }); return; }
  res.json(r.data);
});

// Certificate management routes moved to /api/certs (server/certs.ts) — handled locally, not proxied.

router.get('/attacks/wps/:bssid/status', async (req: AuthenticatedRequest, res: Response) => {
  const device = resolveDevice(req, res);
  if (!device) return;
  const r = await forwardAction(device, `/attack/wps/${encodeURIComponent(req.params.bssid as string)}/status`, 'GET', {});
  if (!r.ok) { res.json({ active: false, bssid: req.params.bssid, pins_tried: 0, locked: false }); return; }
  res.json(r.data);
});

export default router;
