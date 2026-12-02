import { API_BASE, getJson, postJson, deleteJson, buildProxyUrl } from './fetchClient';
import { getToken } from './authApi';
import {
  AttackResponse,
  DeauthAttackParams,
  BeaconFloodAttackParams,
  AuthFloodAttackParams,
  JamAttackParams,
  ManaAttackParams,
  ManaStatus,
  WpsAttackParams,
  ActiveAttacksResponse,
  HostapdCertInfo,
  AclManageRequest,
  ManaWpsStatus,
  ManaLogsResponse,
  ForwardingStatus,
} from '../types/attack';

const get = getJson;
const post = postJson;

// device_id is optional — when omitted the proxy uses the first enabled device.
// Pass _best_device_id from an AP/client record for precise routing.

// ============ 1. Deauthentication Attack ============
export const startDeauthAttack = (params: DeauthAttackParams & { device_id?: number }): Promise<AttackResponse> =>
  post(`${API_BASE}/proxy/attacks/deauth`, params);

// ============ 2. Beacon Flood Attack ============
export const startBeaconFloodAttack = (params: BeaconFloodAttackParams & { device_id?: number }): Promise<AttackResponse> =>
  post(`${API_BASE}/proxy/attacks/beacon_flood`, params);

// ============ 3. Authentication Flood Attack ============
export const startAuthFloodAttack = (params: AuthFloodAttackParams & { device_id?: number }): Promise<AttackResponse> =>
  post(`${API_BASE}/proxy/attacks/auth_flood`, params);

// ============ 5. Channel Jamming Attack ============
export const startJamAttack = (params: JamAttackParams & { device_id?: number }): Promise<AttackResponse> =>
  post(`${API_BASE}/proxy/attacks/jam`, params);

// ============ 6. MANA/Karma Attack ============
export const startManaAttack = (params: ManaAttackParams & { device_id?: number }): Promise<AttackResponse> =>
  post(`${API_BASE}/proxy/attacks/mana`, params);

export const stopManaAttack = (iface?: string, deviceId?: number): Promise<AttackResponse> =>
  post(`${API_BASE}/proxy/attacks/mana/stop`, { interface: iface, device_id: deviceId });

// [U3] DHCP server stop (the agent also removes its iptables / dnsmasq state).
export const stopDhcpServer = (iface: string, deviceId?: number): Promise<AttackResponse> =>
  post(`${API_BASE}/proxy/dhcp/stop`, { interface: iface, ...(deviceId ? { device_id: deviceId } : {}) });

export const getManaStatus = (interfaceName: string, deviceId?: number): Promise<ManaStatus> =>
  get(buildProxyUrl(`/proxy/attacks/mana/${encodeURIComponent(interfaceName)}/status`, deviceId));

export const pingHostapd = (interfaceName: string, deviceId?: number): Promise<{ alive: boolean; interface: string }> =>
  get(buildProxyUrl(`/proxy/attacks/mana/${encodeURIComponent(interfaceName)}/ping`, deviceId));

export const getManaEventLog = (interfaceName: string, deviceId?: number): Promise<{ events: any[] }> =>
  get(buildProxyUrl(`/proxy/attacks/mana/${encodeURIComponent(interfaceName)}/events`, deviceId));

// [A1] Captured-log dump: handshake summary, EAP credentials, raw mana_creds
// lines, and a per-event SSID probe-response timeline. Used by the rogue-AP
// "Captured Logs" panel.
export const getManaLogs = (interfaceName: string, deviceId?: number): Promise<ManaLogsResponse> =>
  get(buildProxyUrl(`/proxy/attacks/mana/${encodeURIComponent(interfaceName)}/logs`, deviceId));

// [A2] Download the mana_wpa.hccapx capture file. With both `bssid` and
// `clientMac` undefined, the agent returns the entire file; with either set,
// the agent filters to matching lines (case-insensitive, colon optional).
// Triggers a browser download via a hidden <a> click.
export const downloadManaHandshakes = async (
  interfaceName: string,
  opts?: { bssid?: string; clientMac?: string; deviceId?: number },
): Promise<{ success: boolean; filename: string }> => {
  const token = getToken();
  const headers: HeadersInit = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const params = new URLSearchParams();
  if (opts?.bssid) params.set('bssid', opts.bssid);
  if (opts?.clientMac) params.set('client_mac', opts.clientMac);
  if (opts?.deviceId !== undefined) params.set('device_id', String(opts.deviceId));
  const qs = params.toString() ? `?${params.toString()}` : '';
  const url = `${API_BASE}/proxy/attacks/mana/${encodeURIComponent(interfaceName)}/handshakes/download${qs}`;

  const res = await fetch(url, { headers });
  if (!res.ok) {
    if (res.status === 404) throw new Error('No handshakes captured yet');
    throw new Error(`Download failed: ${res.status} ${res.statusText}`);
  }

  const contentDisposition = res.headers.get('Content-Disposition');
  let filename = 'mana_wpa.hc22000';
  if (contentDisposition) {
    const m = contentDisposition.match(/filename="?([^"]+)"?/);
    if (m) filename = m[1];
  }

  const blob = await res.blob();
  const objectUrl = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.URL.revokeObjectURL(objectUrl);
  return { success: true, filename };
};

// ============ 8. WPS Bruteforce Attack ============
export const startWpsAttack = (params: WpsAttackParams & { device_id?: number }): Promise<AttackResponse> =>
  post(`${API_BASE}/proxy/attacks/wps`, params);

// ============ Active Attacks ============
export const getActiveAttacks = (deviceId?: number): Promise<ActiveAttacksResponse> =>
  get(buildProxyUrl('/proxy/attacks/active', deviceId));

export const stopAttackById = (attackId: string, deviceId?: number): Promise<AttackResponse> =>
  post(`${API_BASE}/proxy/attacks/stop`, { device_id: deviceId, attack_id: attackId });

// ============ MANA Hostapd Control ============
export const deauthManaClient = (iface: string, mac: string, deviceId?: number): Promise<AttackResponse> =>
  post(`${API_BASE}/proxy/attacks/mana/deauth`, { interface: iface, mac, device_id: deviceId });

export const disassociateManaClient = (iface: string, mac: string, deviceId?: number): Promise<AttackResponse> =>
  post(`${API_BASE}/proxy/attacks/mana/disassociate`, { interface: iface, mac, device_id: deviceId });

export const pollManaClient = (iface: string, mac: string, deviceId?: number): Promise<AttackResponse> =>
  post(`${API_BASE}/proxy/attacks/mana/poll`, { interface: iface, mac, device_id: deviceId });

export const manageManaAcl = (params: AclManageRequest & { device_id?: number }): Promise<AttackResponse> =>
  post(`${API_BASE}/proxy/attacks/mana/acl`, params);

export const enableManaAp = (iface: string, deviceId?: number): Promise<AttackResponse> =>
  post(`${API_BASE}/proxy/attacks/mana/enable`, { interface: iface, device_id: deviceId });

export const disableManaAp = (iface: string, deviceId?: number): Promise<AttackResponse> =>
  post(`${API_BASE}/proxy/attacks/mana/disable`, { interface: iface, device_id: deviceId });

export const stopManaAp = (iface: string, deviceId?: number): Promise<AttackResponse> =>
  post(`${API_BASE}/proxy/attacks/mana/stop-ap`, { interface: iface, device_id: deviceId });

// ============ MANA WPS Control ============
export const manaWpsPin = (iface: string, uuid: string, pin: string, deviceId?: number): Promise<AttackResponse> =>
  post(`${API_BASE}/proxy/attacks/mana/wps/pin`, { interface: iface, uuid, pin, device_id: deviceId });

export const manaWpsCheckPin = (iface: string, pin: string, deviceId?: number): Promise<AttackResponse> =>
  post(`${API_BASE}/proxy/attacks/mana/wps/check`, { interface: iface, pin, device_id: deviceId });

export const manaWpsPbc = (iface: string, deviceId?: number): Promise<AttackResponse> =>
  post(`${API_BASE}/proxy/attacks/mana/wps/pbc`, { interface: iface, device_id: deviceId });

export const manaWpsCancel = (iface: string, deviceId?: number): Promise<AttackResponse> =>
  post(`${API_BASE}/proxy/attacks/mana/wps/cancel`, { interface: iface, device_id: deviceId });

export const getManaWpsStatus = (iface: string, deviceId?: number): Promise<ManaWpsStatus> =>
  get(buildProxyUrl(`/proxy/attacks/mana/${encodeURIComponent(iface)}/wps/status`, deviceId));

// ============ Clear data (mana) ============
export const clearEapCredentials = (iface: string, deviceId?: number): Promise<{ success: boolean }> =>
  post(`${API_BASE}/proxy/attacks/mana/clear/eap`, { interface: iface, device_id: deviceId });

export const clearHistoricalClients = (iface: string, deviceId?: number): Promise<{ success: boolean }> =>
  post(`${API_BASE}/proxy/attacks/mana/clear/clients`, { interface: iface, device_id: deviceId });

export const clearEventLog = (iface: string, deviceId?: number): Promise<{ success: boolean }> =>
  post(`${API_BASE}/proxy/attacks/mana/clear/events`, { interface: iface, device_id: deviceId });

// ============ Hostapd Certificates (local backend, not proxied to agent) ============
export const listHostapdCerts = (): Promise<{ success: boolean; certs: HostapdCertInfo[] }> =>
  get(`${API_BASE}/certs`);

export const generateHostapdCerts = (params: { name?: string; cn?: string; country?: string; org?: string; key_size?: number; days?: number }): Promise<AttackResponse> =>
  post(`${API_BASE}/certs/generate`, params);

export const deleteHostapdCerts = (name: string): Promise<void> =>
  deleteJson(`${API_BASE}/certs/${encodeURIComponent(name)}`);

export const uploadHostapdCerts = async (formData: FormData): Promise<AttackResponse> => {
  const token = getToken();
  const res = await fetch(`${API_BASE}/certs/upload`, {
    method: 'POST',
    headers: token ? { 'Authorization': `Bearer ${token}` } : {},
    body: formData,
  });
  return res.json();
};

// ── DHCP ──────────────────────────────────────────────────────────────────────

export const getDhcpInterfaceInfo = (iface: string, deviceId?: number): Promise<any> =>
  get(buildProxyUrl(`/proxy/dhcp/${encodeURIComponent(iface)}/info`, deviceId));

export const startDhcpServer = (params: object, deviceId?: number): Promise<any> =>
  post(`${API_BASE}/proxy/dhcp/start`, { ...params, ...(deviceId ? { device_id: deviceId } : {}) });

// ── NAT/Forwarding (D13) ────────────────────────────────────────────────────

export const startForwarding = (
  params: { ap_interface: string; wan_interface: string },
  deviceId?: number,
): Promise<{ success: boolean; message: string }> =>
  post(`${API_BASE}/proxy/network/forward/start`, { ...params, ...(deviceId ? { device_id: deviceId } : {}) });

export const stopForwarding = (
  apInterface: string,
  deviceId?: number,
): Promise<{ success: boolean; message: string }> =>
  post(`${API_BASE}/proxy/network/forward/stop`, { ap_interface: apInterface, ...(deviceId ? { device_id: deviceId } : {}) });

export const getForwardingStatus = (deviceId?: number): Promise<ForwardingStatus> =>
  get(buildProxyUrl('/proxy/network/forward/status', deviceId));

// ── tcpdump packet capture ────────────────────────────────────────────────────

export interface TcpdumpStatus {
  active: boolean;
  file: string | null;
  size_bytes: number;
}

export const startTcpdump = (
  params: { interface: string; filter?: string },
  deviceId?: number,
): Promise<{ success: boolean; message: string; pid?: number; file?: string }> =>
  post(`${API_BASE}/proxy/capture/tcpdump/start`, { ...params, ...(deviceId ? { device_id: deviceId } : {}) });

export const stopTcpdump = (
  iface: string,
  deviceId?: number,
): Promise<{ success: boolean; message: string }> =>
  post(`${API_BASE}/proxy/capture/tcpdump/stop`, { interface: iface, ...(deviceId ? { device_id: deviceId } : {}) });

export const getTcpdumpStatus = (iface: string, deviceId?: number): Promise<TcpdumpStatus> =>
  get(buildProxyUrl(`/proxy/capture/tcpdump/${encodeURIComponent(iface)}/status`, deviceId));

// Returns the proxy URL for downloading the capture pcap (used with window.open).
export const tcpdumpDownloadUrl = (iface: string, deviceId?: number): string =>
  buildProxyUrl(`/proxy/capture/tcpdump/${encodeURIComponent(iface)}/download`, deviceId);

