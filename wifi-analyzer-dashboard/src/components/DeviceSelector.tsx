// [P2.4] Shared device selector for list pages (access-points, clients,
// handshakes, probes). Mirrors the inline selector that lives in
// pages/rogue-ap/index.tsx but adds localStorage persistence so the user's
// last choice survives a page reload. Pages that consume this hook own the
// selectedDeviceId — they pass it to fetch/delete services.

import { useCallback, useEffect, useState } from 'react';
import { Select, message } from 'antd';
import { DevicePublic } from '../services/deviceApi';
import { useDevices } from '../hooks/queries';

const STORAGE_KEY = 'wifi_analyzer_selected_device_id';

function readPersistedId(): number | undefined {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function persistId(id: number | undefined) {
  if (id === undefined) localStorage.removeItem(STORAGE_KEY);
  else localStorage.setItem(STORAGE_KEY, String(id));
}

export interface UseSelectedDevice {
  selectedDeviceId: number | undefined;
  setSelectedDeviceId: (id: number | undefined) => void;
  devices: DevicePublic[];
  loading: boolean;
  reload: () => void;
}

export function useSelectedDevice(): UseSelectedDevice {
  // [F5] Reads the shared device query instead of fetching its own copy.
  const { data: devices = [], isLoading, isError, refetch } = useDevices();
  const [selectedDeviceId, setIdState] = useState<number | undefined>(() => readPersistedId());

  const setSelectedDeviceId = useCallback((id: number | undefined) => {
    setIdState(id);
    persistId(id);
  }, []);

  // If the persisted id no longer belongs to an enabled device, snap to the first one.
  useEffect(() => {
    if (isLoading || isError) return;
    const enabled = devices.filter((d) => d.enabled);
    setIdState((prev) => {
      if (prev !== undefined && enabled.some((d) => d.id === prev)) return prev;
      const next = enabled[0]?.id;
      persistId(next);
      return next;
    });
  }, [devices, isLoading, isError]);

  useEffect(() => {
    if (isError) message.warning('Failed to load devices');
  }, [isError]);

  const reload = useCallback(() => { void refetch(); }, [refetch]);

  // [F5] Resolve the snap during render too: the effect above runs after the
  // first render, and a list query keyed on a stale (or undefined = 'all') id
  // would fire one wasted fetch before it.
  const resolvedId =
    isLoading || isError
      ? selectedDeviceId
      : selectedDeviceId !== undefined && devices.some((d) => d.enabled && d.id === selectedDeviceId)
        ? selectedDeviceId
        : devices.find((d) => d.enabled)?.id;

  return { selectedDeviceId: resolvedId, setSelectedDeviceId, devices, loading: isLoading, reload };
}

interface DeviceSelectorProps {
  value: number | undefined;
  onChange: (id: number | undefined) => void;
  devices: DevicePublic[];
  loading?: boolean;
  width?: number;
  allowAll?: boolean;
}

export const DeviceSelector = ({
  value,
  onChange,
  devices,
  loading,
  width = 200,
  allowAll = false,
}: DeviceSelectorProps) => {
  const options = devices
    .filter((d) => d.enabled)
    .map((d) => ({ value: d.id, label: d.name }));
  const items = allowAll
    ? [{ value: 0, label: 'All devices' }, ...options]
    : options;
  return (
    <Select
      style={{ width }}
      value={allowAll && value === undefined ? 0 : value}
      onChange={(v) => onChange(allowAll && v === 0 ? undefined : (v as number))}
      loading={loading}
      placeholder="Select device"
      aria-label="Select agent device"
      options={items}
    />
  );
};
