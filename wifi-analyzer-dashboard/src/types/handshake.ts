export interface Handshake {
  id: string;
  client_mac: string;
  ap_mac: string;
  ssid: string;
  timestamp: string;
  capture_type: "full" | "partial";
  message_pair: string;
  channel: number;
  encryption: string;
  anonce: string;
  snonce: string | null;
  pmkid: string | null;
  mic: "valid" | "invalid" | "pending";
  file_path: string;
  _device_id?: number;
}

export interface HandshakesResponse {
  handshakes: Handshake[];
}

export interface HandshakeStats {
  total: number;
  full_captures: number;
  partial_captures: number;
  valid_mic: number;
  pmkid_count: number;
  networks_captured: number;
  unique_clients: number;
}
