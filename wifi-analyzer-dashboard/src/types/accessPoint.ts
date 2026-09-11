export interface AccessPoint {
  ssid: string;
  bssid: string;
  frequency: number;
  channel: number;
  signal_strength: number;
  security: string;
  bandwidth: string;
  last_seen?: string;
  ssid_hidden?: boolean;
  ssid_discovered_via?: string;
  /** IDs of capture devices that detected this AP (added by proxy aggregation) */
  _detected_by?: number[];
  /** ID of the capture device with the strongest signal (used for action routing) */
  _best_device_id?: number;
}

export interface AccessPointsResponse {
  access_points: AccessPoint[];
}

export interface FrequencyData {
  band: string;
  count: number;
  frequency: string;
}

export interface SignalMeasurement {
  timestamp: string;
  signal_strength: number;
  latitude?: number;
  longitude?: number;
  /** ID of the capture device that recorded this measurement (added by proxy) */
  _device_id?: number;
}

export interface ConnectedClient {
  mac_address: string;
  signal_strength: number;
  connected_duration: number;
  data_transmitted: number;
  data_received: number;
  last_seen: string;
  first_seen?: string;
  power_save_mode?: boolean;
}

export interface AccessPointDetail {
  ssid: string;
  bssid: string;
  frequency: number;
  channel: number;
  signal_strength: number;
  security: string;
  bandwidth: string;
  vendor: string;
  first_seen: string;
  last_seen: string;
  beacon_interval: number;
  wps_enabled: boolean;
  wps_locked: boolean;
  wps_device_name?: string;
  wps_manufacturer?: string;
  wps_model?: string;
  wps_model_number?: string;
  wps_serial_number?: string;
  encryption_cipher: string;
  authentication_method: string;
  max_data_rate: string;
  supported_rates: string[];
  country_code: string;
  country_environment?: string;
  signal_history: SignalMeasurement[];
  connected_clients: ConnectedClient[];
  beacon_count: number;
  data_packets: number;
  management_packets: number;
  control_packets: number;
  retry_rate: number;
  channel_utilization: number;
  capabilities: string[];
  extended_capabilities: string[];
  ht_capabilities?: string[];
  vht_capabilities?: string[];
  he_capabilities?: string[];
  mfp_required?: boolean;
  mfp_capable?: boolean;
  ssid_hidden?: boolean;
  ssid_discovered_via?: string;
}

export interface AccessPointDetailResponse {
  access_point: AccessPointDetail;
  _detected_by?: number[];
  _best_device_id?: number;
}
