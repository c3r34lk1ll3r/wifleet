/**
 * proxyHelpers.ts — Pure, dependency-free primitives for the multi-device proxy.
 *
 * Kept separate from proxy.ts so they can be unit-tested in isolation: importing
 * proxy.ts pulls in database.ts, which opens the SQLite file at module load.
 * Nothing here touches the DB, the network, or Express internals.
 */
import type { Device } from './database.js';

export interface DeviceResult<T> {
  device: Device;
  ok: boolean;
  data?: T;
  error?: string;
  /** HTTP status when the device answered (absent on network error / timeout). */
  status?: number;
}

// Structural shape of the parts of an Express request we read for device routing.
// Loose on purpose so callers can pass a full AuthenticatedRequest or a test stub.
interface DeviceIdSource {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  query?: any;
}

// [P4.2] Parse the caller-supplied device id from the request body or query
// string. Returns null when absent or not a positive integer — callers treat
// that as "no device specified" (single-device fallback or multi-device fan-out).
export function extractDeviceId(req: DeviceIdSource): number | null {
  const raw = req.body?.device_id ?? req.query?.device_id;
  const id = parseInt(String(raw ?? ''));
  return Number.isInteger(id) && id > 0 ? id : null;
}

// [P4.2] Strip the proxy-only `device_id` field from a request body before the
// body is forwarded to an agent (the agent has no concept of device_id).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function stripDeviceId(body: Record<string, any> | undefined): Record<string, any> {
  const { device_id: _drop, ...rest } = body ?? {};
  return rest;
}

// Build the _warnings array surfaced to the UI from any devices that failed.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function buildWarnings(results: DeviceResult<any>[]): string[] {
  return results
    .filter((r) => !r.ok)
    .map((r) => `Device "${r.device.name}" (${r.device.id}): ${r.error ?? 'offline'}`);
}

export type LookupOutcome = 'found' | 'not_found' | 'unreachable';

/**
 * [U2] Classify a fan-out lookup of one entity (AP / client detail).
 * `unreachable` = no device answered at all (agent down, network, auth);
 * `not_found`   = at least one device answered, none has the entity.
 * Routes map these to 200 / 404 / 502 so the UI can say which it is.
 */
export function classifyLookup<T>(
  results: DeviceResult<T>[],
  hasEntity: (data: T | undefined) => boolean,
): LookupOutcome {
  if (results.some((r) => r.ok && hasEntity(r.data))) return 'found';
  // The agent answers an unknown BSSID with HTTP 404 — that's a real answer.
  // Network errors, timeouts, auth failures and 5xx are not.
  if (results.some((r) => r.ok || r.status === 404)) return 'not_found';
  return 'unreachable';
}

/**
 * [F5] Which devices a read request covers. `?device_id=N` scopes to that one
 * device (it must be one of the caller's enabled devices); without it, every
 * enabled device. The list routes used to ignore device_id and always merge
 * all devices, so the list pages' device picker had no effect.
 */
export function scopeDevices(deviceId: number | null, enabled: Device[]): Device[] | 'not_found' {
  if (deviceId === null) return enabled;
  const device = enabled.find((d) => d.id === deviceId);
  return device ? [device] : 'not_found';
}

// ── De-duplication keys ──────────────────────────────────────────────────────
// The list merges and the stats merge must agree on what "the same AP /
// client / probe" means, or the dashboard's counts won't match the lists.

export const apKey = (bssid: string, channel: number | string | undefined | null): string =>
  `${bssid}::${channel ?? ''}`;
export const clientKey = (mac: string): string => mac.toLowerCase();
export const probeKey = (mac: string, ssid: string | undefined | null): string =>
  `${mac.toLowerCase()}::${ssid ?? ''}`;

// ── Stats ([F5] step 3) ──────────────────────────────────────────────────────

export interface StatsCounts {
  access_points: number;
  clients: number;
  probes: number;
  handshakes: number;
  alerts_total: number;
  alerts_active: number;
}

/** GET /api/stats on the agent (`keys` only with ?keys=true). */
export interface AgentStats extends StatsCounts {
  keys?: {
    access_points: [string, number | string][];
    clients: string[];
    probes: [string, string][];
  };
}

export interface DeviceStats extends Partial<StatsCounts> {
  device_id: number;
  device_name: string;
  online: boolean;
  error?: string;
}

export interface MergedStats extends StatsCounts {
  devices: DeviceStats[];
}

const COUNT_FIELDS: (keyof StatsCounts)[] = [
  'access_points', 'clients', 'probes', 'handshakes', 'alerts_total', 'alerts_active',
];

/**
 * Combine per-device stats. APs, clients and probes are counted as the union
 * of the devices' keys (same keys as the list merges), so a client seen by two
 * sensors counts once, as in the merged client list. With one device, or if a
 * device sent no keys, they are summed. Handshakes and alerts are always summed
 * (the list merges match those loosely, by time window).
 */
export function mergeStats(results: DeviceResult<AgentStats>[]): MergedStats {
  const ok = results.filter((r): r is DeviceResult<AgentStats> & { data: AgentStats } => r.ok && !!r.data);
  const totals: StatsCounts = {
    access_points: 0, clients: 0, probes: 0, handshakes: 0, alerts_total: 0, alerts_active: 0,
  };
  for (const r of ok) for (const f of COUNT_FIELDS) totals[f] += Number(r.data[f]) || 0;

  if (ok.length > 1 && ok.every((r) => r.data.keys)) {
    const aps = new Set<string>();
    const clients = new Set<string>();
    const probes = new Set<string>();
    for (const { data } of ok) {
      for (const [bssid, ch] of data.keys!.access_points) aps.add(apKey(bssid, ch));
      for (const mac of data.keys!.clients) clients.add(clientKey(mac));
      for (const [mac, ssid] of data.keys!.probes) probes.add(probeKey(mac, ssid));
    }
    totals.access_points = aps.size;
    totals.clients = clients.size;
    totals.probes = probes.size;
  }

  const devices: DeviceStats[] = results.map((r) => {
    const base = { device_id: r.device.id, device_name: r.device.name, online: r.ok };
    if (!r.ok || !r.data) return { ...base, error: r.error ?? 'offline' };
    const counts: Partial<StatsCounts> = {};
    for (const f of COUNT_FIELDS) counts[f] = Number(r.data[f]) || 0;
    return { ...base, ...counts };
  });

  return { ...totals, devices };
}

/**
 * Stats for an agent that predates GET /api/stats, built from its lists (the
 * same answer, at the old cost). Inputs are the agent's raw list responses.
 */
export function statsFromLists(lists: {
  aps?: { access_points?: { bssid: string; channel?: number }[] };
  clients?: { clients?: { client_mac: string }[] };
  probes?: { probes?: { client_mac: string; ssid?: string }[] };
  handshakes?: { handshakes?: unknown[] };
  alerts?: { total?: number; active?: number };
}): AgentStats {
  const aps = lists.aps?.access_points ?? [];
  const clients = lists.clients?.clients ?? [];
  const probes = lists.probes?.probes ?? [];
  return {
    access_points: aps.length,
    clients: clients.length,
    probes: probes.length,
    handshakes: lists.handshakes?.handshakes?.length ?? 0,
    alerts_total: lists.alerts?.total ?? 0,
    alerts_active: lists.alerts?.active ?? 0,
    keys: {
      access_points: aps.map((a) => [a.bssid, a.channel ?? '']),
      clients: clients.map((c) => c.client_mac),
      probes: probes.map((p) => [p.client_mac, p.ssid ?? '']),
    },
  };
}
