// [B4] Shared types for rogue-ap tab components

import type { FormInstance } from "antd";
import type { ManaStatus, ActiveAttack, HostapdCertInfo, EapCredential, EventLogEntry, ManaLogsResponse } from "../../../types/attack";
import type { AccessPoint } from "../../../types/accessPoint";

export interface InterfaceOption {
  name: string;
  mode: string;
  // [D6] Whether the interface can be put into monitor mode (carried for
  // suitability hints in the Config dropdowns).
  supports_monitor?: boolean;
}

export interface DHCPLease {
  mac_address: string;
  ip_address: string;
  hostname: string;
  expires_at: string;
  vendor: string;
}

export interface DHCPInterfaceInfo {
  running: boolean;
  interface: string;
  pid: number;
  config_file: string;
  lease_file: string;
  active_leases: DHCPLease[];
  total_leases: number;
  range_start: string;
  range_end: string;
  gateway: string;
  dns_servers: string[];
}

export interface ConfigTabProps {
  rogueApForm: FormInstance;
  getAllInterfaces: () => InterfaceOption[];
  accessPoints: AccessPoint[];
  handleSecurityChange: (v: string) => void;
  needsPassword: boolean;
  securityType: string;
  karmaEnabled: boolean;
  handleKarmaChange: (checked: boolean) => void;
  handleLoudModeChange: (checked: boolean) => void;
  eapEnabled: boolean;
  certs: HostapdCertInfo[];
  eapUsers: { identity: string; password: string }[];
  setEapUsers: React.Dispatch<React.SetStateAction<{ identity: string; password: string }[]>>;
  actionLoading: string | null;
  handleStartRogueAP: () => void;
  handleStopRogueAP: () => void;
  hostapdAlive: boolean;
  setSelectedInterface: (v: string) => void;
  // [C3] Offline-aware button state
  deviceOnline: boolean;
  // DHCP section folded into Configuration
  dhcpForm: FormInstance;
  dhcpInterfaceInfo: DHCPInterfaceInfo | null;
  handleStartDhcp: () => void;
  handleStopDhcp: () => void;
  isDhcpRunning: () => boolean;
  // NAT tunnel + packet capture sections (self-contained child)
  selectedInterface: string;
  selectedDeviceId?: number;
}

export interface StatusTabProps {
  selectedInterface: string;
  selectedDeviceId: number | undefined;
  manaStatusLoading: boolean;
  manaStatus: ManaStatus | null;
  eventLog: EventLogEntry[];
  eventTypeColor: Record<string, string>;
  handleEnableAp: () => void;
  handleDisableAp: () => void;
  handleStopAp: () => void;
  // [C5] Let empty state jump to the Config tab
  onNavigateToConfig: () => void;
}

export interface ClientsTabProps {
  manaStatus: ManaStatus | null;
  allClients: any[];
  eapCredentials: EapCredential[];
  hostapdAlive: boolean;
  clientColumns: any[];
  selectedInterface: string;
  selectedDeviceId: number | undefined;
  // [C5]
  onNavigateToConfig: () => void;
}

export interface SetupTabProps {
  certForm: FormInstance;
  actionLoading: string | null;
  handleGenerateCerts: () => void;
  handleUploadCerts: () => void;
  certsLoading: boolean;
  certs: HostapdCertInfo[];
  handleDeleteCerts: (name: string) => void;
  // [C9] Name of the cert set currently selected in the Config tab form
  activeCertName?: string;
  // [C9] Callback to mark a cert as active (writes into rogueApForm)
  onSelectCert: (name: string) => void;
}

export { type ManaStatus, type ActiveAttack, type HostapdCertInfo, type EapCredential, type EventLogEntry, type ManaLogsResponse, type AccessPoint };
