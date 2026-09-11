import { API_BASE, authHeaders } from './fetchClient';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: { ...authHeaders(), ...(init?.headers ?? {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as any).error ?? `Request failed: ${res.status}`);
  return data as T;
}

export interface SiemConnectorConfig {
  id?: number;
  name: string;
  siem_type: 'splunk' | 'elastic' | 'qradar';
  url: string;
  auth_token: string;
  auth_type: string;
  extra_config: Record<string, any>;
  enabled: boolean;
}

export interface SiemConnectorStatus {
  id: number;
  name: string;
  siem_type: string;
  url: string;
  auth_token: string;
  auth_type: string;
  extra_config: string;
  enabled: number;
  last_push_at: string | null;
  last_push_status: string | null;
  last_push_alert_ts: string | null;
  created_at: string;
  updated_at: string;
}

export interface TestResult {
  success: boolean;
  status?: number;
  error?: string;
}

export interface PushResult {
  success: boolean;
  pushed: number;
  error?: string;
}

export const listSiemConnectors = (): Promise<SiemConnectorStatus[]> =>
  request('/siem');

export const getSiemConnector = (id: number): Promise<SiemConnectorStatus> =>
  request(`/siem/${id}`);

export const createSiemConnector = (data: Omit<SiemConnectorConfig, 'id'>): Promise<SiemConnectorStatus> =>
  request('/siem', {
    method: 'POST',
    body: JSON.stringify({
      ...data,
      extra_config: JSON.stringify(data.extra_config),
      enabled: data.enabled ? 1 : 0,
    }),
  });

export const updateSiemConnector = (id: number, data: Partial<SiemConnectorConfig>): Promise<SiemConnectorStatus> =>
  request(`/siem/${id}`, {
    method: 'PUT',
    body: JSON.stringify({
      ...data,
      ...(data.extra_config !== undefined ? { extra_config: JSON.stringify(data.extra_config) } : {}),
      ...(data.enabled !== undefined ? { enabled: data.enabled ? 1 : 0 } : {}),
    }),
  });

export const deleteSiemConnector = (id: number): Promise<void> =>
  request(`/siem/${id}`, { method: 'DELETE' });

export const testSiemConnector = (id: number): Promise<TestResult> =>
  request(`/siem/${id}/test`, { method: 'POST', body: '{}' });

export const pushSiemAlerts = (id: number, alerts: any[] = []): Promise<PushResult> =>
  request(`/siem/${id}/push`, { method: 'POST', body: JSON.stringify({ alerts }) });
