// [B9] Named constants replacing magic numbers scattered across the Rogue AP page.

// Signal strength thresholds (dBm) used to color-code the clients table.
export const SIGNAL_STRONG_DBM = -50;
export const SIGNAL_WEAK_DBM = -70;

// Default DHCP configuration pre-filled in the DHCP tab form.
export const DEFAULT_DHCP_RANGE_START = '192.168.1.100';
export const DEFAULT_DHCP_RANGE_END = '192.168.1.200';
export const DEFAULT_DHCP_GATEWAY = '192.168.1.1';
export const DEFAULT_DHCP_NETMASK = '255.255.255.0';
export const DEFAULT_DHCP_DNS = '8.8.8.8,8.8.4.4';
export const DEFAULT_DHCP_LEASE_SECONDS = 3600;

// Karma loud-mode broadcast interval (ms between directed probe responses).
export const DEFAULT_KARMA_LOUD_INTERVAL_MS = 500;

// How often to poll the agent for status/active attacks/DHCP info (ms).
export const ROGUE_AP_POLL_INTERVAL_MS = 3000;

// How many recent events to render in the Status tab timeline.
export const EVENT_LOG_DISPLAY_LIMIT = 50;

// IEEE 802.11 maximum SSID byte length (applies to main SSID and karma list).
export const MAX_SSID_LENGTH = 32;

// Default hostapd certificate generation parameters.
export const DEFAULT_CERT_KEY_SIZE = 2048;
export const DEFAULT_CERT_VALIDITY_DAYS = 365;
export const DEFAULT_CERT_COUNTRY = 'US';
export const DEFAULT_CERT_ORG = 'Karma AP';
export const DEFAULT_CERT_CN = 'hostapd-karma';
export const DEFAULT_CERT_NAME = 'default';

// [C1] Exponential backoff when the device/agent is unreachable.
// After each failure the delay doubles; after OFFLINE_STOP_AFTER_FAILURES total
// failures in a row, polling stops entirely and waits for a user action.
export const OFFLINE_BACKOFF_STEPS_MS = [3000, 6000, 12000, 24000] as const;
export const OFFLINE_STOP_AFTER_FAILURES = 5;

// [C3] Shared tooltip copy for disabled controls.
export const OFFLINE_TOOLTIP = 'Device is offline — connect an agent first';

// [C4] Karma-related option copy, centralized so Playwright / future i18n can edit in one spot.
export const TOOLTIP_KARMA =
  'Responds to any probe request for any SSID, so clients think they have found a known network. Karma cannot impersonate WPA3-SAE networks.';
export const TOOLTIP_LOUD_MODE =
  'Broadcasts directed probe responses for every seen SSID, making the AP react to all nearby probe requests. Aggressive and easily detected.';
export const TOOLTIP_LOUD_INTERVAL =
  'Milliseconds between loud-mode broadcast bursts. Lower = more aggressive, higher = stealthier.';
export const TOOLTIP_WPA_SYCOPHANT =
  'Relays EAP authentication to an upstream AP so clients see a valid session. Requires a reachable real AP nearby.';
