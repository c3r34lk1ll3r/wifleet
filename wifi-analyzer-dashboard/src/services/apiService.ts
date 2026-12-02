import { getToken } from './authApi';
import { API_BASE, authHeaders, getJson, postJson, deleteJson, buildProxyUrl } from './fetchClient';
import { DeviceInfo, ScanConfig, ChannelConfig, HoppingConfig, HoppingStatus } from '../types/device';
import type { StatsResponse } from '../types/stats';

const get = getJson;
const post = postJson;

// [P2.3] List fetches now accept an optional deviceId. When omitted, the proxy
// fans out across every enabled device (current behaviour); when set, it scopes
// to a single sensor. Pages pass the global device scope (useDeviceScope().deviceId).
export const fetchAccessPoints = async (deviceId?: number) =>
  get(buildProxyUrl('/proxy/access-points', deviceId));

export const fetchProbes = async (deviceId?: number) =>
  get(buildProxyUrl('/proxy/probes', deviceId));

export const fetchClients = async (deviceId?: number) =>
  get(buildProxyUrl('/proxy/clients', deviceId));

export const fetchHandshakes = async (deviceId?: number) =>
  get(buildProxyUrl('/proxy/handshakes', deviceId));

// [F5] Counts only (dashboard). Scoped like the lists: one device, or all.
export const fetchStats = async (deviceId?: number): Promise<StatsResponse> =>
  get(buildProxyUrl('/proxy/stats', deviceId));

export const downloadHandshake = async (handshakeId: string, deviceId?: number) => {
  const token = getToken();
  const headers: HeadersInit = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const downloadUrl = buildProxyUrl(`/proxy/handshakes/${handshakeId}/download`, deviceId);
  const res = await fetch(downloadUrl, { headers });
  if (!res.ok) throw new Error(`Failed to download handshake: ${res.status} ${res.statusText}`);

  const contentDisposition = res.headers.get('Content-Disposition');
  let filename = `handshake_${handshakeId}.pcap`;
  if (contentDisposition) {
    const match = contentDisposition.match(/filename="?(.+)"?/);
    if (match) filename = match[1];
  }

  const blob = await res.blob();
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.URL.revokeObjectURL(url);
  return { success: true, filename };
};

export const fetchAccessPointDetail = async (bssid: string, deviceId?: number) =>
  get(buildProxyUrl(`/proxy/access-points/${encodeURIComponent(bssid)}`, deviceId));

// [D29] Spectrum analysis — per-channel aggregated stats for the analysis
// section. Scope:
//   - undefined / empty array → all enabled devices (fan-out + merge)
//   - single id or 1-element array → ?device_id=N (single device)
//   - 2+ ids → ?device_ids=a,b,c (subset fan-out + merge)
export const fetchChannelAnalysis = async (deviceIds?: number | number[]) => {
  if (typeof deviceIds === 'number') {
    return get(buildProxyUrl('/proxy/channels/analysis', deviceIds));
  }
  if (Array.isArray(deviceIds) && deviceIds.length > 0) {
    if (deviceIds.length === 1) {
      return get(buildProxyUrl('/proxy/channels/analysis', deviceIds[0]));
    }
    return get(`${API_BASE}/proxy/channels/analysis?device_ids=${deviceIds.join(',')}`);
  }
  return get(`${API_BASE}/proxy/channels/analysis`);
};

export const fetchClientDetail = async (clientMac: string, deviceId?: number) =>
  get(buildProxyUrl(`/proxy/clients/${encodeURIComponent(clientMac)}`, deviceId));

export const fetchDeviceInfo = async (): Promise<DeviceInfo> => {
  const data = await get(`${API_BASE}/proxy/info`);
  if (data.devices && data.devices.length > 0) {
    const online = data.devices.find((d: any) => d.online);
    if (online) return online as DeviceInfo;
    throw new Error('Device offline');
  }
  return data as DeviceInfo;
};

export const fetchDeviceInfoById = async (deviceId: number): Promise<DeviceInfo> => {
  const data = await get(buildProxyUrl('/proxy/info', deviceId));
  return data as DeviceInfo;
};

// device_id is optional — proxy falls back to first enabled device when omitted.

export const startChannelScan = async (
  config: ScanConfig & { device_id?: number }
): Promise<{ status: string; message: string }> =>
  post(`${API_BASE}/proxy/scan/start`, config);

export const stopChannelScan = async (
  interfaceName: string,
  deviceId?: number
): Promise<{ status: string; message: string }> =>
  post(`${API_BASE}/proxy/scan/stop`, { ...(deviceId ? { device_id: deviceId } : {}), interface: interfaceName });

export const setChannel = async (
  config: ChannelConfig & { device_id?: number }
): Promise<{ status: string; message: string }> =>
  post(`${API_BASE}/proxy/channel`, config);

export const setInterfaceMode = async (
  interfaceName: string,
  mode: string,
  deviceId?: number
): Promise<{ status: string; message: string }> =>
  post(`${API_BASE}/proxy/interface/mode`, { ...(deviceId ? { device_id: deviceId } : {}), interface: interfaceName, mode });

export const startHopping = async (
  config: HoppingConfig & { device_id?: number }
): Promise<{ status: string; message: string }> =>
  post(`${API_BASE}/proxy/hopping/start`, config);

export const stopHopping = async (
  interfaceName: string,
  deviceId?: number
): Promise<{ status: string; message: string }> =>
  post(`${API_BASE}/proxy/hopping/stop`, { ...(deviceId ? { device_id: deviceId } : {}), interface: interfaceName });

export const getHoppingStatus = async (deviceId?: number): Promise<HoppingStatus> =>
  get(buildProxyUrl('/proxy/hopping/status', deviceId));

export const deleteAccessPoint = async (bssid: string, deviceId?: number) =>
  deleteJson(buildProxyUrl(`/proxy/access-points/${encodeURIComponent(bssid)}`, deviceId));

export const deleteAllAccessPoints = async (deviceId?: number) =>
  deleteJson(buildProxyUrl('/proxy/access-points', deviceId));

export const bulkDeleteAccessPoints = async (bssids: string[], deviceId?: number) => {
  const res = await fetch(buildProxyUrl('/proxy/access-points/bulk-delete', deviceId), {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ bssids }),
  });
  if (!res.ok && res.status !== 204)
    throw new Error(`Request failed: ${res.status} ${res.statusText}`);
};

export const deleteClient = async (clientMac: string, deviceId?: number) =>
  deleteJson(buildProxyUrl(`/proxy/clients/${encodeURIComponent(clientMac)}`, deviceId));

export const deleteAllClients = async (deviceId?: number) =>
  deleteJson(buildProxyUrl('/proxy/clients', deviceId));

export const bulkDeleteClients = async (macs: string[], deviceId?: number) => {
  const res = await fetch(buildProxyUrl('/proxy/clients/bulk-delete', deviceId), {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ macs }),
  });
  if (!res.ok && res.status !== 204)
    throw new Error(`Request failed: ${res.status} ${res.statusText}`);
};

export const deleteHandshake = async (handshakeId: string, deviceId?: number) =>
  deleteJson(buildProxyUrl(`/proxy/handshakes/${encodeURIComponent(handshakeId)}`, deviceId));

// --- Capture config (per-data-type gates) ---

export interface CaptureConfig {
  access_points: boolean;
  clients: boolean;
  handshakes: boolean;
}

export const getCaptureConfig = (deviceId: number): Promise<CaptureConfig> =>
  get(buildProxyUrl('/proxy/capture/config', deviceId));

export const updateCaptureConfig = (
  partial: Partial<CaptureConfig>,
  deviceId: number
): Promise<CaptureConfig> =>
  post(`${API_BASE}/proxy/capture/config`, { ...partial, device_id: deviceId });

// --- Network interfaces (egress picker for the NAT tunnel) ---

export interface NetInterface {
  name: string;
  kind: string; // "wireless" | "wired" | "other"
  up: boolean;
}

export const listInterfaces = (deviceId?: number): Promise<{ interfaces: NetInterface[] }> =>
  get(buildProxyUrl('/proxy/interfaces', deviceId));
