import { API_BASE, authHeaders } from './fetchClient';

export type ReportSection =
  | 'summary'
  | 'access_points'
  | 'clients'
  | 'handshakes'
  | 'probes'
  | 'rogue_alerts'
  | 'attacks'
  | 'findings';

export const ALL_SECTIONS: ReportSection[] = [
  'summary',
  'access_points',
  'clients',
  'handshakes',
  'probes',
  'rogue_alerts',
  'attacks',
  'findings',
];

export const SECTION_LABELS: Record<ReportSection, string> = {
  summary: 'Executive Summary',
  access_points: 'Access Points',
  clients: 'Stations / Clients',
  handshakes: 'Captured Handshakes',
  probes: 'Probe Requests',
  rogue_alerts: 'Rogue / Threat Alerts',
  attacks: 'Attack Activity Log',
  findings: 'Findings & Recommendations',
};

export interface ReportSummary {
  ap_count: number;
  client_count: number;
  handshake_count: number;
  probe_count: number;
  alert_count: number;
  active_alerts: number;
  attack_count: number;
  open_aps: number;
  wep_aps: number;
  wpa_personal: number;
  wpa_enterprise: number;
  wpa3_aps: number;
  wps_enabled: number;
  hidden_ssid_probes: number;
  finding_counts: Record<'critical' | 'high' | 'medium' | 'low' | 'info', number>;
}

export interface ReportRecord {
  id: number;
  title: string;
  operator: string;
  scope: string;
  created_at: string;
  time_from: string | null;
  time_to: string | null;
  device_ids: number[];
  sections: ReportSection[];
  summary: ReportSummary;
  status: string;
  formats: { html: boolean; pdf: boolean };
}

export interface CreateReportInput {
  title: string;
  operator: string;
  scope: string;
  device_ids: number[];
  sections: ReportSection[];
  time_from: string | null;
  time_to: string | null;
  format: 'pdf' | 'html' | 'both';
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: { ...authHeaders(), ...(init?.headers ?? {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as any).error ?? `Request failed: ${res.status}`);
  return data as T;
}

export const listReports = (): Promise<ReportRecord[]> =>
  request('/reports');

export const createReport = (input: CreateReportInput): Promise<ReportRecord> =>
  request('/reports', {
    method: 'POST',
    body: JSON.stringify(input),
  });

export const deleteReport = (id: number): Promise<{ success: boolean }> =>
  request(`/reports/${id}`, { method: 'DELETE' });

export async function downloadReport(id: number, format: 'pdf' | 'html', filename: string): Promise<void> {
  const res = await fetch(`${API_BASE}/reports/${id}/download?format=${format}`, {
    headers: authHeaders(),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data as any).error ?? `Download failed: ${res.status}`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
