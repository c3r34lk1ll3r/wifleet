import { API_BASE, getJson, postJson, putJson, deleteJson, buildProxyUrl } from './fetchClient';

export interface WhitelistEntry {
  id: string;
  ssid: string;
  bssid?: string;
  security?: string;
  channel?: number;
  added_at: string;
  notes?: string;
}

export interface AddWhitelistEntry {
  ssid: string;
  bssid?: string;
  security?: string;
  channel?: number;
  notes?: string;
}

export interface UpdateWhitelistEntry {
  bssid?: string;
  security?: string;
  channel?: number | null;
  notes?: string;
}

export type AlertType =
  | 'evil_twin'
  | 'downgrade_attack'
  | 'suspicious_channel'
  | 'unknown_ssid'
  | 'karma_attack'
  | 'deauth_flood'
  | 'beacon_flood'
  | 'auth_flood'
  | 'wps_bruteforce'
  | 'disassoc_flood'
  | 'probe_flood'
  | 'ssid_spoofing'
  | 'rapid_bssid_change'
  | 'null_probe_resp'
  | 'assoc_flood'
  | 'rts_cts_abuse'
  | 'pmkid_attack'
  | 'client_targeted_deauth'
  | 'probe_resp_flood'
  | 'hidden_ssid_enum'
  | 'signal_anomaly';

export type Severity = 'high' | 'medium' | 'low';

export interface RogueAlert {
  id: string;
  alert_type: AlertType;
  ssid: string;
  bssid: string;
  details: string;
  severity: Severity;
  timestamp: string;
  dismissed: boolean;
  extra?: Record<string, any>;
}

export interface AlertsResponse {
  alerts: RogueAlert[];
  total: number;
  active: number;
}

export interface RogueDetectionConfig {
  alert_unknown_ssids: boolean;
  karma_threshold: number;
  // Per-attack toggles
  detect_evil_twin: boolean;
  detect_downgrade: boolean;
  detect_suspicious_channel: boolean;
  detect_karma: boolean;
  detect_deauth_flood: boolean;
  detect_beacon_flood: boolean;
  detect_auth_flood: boolean;
  detect_wps_bruteforce: boolean;
  detect_disassoc_flood: boolean;
  detect_probe_flood: boolean;
  detect_ssid_spoofing: boolean;
  detect_rapid_bssid_change: boolean;
  detect_null_probe_resp: boolean;
  detect_assoc_flood: boolean;
  detect_rts_cts_abuse: boolean;
  detect_pmkid_attack: boolean;
  detect_client_targeted_deauth: boolean;
  detect_probe_resp_flood: boolean;
  detect_hidden_ssid_enum: boolean;
  detect_signal_anomaly: boolean;
  // Thresholds
  deauth_threshold: number;
  deauth_window_secs: number;
  beacon_flood_threshold: number;
  beacon_flood_window_secs: number;
  auth_flood_threshold: number;
  auth_flood_window_secs: number;
  wps_threshold: number;
  wps_window_secs: number;
  disassoc_threshold: number;
  disassoc_window_secs: number;
  probe_flood_threshold: number;
  probe_flood_window_secs: number;
  rapid_bssid_threshold: number;
  rapid_bssid_window_secs: number;
  null_probe_resp_threshold: number;
  null_probe_resp_window_secs: number;
  assoc_flood_threshold: number;
  assoc_flood_window_secs: number;
  rts_cts_threshold: number;
  rts_cts_window_secs: number;
  pmkid_threshold: number;
  pmkid_window_secs: number;
  client_deauth_threshold: number;
  client_deauth_window_secs: number;
  probe_resp_flood_threshold: number;
  probe_resp_flood_window_secs: number;
  hidden_ssid_enum_threshold: number;
  hidden_ssid_enum_window_secs: number;
  signal_anomaly_deviation: number;
  signal_anomaly_min_samples: number;
  signal_anomaly_consecutive: number;
}

export interface KarmaEntries {
  entries: Record<string, string[]>;
}

// device_id is optional — proxy falls back to first enabled device when omitted.

// ── Whitelist ────────────────────────────────────────────────────────────────

export const getWhitelist = (deviceId?: number): Promise<{ entries: WhitelistEntry[] }> =>
  getJson(buildProxyUrl('/proxy/rogue/whitelist', deviceId));

export const addWhitelistEntry = (
  entry: AddWhitelistEntry,
  deviceId?: number
): Promise<WhitelistEntry> =>
  postJson(`${API_BASE}/proxy/rogue/whitelist`, { ...entry, ...(deviceId ? { device_id: deviceId } : {}) });

export const updateWhitelistEntry = (
  id: string,
  entry: UpdateWhitelistEntry,
  deviceId?: number
): Promise<WhitelistEntry> =>
  putJson(`${API_BASE}/proxy/rogue/whitelist/${id}`, { ...entry, ...(deviceId ? { device_id: deviceId } : {}) });

export const deleteWhitelistEntry = (id: string, deviceId?: number): Promise<void> =>
  deleteJson(`${API_BASE}/proxy/rogue/whitelist/${id}`, deviceId ? { device_id: deviceId } : undefined);

// ── Alerts ───────────────────────────────────────────────────────────────────

export const getAlerts = (activeOnly = true, deviceId?: number): Promise<AlertsResponse> => {
  const params = new URLSearchParams();
  if (activeOnly) params.set('dismissed', 'false');
  if (deviceId) params.set('device_id', String(deviceId));
  const qs = params.toString();
  return getJson(`${API_BASE}/proxy/rogue/alerts${qs ? `?${qs}` : ''}`);
};

export const dismissAlert = (id: string, deviceId?: number): Promise<void> =>
  postJson(`${API_BASE}/proxy/rogue/alerts/${id}/dismiss`, deviceId ? { device_id: deviceId } : {});

export const clearAllAlerts = (deviceId?: number): Promise<void> =>
  deleteJson(`${API_BASE}/proxy/rogue/alerts`, deviceId ? { device_id: deviceId } : undefined);

export const deleteAlert = (id: string, deviceId?: number): Promise<void> =>
  deleteJson(buildProxyUrl(`/proxy/rogue/alerts/${id}`, deviceId));

// ── Config ───────────────────────────────────────────────────────────────────

export const getDetectionConfig = (deviceId?: number): Promise<RogueDetectionConfig> =>
  getJson(buildProxyUrl('/proxy/rogue/config', deviceId));

export const updateDetectionConfig = (
  config: Partial<RogueDetectionConfig>,
  deviceId?: number
): Promise<RogueDetectionConfig> =>
  postJson(`${API_BASE}/proxy/rogue/config`, { ...config, ...(deviceId ? { device_id: deviceId } : {}) });

// ── Karma ────────────────────────────────────────────────────────────────────

export const getKarmaEntries = (deviceId?: number): Promise<KarmaEntries> =>
  getJson(buildProxyUrl('/proxy/rogue/karma', deviceId));
