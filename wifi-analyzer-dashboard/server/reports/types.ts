/**
 * reports/types.ts — shared types for the report generator.
 *
 * The collector produces a `ReportData` object; the template consumes it.
 * Records keep their device origin via `_device_id` / `_device_name` so the
 * report can attribute each finding to a specific sensor (multidevice).
 */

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

export interface ReportRequest {
  title: string;
  operator: string;
  scope: string;
  device_ids: number[]; // empty = all enabled
  sections: ReportSection[];
  time_from: string | null; // ISO 8601 or null
  time_to: string | null;   // ISO 8601 or null
  format: 'pdf' | 'html' | 'both';
}

export interface DeviceEntry {
  id: number;
  name: string;
  online: boolean;
  info?: any;
  error?: string;
}

export interface Finding {
  severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
  category: string;
  title: string;
  description: string;
  evidence: string[];
  recommendation: string;
}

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
  finding_counts: Record<Finding['severity'], number>;
}

export interface ReportData {
  meta: {
    title: string;
    operator: string;
    scope: string;
    created_at: string;
    time_from: string | null;
    time_to: string | null;
    sections: ReportSection[];
    devices: DeviceEntry[];
  };
  summary: ReportSummary;
  access_points: any[];
  clients: any[];
  handshakes: any[];
  probes: any[];
  rogue_alerts: any[];
  attacks: any[];
  findings: Finding[];
}
