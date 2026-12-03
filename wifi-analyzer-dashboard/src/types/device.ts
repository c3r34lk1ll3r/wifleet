export interface WifiInterface {
  name: string;
  mac_address: string;
  mode: 'monitor' | 'managed' | 'master' | 'ad-hoc' | 'mesh' | 'unknown';
  driver: string;
  chipset?: string;
  tx_power?: number;
  supports_monitor?: boolean;
}

export interface DeviceInfo {
  interfaces: WifiInterface[];
  ip_address: string;
  current_channel: number;
  frequency_band: '2.4GHz' | '5GHz' | 'dual';
  scanning: boolean;
  hostname?: string;
  uptime?: number;
  /** [U4] Agent crate version (agents before U4 don't send it). */
  agent_version?: string;
}

export interface ScanConfig {
  band: '2.4GHz' | '5GHz' | 'all';
  interface: string;
  dwell_time?: number;
}

export interface ChannelConfig {
  channel: number;
  band: '2.4GHz' | '5GHz';
  interface: string;
}

export interface HoppingConfig {
  interface: string;
  band: '2.4GHz' | '5GHz' | 'all';
  dwell_time: number; // in milliseconds for API
}

export interface HoppingStatus {
  is_hopping: boolean;
  interface: string | null;
  band: '2.4GHz' | '5GHz' | 'all' | null;
  current_channel?: number;
  dwell_time?: number; // in milliseconds
}
