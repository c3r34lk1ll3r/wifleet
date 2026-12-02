// [F5] Shared data hooks on TanStack Query. One cache entry (and one poll)
// per resource, whatever number of components read it.
//
// Multi-device: every device-scoped key includes the device id, and fan-out
// reads use the scope 'all'. Never share a key between devices.
//
// Polling: an interval set by any mounted observer applies to the shared
// query (the shortest active interval wins); polling stops when no component
// is mounted or the tab is hidden.

import { useMemo } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import type { DeviceInfo } from "../types/device";
import { listDevices, pingDevice, type DevicePublic } from "../services/deviceApi";
import { fetchDeviceInfoById, getHoppingStatus } from "../services/apiService";
import { getActiveAttacks } from "../services/attackApi";

/** Query keys — the only place they're spelled out. */
export const qk = {
  devices: ["devices"] as const,
  deviceInfo: (id: number) => ["device", id, "info"] as const,
  hopping: (id: number) => ["device", id, "hopping"] as const,
  ping: (id: number) => ["device", id, "ping"] as const,
  /** Every device-scoped query for one device (for invalidation). */
  device: (id: number) => ["device", id] as const,
  activeAttacks: ["attacks", "active"] as const,
};

export const POLL = {
  /** Device status (info / hopping / ping): matches the header's old 15 s. */
  deviceStatus: 15_000,
  /** Active attacks on pages that manage them. */
  activeAttacks: 5_000,
  /** Device list: changes only through Settings (which invalidates it). */
  devices: 60_000,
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
