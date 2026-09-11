// [P2.4] Shared device selector for list pages (access-points, clients,
// handshakes, probes). Mirrors the inline selector that lives in
// pages/rogue-ap/index.tsx but adds localStorage persistence so the user's
// last choice survives a page reload. Pages that consume this hook own the
// selectedDeviceId — they pass it to fetch/delete services.

import { useCallback, useEffect, useState } from 'react';
import { Select, message } from 'antd';
import { DevicePublic, listDevices } from '../services/deviceApi';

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
  const [devices, setDevices] = useState<DevicePublic[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedDeviceId, setIdState] = useState<number | undefined>(() => readPersistedId());

  const setSelectedDeviceId = useCallback((id: number | undefined) => {
    setIdState(id);
    persistId(id);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const ds = await listDevices();
      setDevices(ds);
      const enabled = ds.filter((d) => d.enabled);
      setIdState((prev) => {
        // If the persisted id no longer belongs to an enabled device, snap to the first one.
        if (prev !== undefined && enabled.some((d) => d.id === prev)) return prev;
        const next = enabled[0]?.id;
        persistId(next);
        return next;
      });
    } catch {
      message.warning('Failed to load devices');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return { selectedDeviceId, setSelectedDeviceId, devices, loading, reload: load };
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
