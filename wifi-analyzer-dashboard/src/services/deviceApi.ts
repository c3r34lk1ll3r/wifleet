import { API_BASE, authHeaders } from './fetchClient';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: { ...authHeaders(), ...(init?.headers ?? {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Request failed: ${res.status}`);
  return data as T;
}

export interface DevicePublic {
  id: number;
  name: string;
  api_url: string;
  has_api_key: boolean;
  enabled: boolean;
  created_at: string;
  ws_url?: string;
  online?: boolean;
  last_seen?: string | null;
}

export interface PingResult {
  online: boolean;
  latency_ms: number;
  error?: string;
}

export const listDevices = (): Promise<DevicePublic[]> =>
  request('/devices');

export const createDevice = (name: string, apiUrl: string, apiKey?: string): Promise<DevicePublic> =>
  request('/devices', {
    method: 'POST',
    body: JSON.stringify({ name, api_url: apiUrl, api_key: apiKey ?? null }),
  });

export const updateDevice = (
  id: number,
  data: { name?: string; api_url?: string; api_key?: string | null; enabled?: boolean }
): Promise<DevicePublic> =>
  request(`/devices/${id}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  });

export const deleteDevice = (id: number): Promise<void> =>
  request(`/devices/${id}`, { method: 'DELETE' });

export const pingDevice = (id: number): Promise<PingResult> =>
  request(`/devices/${id}/ping`);

// Obtain a short-lived WebSocket ticket for a device whose agent requires an
// API key. The backend holds the key and mints the ticket; `null` means the
// agent needs no authentication (loopback-bound). See the agent's auth.rs.
export const fetchWsTicket = (deviceId: number): Promise<string | null> =>
  request<{ ticket: string | null }>(`/proxy/ws-ticket?device_id=${deviceId}`)
    .then((r) => r.ticket ?? null);
