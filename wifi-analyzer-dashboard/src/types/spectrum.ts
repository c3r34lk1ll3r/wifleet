// [D29] Spectrum analysis / channel utilization types.
// Matches the shape returned by /api/proxy/channels/analysis, which fans out
// to the agent's /api/channels/analysis and merges per-channel aggregates.

export interface BandwidthMix {
  bw20: number;
  bw40: number;
  bw80: number;
  bw160: number;
}

export interface SecurityMix {
  open: number;
  wep: number;
  wpa: number;
  wpa2: number;
  wpa3: number;
  wpa_enterprise: number;
  other: number;
}

export interface OverlapEntry {
  channel: number;
  ap_count: number;
}

export interface ChannelStats {
  channel: number;
  frequency: number;
  band: '2.4GHz' | '5GHz' | 'Unknown';
  ap_count: number;
  hidden_ap_count: number;
  ssids: string[];
  avg_signal: number;
  max_signal: number;
  min_signal: number;
  avg_utilization: number;
  max_utilization: number;
  avg_retry_rate: number;
  total_beacons: number;
  total_data_packets: number;
  total_management_packets: number;
  bandwidth_mix: BandwidthMix;
  security_mix: SecurityMix;
  congestion_score: number;
  overlapping_channels: OverlapEntry[];
  /** Added by the proxy when multiple devices see the same channel. */
  _detected_by?: number[];
}

export interface ChannelAnalysisResponse {
  channels: ChannelStats[];
  total_aps: number;
  generated_at: string;
  _warnings?: string[];
}

export type SpectrumBand = '2.4GHz' | '5GHz' | 'both';
