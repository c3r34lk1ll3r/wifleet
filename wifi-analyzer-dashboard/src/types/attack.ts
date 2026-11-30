// Attack Types and Interfaces

export interface AttackResponse {
  success?: boolean;
  status?: string;
  message?: string;
  attack_id?: string;
  attack_ids?: string[];
}

export interface AttackStatus {
  active: boolean;
  attack_type: string;
  started_at?: string;
  packets_sent?: number;
  targets?: string[];
}

export interface ActiveAttack {
  id: string;
  attack_type: string;
  target?: string | null;
  interface?: string | null;
  started_at: string;
  _device_id?: number;
  _device_name?: string;
}

export interface ActiveAttacksResponse {
  success: boolean;
  count: number;
  attacks: ActiveAttack[];
}

// 1. Deauthentication Attack
export interface DeauthAttackParams {
  interface: string;
  bssid: string;
  client_mac?: string;  // optional, broadcast if omitted
  count?: number;       // optional, continuous if omitted
  reason?: number;      // optional, default: 7
}

// 2. Disassociation Attack
export interface DisassocAttackParams {
  interface: string;
  bssid: string;
  client_mac?: string;
  count?: number;       // 0 = continuous
  reason?: number;
  speed?: number;       // packets/sec
  channel?: number;
}

// 3. Beacon Flood Attack
export interface BeaconFloodAttackParams {
  interface: string;
  ssid?: string;        // optional, random if omitted
  bssid?: string;
  count?: number;       // number of fake APs (default: 50)
  speed?: number;       // packets/sec
  channel?: number;
  wpa?: boolean;        // advertise WPA (default: false/open)
}

// 4. Authentication Flood Attack
export interface AuthFloodAttackParams {
  interface: string;
  bssid?: string;       // optional, all APs if omitted
  source_mac?: string;
  mac_mode?: 'random' | 'sequential' | 'fixed';
  speed?: number;       // packets/sec
  burst_count?: number; // auth packets per burst
  channel?: number;
  use_real_oui?: boolean;
  intelligent?: boolean; // intelligent DoS mode
}

// 5. Channel Jamming Attack
export interface JamAttackParams {
  interface: string;
  channel?: number;
  channels?: number[];  // hop between channels
  mode?: 'deauth' | 'beacon' | 'cts' | 'combined';
  target_bssid?: string;
  intensity?: 'low' | 'medium' | 'high' | 'extreme';
  speed?: number;       // custom packets/sec
  dwell_time?: number;  // ms per channel if hopping
  tkip_exploit?: boolean;
}

// 6. MANA/Karma Attack (Rogue AP)
export interface ManaAttackParams {
  interface: string;
  channel: number;
  ssid: string;
  loud_mode: boolean;
  capture_credentials: boolean;
  bssid?: string;
  security?: string;
  password?: string;
  karma_enabled?: boolean;
  karma_loud_interval?: number;
  karma_ssid_list?: string[];
  eap_enabled?: boolean;
  cert_name?: string;
  eap_methods?: string[];
  inner_auth_methods?: string[];
  eap_users?: { identity: string; password: string }[];
}

export interface ManaConnectedClient {
  mac_address: string;
  signal_strength: number;
  connected_time: string;
  disconnected_time: string | null;
  inactive_time: number;
  rx_bytes: number;
  tx_bytes: number;
  rx_packets: number;
  tx_packets: number;
  vendor?: string;
  is_connected: boolean;
  // [D30] SSID the client put in its Association Request (captured from
  // hostapd's KARMA-ASSOC event). Relevant for Karma attacks where one BSSID
  // can serve multiple SSIDs.
  attempted_ssid?: string | null;
}

export interface ManaHandshake {
  bssid: string;
  client_mac: string;
  ssid: string;
  message_pair: string;
}

export interface EapCredential {
  identity: string;
  method: string;
  challenge?: string;
  response?: string;
  password?: string;
  hashcat_cmd?: string;
  client_mac: string;
  timestamp: string;
}

export interface ManaCapturedData {
  handshakes_captured: number;
  handshake_file?: string;
  handshakes?: ManaHandshake[];
  credentials_captured: number;
  credentials_file?: string;
  probed_ssids: string[];
  eap_credentials?: EapCredential[];
}

export interface ManaWpsStatus {
  status: string;
  last_pin?: string;
}

// [A1] Per-event SSID probe-response entry from the rogue AP's event log.
export interface SsidProbeLogEntry {
  timestamp: string;
  ssid: string;
  client_mac: string;
}

// [A1] Response shape of GET /api/attack/mana/{interface}/logs — exposes
// captured credential entries, handshake summary, and the SSID probe log
// in addition to the connected-client snapshot.
export interface ManaLogsResponse {
  probed_ssids: string[];
  connected_clients: { ssid: string; client_mac: string; timestamp: string }[];
  ssid_probe_log: SsidProbeLogEntry[];
  handshakes: ManaHandshake[];
  handshakes_count: number;
  handshake_file?: string | null;
  handshake_file_size?: number | null;
  eap_credentials: EapCredential[];
  raw_credentials: string[];
  raw_credentials_count: number;
  raw_credentials_truncated: boolean;
  credentials_file?: string | null;
  _offline?: boolean;
}

export interface EventLogEntry {
  timestamp: string;
  event_type: string;
  message: string;
  details?: string;
}

export interface ManaStatus {
  running: boolean;
  state?: string;
  interface?: string;
  ssid?: string;
  bssid?: string;
  channel?: number;
  frequency?: number;
  security?: string;
  karma_enabled?: boolean;
  loud_mode?: boolean;
  karma_loud_interval?: number;
  karma_ssid_list?: string[];
  karma_ssid_count?: number;
  eap_enabled?: boolean;
  eap_credentials?: EapCredential[];
  num_sta_associated?: number;
  num_sta_authenticated?: number;
  wps_status?: ManaWpsStatus;
  connected_clients: ManaConnectedClient[];
  historical_clients: ManaConnectedClient[];
  client_count: number;
  total_clients_seen: number;
  captured_data?: ManaCapturedData;
  event_log?: EventLogEntry[];
}

export interface HostapdCertInfo {
  name: string;
  subject: string;
  issuer: string;
  not_before: string;
  not_after: string;
  has_ca: boolean;
  has_server: boolean;
  has_key: boolean;
  has_dh: boolean;
  source?: string;
}

// [D13] NAT/forwarding status from agent
export interface ForwardingPair {
  ap_interface: string;
  wan_interface: string;
}

export interface ForwardingStatus {
  ip_forward_enabled: boolean;
  active_pairs: ForwardingPair[];
}

export interface AclManageRequest {
  interface: string;
  action: 'ADD' | 'DEL' | 'SHOW' | 'CLEAR';
  list_type: 'accept' | 'deny';
  mac?: string;
}

export interface ManaLogs {
  logs: string[];
  connected_clients: string[];
  captured_credentials: Array<{
    username: string;
    password: string;
    timestamp: string;
  }>;
}

// 7. Evil Twin (Create AP)
export interface CreateApAttackParams {
  interface: string;
  ssid: string;
  bssid?: string;
  security?: 'open' | 'wpa' | 'wpa2' | 'wpa3';
  password?: string;    // required for WPA/WPA2/WPA3
  channel: number;
}

export interface CreateApClients {
  clients: Array<{
    mac_address: string;
    ip_address: string;
    hostname?: string;
    connected_at: string;
  }>;
}

// 8. WPS Bruteforce Attack
export interface WpsAttackParams {
  interface: string;
  bssid: string;
  channel?: number;     // optional, auto-detect
  pin?: string;         // optional, specific PIN to try
  delay?: number;       // delay between attempts (sec)
  lock_delay?: number;  // delay after lock detection
  timeout?: number;     // timeout per attempt
  no_nacks?: boolean;
  eap_terminate?: boolean;
  pixie_dust?: boolean; // use Pixie Dust attack
}

export interface WpsStatus {
  active: boolean;
  bssid: string;
  pins_tried: number;
  current_pin?: string;
  locked: boolean;
  lock_time_remaining?: number;
  pixie_dust_result?: string;
  success?: boolean;
  found_pin?: string;
}

// 9. Handshake Cracking
export interface CrackAttackParams {
  capture_file: string;
  wordlist?: string;
  bssid?: string;
  tool?: 'hashcat' | 'aircrack' | 'auto';
  attack_mode?: number; // 0=dict, 3=bruteforce, 6=hybrid
  mask?: string;        // for bruteforce
  rules?: string;
  session?: string;     // for resuming
  workload?: 1 | 2 | 3 | 4; // 1=low, 2=default, 3=high, 4=insane
  show_only?: boolean;  // just show cracked passwords
}

export interface CrackStatus {
  active: boolean;
  session: string;
  progress: number;     // percentage
  speed: string;        // hashes/sec
  time_elapsed: string;
  time_remaining: string;
  candidates_tried: number;
  status: 'running' | 'exhausted' | 'cracked' | 'stopped';
  cracked_password?: string;
}

// Attack type enum for UI
export type AttackType =
  | 'deauth'
  | 'disassoc'
  | 'beacon_flood'
  | 'auth_flood'
  | 'jam'
  | 'mana'
  | 'wps'
  | 'crack';

export const AttackInfo: Record<AttackType, { name: string; description: string; category: string }> = {
  deauth: {
    name: 'Deauthentication',
    description: 'Send deauth frames to disconnect clients from an AP',
    category: 'DoS'
  },
  disassoc: {
    name: 'Disassociation',
    description: 'Send disassociation frames to disconnect clients',
    category: 'DoS'
  },
  beacon_flood: {
    name: 'Beacon Flood',
    description: 'Create multiple fake access points to confuse clients',
    category: 'DoS'
  },
  auth_flood: {
    name: 'Authentication Flood',
    description: 'Flood APs with authentication requests',
    category: 'DoS'
  },
  jam: {
    name: 'Channel Jamming',
    description: 'Jam wireless channels with various packet types',
    category: 'DoS'
  },
  mana: {
    name: 'MANA/Karma (Rogue AP)',
    description: 'Create rogue AP to capture credentials',
    category: 'Rogue AP'
  },
  wps: {
    name: 'WPS Bruteforce',
    description: 'Attack WPS-enabled routers with PIN bruteforce',
    category: 'Cracking'
  },
  crack: {
    name: 'Handshake Cracking',
    description: 'Crack captured handshakes with wordlist/bruteforce',
    category: 'Cracking'
  }
};
