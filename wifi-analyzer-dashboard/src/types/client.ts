export interface Client {
  client_mac: string;
  vendor: string;
  first_seen: string;
  last_seen: string;
  signal_strength: number;
  associated_aps: string[];
  randomized_mac: boolean;
  _detected_by?: number[];
}

export interface ClientsResponse {
  clients: Client[];
  count: number;
}
