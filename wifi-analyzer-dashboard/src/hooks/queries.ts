// [F5] Shared data hooks on TanStack Query. One cache entry (and one poll)
// per resource, whatever number of components read it.
//
// Multi-device: every device-scoped key includes the device id, and fan-out
// reads use the scope 'all'. Never share a key between devices.
//
// Polling: an interval set by any mounted observer applies to the shared
// query (the shortest active interval wins); polling stops when no component
// is mounted or the tab is hidden.

import { useEffect, useMemo, useRef } from "react";
import { message } from "antd";
import { useQueries, useQuery, type UseQueryResult } from "@tanstack/react-query";
import type { DeviceInfo } from "../types/device";
import type { AccessPoint, AccessPointsResponse } from "../types/accessPoint";
import type { Client, ClientsResponse } from "../types/client";
import type { Probe, ProbesResponse } from "../types/probe";
import type { Handshake, HandshakesResponse } from "../types/handshake";
import { listDevices, pingDevice, type DevicePublic } from "../services/deviceApi";
import {
  fetchAccessPoints,
  fetchClients,
  fetchDeviceInfoById,
  fetchHandshakes,
  fetchProbes,
  fetchStats,
  getHoppingStatus,
} from "../services/apiService";
import { getActiveAttacks } from "../services/attackApi";
import { getAlerts } from "../services/rogueDetectionApi";

/** Query keys — the only place they're spelled out. */
export const qk = {
  devices: ["devices"] as const,
  deviceInfo: (id: number) => ["device", id, "info"] as const,
  hopping: (id: number) => ["device", id, "hopping"] as const,
  ping: (id: number) => ["device", id, "ping"] as const,
  /** Every device-scoped query for one device (for invalidation). */
  device: (id: number) => ["device", id] as const,
  activeAttacks: ["attacks", "active"] as const,

  // ── Capture lists ([F5] step 2) ──────────────────────────────────────────
  // Shape: [resource, scope, ...]. Scope is a device id, or 'all' for the
  // proxy's fan-out across enabled devices. `qk.<resource>Of(scope)` is the
  // prefix used for invalidation (a WS event from device 3 invalidates
  // scope 3 and 'all'); `[resource]` alone invalidates every scope.
  aps: (scope: Scope) => ["aps", scope] as const,
  clients: (scope: Scope) => ["clients", scope] as const,
  probes: (scope: Scope) => ["probes", scope] as const,
  handshakes: (scope: Scope) => ["handshakes", scope] as const,
  /** Rogue-detection alerts; `active` = undismissed only. */
  alerts: (scope: Scope, active: boolean) => ["alerts", scope, active ? "active" : "all"] as const,
  alertsOf: (scope: Scope) => ["alerts", scope] as const,
  /** Counts only (GET /proxy/stats). */
  stats: (scope: Scope) => ["stats", scope] as const,
};

/** Every app query root (keys above). Removed on sign-in / sign-out, so one
 *  user never sees another's cached devices or captures in the same tab.
 *  Refine's own auth queries are left to Refine. */
export const APP_QUERY_ROOTS = new Set<unknown>(["devices", "device", "attacks", "aps", "clients", "probes", "handshakes", "alerts", "stats"]);

/** A device id, or 'all' (fan-out over every enabled device). */
export type Scope = number | "all";
export const scopeOf = (deviceId: number | undefined): Scope => deviceId ?? "all";
export type ListResource = "aps" | "clients" | "probes" | "handshakes" | "alerts";

export const POLL = {
  /** Device status (info / hopping / ping): matches the header's old 15 s. */
  deviceStatus: 15_000,
  /** Active attacks on pages that manage them. */
  activeAttacks: 5_000,
  /** Device list: changes only through Settings (which invalidates it). */
  devices: 60_000,
  /** Capture lists on overview pages (dashboard). List pages don't poll:
   *  WebSocket events invalidate them (see WebSocketContext). */
  lists: 30_000,
  /** Counts (GET /proxy/stats): small, so they can refresh often. */
  stats: 10_000,
};

/** All devices of the signed-in user (enabled and disabled). */
export const useDevices = () =>
  useQuery({
    queryKey: qk.devices,
    queryFn: listDevices,
    staleTime: 30_000,
    refetchInterval: POLL.devices,
  });

/** Stable empty list, so `data ?? NO_DEVICES` doesn't change identity per render. */
export const NO_DEVICES: DevicePublic[] = [];

/** Convenience: only enabled devices (what selectors and fan-outs use). Memoised. */
export const useEnabledDevices = () => {
  const q = useDevices();
  const all = q.data ?? NO_DEVICES;
  const enabled = useMemo(() => all.filter((d) => d.enabled), [all]);
  return { ...q, enabled };
};

export const useDeviceInfo = (id: number | undefined, opts: { poll?: number | false } = {}) =>
  useQuery({
    queryKey: qk.deviceInfo(id ?? -1),
    queryFn: () => fetchDeviceInfoById(id!),
    enabled: id !== undefined,
    refetchInterval: opts.poll ?? POLL.deviceStatus,
  });

/** Info for several devices at once — same keys as useDeviceInfo, so the header
 *  pills and the dashboard cards share one fetch per device. */
export const useDeviceInfos = (ids: number[]) => {
  const results = useQueries({
    queries: ids.map((id) => ({
      queryKey: qk.deviceInfo(id),
      queryFn: () => fetchDeviceInfoById(id),
      refetchInterval: POLL.deviceStatus,
    })),
  });
  const info: Record<number, DeviceInfo | null> = {};
  const loading: Record<number, boolean> = {};
  ids.forEach((id, i) => {
    info[id] = results[i]?.data ?? null;
    loading[id] = results[i]?.isLoading ?? false;
  });
  return { info, loading };
};

export const useHoppingStatus = (id: number | undefined, opts: { poll?: number | false } = {}) =>
  useQuery({
    queryKey: qk.hopping(id ?? -1),
    queryFn: () => getHoppingStatus(id),
    enabled: id !== undefined,
    refetchInterval: opts.poll ?? POLL.deviceStatus,
  });

export const usePing = (id: number | undefined, opts: { poll?: number | false } = {}) =>
  useQuery({
    queryKey: qk.ping(id ?? -1),
    queryFn: () => pingDevice(id!),
    enabled: id !== undefined,
    refetchInterval: opts.poll ?? POLL.deviceStatus,
  });

/** Active attacks across all devices (the proxy fans out and tags device ids). */
export const useActiveAttacks = (opts: { poll?: number | false } = {}) =>
  useQuery({
    queryKey: qk.activeAttacks,
    queryFn: () => getActiveAttacks(),
    refetchInterval: opts.poll ?? POLL.deviceStatus,
    select: (res) => (res?.success ? res.attacks ?? [] : []),
  });

// ── Capture lists ([F5] step 2) ─────────────────────────────────────────────
// List pages read these instead of fetching into local state. They don't poll
// by default: new_access_point / new_handshake / rogue_alert_detected events
// invalidate the matching keys (WebSocketContext, coalesced to one refetch per
// key per 2 s), and only queries with a mounted reader refetch.

interface ListOpts {
  poll?: number | false;
  /** Default true. */
  enabled?: boolean;
}

// Module-level selectors: stable references, so `select` only reruns when the
// data changes (and structural sharing keeps the arrays' identity).
const selectAps = (r: AccessPointsResponse): AccessPoint[] => r?.access_points ?? [];
const selectClients = (r: ClientsResponse): Client[] => r?.clients ?? [];
const selectProbes = (r: ProbesResponse): Probe[] => r?.probes ?? [];
const selectHandshakes = (r: HandshakesResponse): Handshake[] => r?.handshakes ?? [];

export const useAccessPoints = (deviceId?: number, opts: ListOpts = {}) =>
  useQuery({
    queryKey: qk.aps(scopeOf(deviceId)),
    queryFn: () => fetchAccessPoints(deviceId) as Promise<AccessPointsResponse>,
    select: selectAps,
    refetchInterval: opts.poll ?? false,
    enabled: opts.enabled ?? true,
  });

export const useClients = (deviceId?: number, opts: ListOpts = {}) =>
  useQuery({
    queryKey: qk.clients(scopeOf(deviceId)),
    queryFn: () => fetchClients(deviceId) as Promise<ClientsResponse>,
    select: selectClients,
    refetchInterval: opts.poll ?? false,
    enabled: opts.enabled ?? true,
  });

export const useProbes = (deviceId?: number, opts: ListOpts = {}) =>
  useQuery({
    queryKey: qk.probes(scopeOf(deviceId)),
    queryFn: () => fetchProbes(deviceId) as Promise<ProbesResponse>,
    select: selectProbes,
    refetchInterval: opts.poll ?? false,
    enabled: opts.enabled ?? true,
  });

export const useHandshakes = (deviceId?: number, opts: ListOpts = {}) =>
  useQuery({
    queryKey: qk.handshakes(scopeOf(deviceId)),
    queryFn: () => fetchHandshakes(deviceId) as Promise<HandshakesResponse>,
    select: selectHandshakes,
    refetchInterval: opts.poll ?? false,
    enabled: opts.enabled ?? true,
  });

/** Alerts response ({alerts, total, active}) for one scope. */
export const useAlerts = (deviceId: number | undefined, activeOnly: boolean, opts: ListOpts = {}) =>
  useQuery({
    queryKey: qk.alerts(scopeOf(deviceId), activeOnly),
    queryFn: () => getAlerts(activeOnly, deviceId),
    refetchInterval: opts.poll ?? false,
    enabled: opts.enabled ?? true,
  });

/** Alerts of several devices, one query each (same keys as useAlerts). */
export const useAlertsPerDevice = (deviceIds: number[], activeOnly: boolean) =>
  useQueries({
    queries: deviceIds.map((id) => ({
      queryKey: qk.alerts(id, activeOnly),
      queryFn: () => getAlerts(activeOnly, id),
    })),
  });

/** Counts of APs / clients / probes / handshakes / alerts for one scope,
 *  without downloading the lists. Live events invalidate it too. */
export const useStats = (deviceId?: number, opts: ListOpts = {}) =>
  useQuery({
    queryKey: qk.stats(scopeOf(deviceId)),
    queryFn: () => fetchStats(deviceId),
    refetchInterval: opts.poll ?? POLL.stats,
    enabled: opts.enabled ?? true,
  });

/** Toasts a query's error once per failure (not on every render), keeping the
 *  last good data on screen. */
export const useQueryErrorToast = (query: Pick<UseQueryResult, "error" | "errorUpdatedAt">, fallback: string) => {
  const shown = useRef(0);
  const { error, errorUpdatedAt } = query;
  useEffect(() => {
    if (!error || errorUpdatedAt === shown.current) return;
    shown.current = errorUpdatedAt;
    message.error((error as Error).message || fallback);
  }, [error, errorUpdatedAt, fallback]);
};

/** Stable empty lists for `data ?? NO_X`. */
export const NO_APS: AccessPoint[] = [];
export const NO_CLIENTS: Client[] = [];
export const NO_PROBES: Probe[] = [];
export const NO_HANDSHAKES: Handshake[] = [];

// ── Device health ([U2]) ───────────────────────────────────────────────────

export interface DeviceHealth {
  id: number;
  /** true / false once known; undefined while the first check is in flight. */
  online: boolean | undefined;
  /** When the device last answered (ms epoch), if it has this session. */
  lastSeen: number | undefined;
  /** From the last ping: round-trip, or why it failed and what to check. */
  latencyMs?: number;
  error?: string;
  hint?: string;
}

/**
 * Reachability for several devices, from the same ping and info queries the
 * header pills poll (no extra requests). The server's ping is authoritative;
 * before it answers, a failed info request means offline. "Last seen" is the
 * last successful info fetch (the cache keeps it while later fetches fail).
 */
export const useDevicesHealth = (ids: number[]): DeviceHealth[] => {
  const pings = useQueries({
    queries: ids.map((id) => ({
      queryKey: qk.ping(id),
      queryFn: () => pingDevice(id),
      refetchInterval: POLL.deviceStatus,
    })),
  });
  const infos = useQueries({
    queries: ids.map((id) => ({
      queryKey: qk.deviceInfo(id),
      queryFn: () => fetchDeviceInfoById(id),
      refetchInterval: POLL.deviceStatus,
    })),
  });
  return ids.map((id, i) => {
    const ping = pings[i];
    const info = infos[i];
    const online = ping?.data ? ping.data.online : info?.isError ? false : info?.data ? true : undefined;
    return {
      id,
      online,
      lastSeen: info?.data && info.dataUpdatedAt ? info.dataUpdatedAt : undefined,
      latencyMs: ping?.data?.latency_ms,
      error: ping?.data?.error,
      hint: ping?.data?.hint,
    };
  });
};
