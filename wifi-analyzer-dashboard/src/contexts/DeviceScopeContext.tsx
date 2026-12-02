// [U1] One device scope for the whole app: "All devices" or one sensor,
// picked in the header and shared by every page.
//
// - Read pages (dashboard, lists, threats) follow it: 'all' fans out through
//   the proxy (rows carry _detected_by / _device_name), a device id scopes to
//   that sensor.
// - Pages that act on one device (Offensive Tools, Rogue AP, device controls)
//   read `deviceId`; when the scope is 'all' they render <ChooseDevice />,
//   which sets the global scope rather than keeping a page-local selector.
// - With exactly one enabled device the scope is always that device, so
//   single-sensor users never see "All" or the chooser.
//
// Persisted in localStorage under the key the old per-page selector used, so
// an existing choice carries over. Device ids are global, so another user's
// stored id simply doesn't match and falls back to "All".

import React, { createContext, useCallback, useContext, useMemo, useState } from "react";
import type { DevicePublic } from "../services/deviceApi";
import { NO_DEVICES, useDevices } from "../hooks/queries";

export type DeviceScope = number | "all";

const STORAGE_KEY = "wifi_analyzer_selected_device_id";

const readStored = (): DeviceScope => {
  const raw = localStorage.getItem(STORAGE_KEY);
  const n = Number(raw);
  return raw && Number.isInteger(n) && n > 0 ? n : "all";
};

export interface DeviceScopeState {
  /** Resolved scope: 'all', or an enabled device's id. */
  scope: DeviceScope;
  /** The scoped device's id, undefined when the scope is 'all'. */
  deviceId: number | undefined;
  /** The scoped device, if any. */
  device: DevicePublic | undefined;
  setScope: (scope: DeviceScope) => void;
  /** Enabled devices (what the scope can be). */
  devices: DevicePublic[];
  /** More than one enabled device: "All" is a real choice. */
  isMulti: boolean;
  loading: boolean;
  /** Name for a device id ("Device #n" if unknown). */
  deviceName: (id: number) => string;
}

const DeviceScopeContext = createContext<DeviceScopeState | null>(null);

export const DeviceScopeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { data: allDevices = NO_DEVICES, isLoading, isError } = useDevices();
  const [stored, setStored] = useState<DeviceScope>(readStored);

  const devices = useMemo(() => allDevices.filter((d) => d.enabled), [allDevices]);

  const setScope = useCallback((next: DeviceScope) => {
    setStored(next);
    localStorage.setItem(STORAGE_KEY, String(next));
  }, []);

  // Resolve during render (not in an effect), so queries keyed on the scope
  // never fire for a stale or removed device first.
  const scope: DeviceScope = useMemo(() => {
    if (isLoading || isError) return stored;
    if (devices.length === 1) return devices[0].id;
    if (stored !== "all" && devices.some((d) => d.id === stored)) return stored;
    return "all";
  }, [stored, devices, isLoading, isError]);

  const value = useMemo<DeviceScopeState>(() => {
    const byId = new Map(allDevices.map((d) => [d.id, d]));
    const deviceId = scope === "all" ? undefined : scope;
    return {
      scope,
      deviceId,
      device: deviceId !== undefined ? byId.get(deviceId) : undefined,
      setScope,
      devices,
      isMulti: devices.length > 1,
      loading: isLoading,
      deviceName: (id) => byId.get(id)?.name ?? `Device #${id}`,
    };
  }, [scope, allDevices, devices, setScope, isLoading]);

  return <DeviceScopeContext.Provider value={value}>{children}</DeviceScopeContext.Provider>;
};

export const useDeviceScope = (): DeviceScopeState => {
  const ctx = useContext(DeviceScopeContext);
  if (!ctx) throw new Error("useDeviceScope must be used inside <DeviceScopeProvider>");
  return ctx;
};
