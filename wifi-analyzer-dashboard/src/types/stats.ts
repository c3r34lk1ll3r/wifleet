// [F5] GET /api/proxy/stats — counts without the lists. Across several devices
// APs, clients and probes are de-duplicated like the merged lists (a client seen
// by two sensors counts once); handshakes and alerts are summed.

export interface StatsCounts {
  access_points: number;
  clients: number;
  probes: number;
  handshakes: number;
  alerts_total: number;
  alerts_active: number;
}

export interface DeviceStats extends Partial<StatsCounts> {
  device_id: number;
  device_name: string;
  online: boolean;
  error?: string;
}

export interface StatsResponse extends StatsCounts {
  devices: DeviceStats[];
  _warnings?: string[];
}
