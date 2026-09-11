export interface Probe {
  client_mac: string;
  ssid: string;
  signal_strength: number;
  timestamp: string;
  frequency: number;
  sequence_number: number;
  supported_rates?: number[];
  ht_capabilities?: boolean;
  vht_capabilities?: boolean;
  _detected_by?: number[];
}

export interface ProbesResponse {
  probes: Probe[];
}

export interface ClientStats {
  client_mac: string;
  probe_count: number;
  ssids_searched: string[];
  avg_signal_strength: number;
  last_seen: string;
}

export interface LocationHistory {
  timestamp: string;
  latitude?: number;
  longitude?: number;
  signal_strength: number;
  ssid?: string;
  /** ID of the capture device that recorded this measurement (added by proxy) */
  _device_id?: number;
}

export interface AssociatedAP {
  bssid: string;
  ssid: string;
  first_seen: string;
  last_seen: string;
  connection_count: number;
  total_duration: number;
  avg_signal_strength: number;
  data_transmitted: number;
  data_received: number;
}

export interface DeviceFingerprint {
  manufacturer: string;
}

export interface ClientDetail {
  client_mac: string;
  vendor: string;
  first_seen: string;
  last_seen: string;
  total_probes: number;
  unique_ssids: number;
  broadcast_probes: number;
  directed_probes: number;
  avg_signal_strength: number;
  signal_history: LocationHistory[];
  ssids_searched: string[];
  associated_aps: AssociatedAP[];
  device_fingerprint: DeviceFingerprint;
  randomized_mac: boolean;
  privacy_features: string[];
  power_save_mode: boolean;
  supported_rates: string[];
  capabilities: string[];
  last_connected_ap?: string;
  total_packets_sent: number;
  total_packets_received: number;
  total_data_transmitted: number;
  total_data_received: number;
  average_session_duration: number;
  roaming_count: number;
}

export interface ClientDetailResponse {
  client: ClientDetail;
  _best_device_id?: number;
  _detected_by?: number[];
}
