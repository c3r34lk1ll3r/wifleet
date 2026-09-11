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
