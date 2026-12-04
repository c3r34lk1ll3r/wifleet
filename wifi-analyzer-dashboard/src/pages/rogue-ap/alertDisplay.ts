// [D3/D26] Labelling + priority ordering for the Rogue AP "active threats"
// panel. Kept as a pure module so the ordering is unit-testable without
// rendering the component. The label map mirrors ApRelatedTabs.tsx.
import type { AlertType, RogueAlert } from "../../services/rogueDetectionApi";

export const ALERT_TYPE_LABEL: Partial<Record<AlertType, string>> = {
  evil_twin: "Evil Twin",
  downgrade_attack: "Downgrade",
  suspicious_channel: "Suspicious Channel",
  unknown_ssid: "Unknown SSID",
  karma_attack: "Karma/MANA",
  deauth_flood: "Deauth Flood",
  beacon_flood: "Beacon Flood",
  auth_flood: "Auth Flood",
  wps_bruteforce: "WPS Brute-Force",
  disassoc_flood: "Disassoc Flood",
  probe_flood: "Probe Flood",
  ssid_spoofing: "SSID Spoofing",
  rapid_bssid_change: "Rapid BSSID Change",
  null_probe_resp: "Null Probe Response",
  assoc_flood: "Assoc Flood",
  rts_cts_abuse: "RTS/CTS Abuse",
  pmkid_attack: "PMKID Attack",
  client_targeted_deauth: "Client-Targeted Deauth",
  probe_resp_flood: "Probe Resp Flood",
  hidden_ssid_enum: "Hidden SSID Enum",
  signal_anomaly: "Signal Anomaly",
};

export const alertTypeLabel = (t: AlertType): string => ALERT_TYPE_LABEL[t] ?? t;

// Threats most relevant to an operator running a rogue AP (a competing evil
// twin, a karma attack, or their own AP tripping flood detectors) are surfaced
// first; everything else keeps a stable spot after them.
export const PRIORITY_ALERT_TYPES: AlertType[] = [
  "evil_twin",
  "karma_attack",
  "beacon_flood",
  "auth_flood",
];

/** Pure ordering: priority alert types first, then newest-first within a rank. */
export const orderAlerts = (alerts: RogueAlert[]): RogueAlert[] => {
  const rank = (t: AlertType): number => {
    const i = PRIORITY_ALERT_TYPES.indexOf(t);
    return i === -1 ? PRIORITY_ALERT_TYPES.length : i;
  };
  return [...alerts].sort((a, b) => {
    const byRank = rank(a.alert_type) - rank(b.alert_type);
    if (byRank !== 0) return byRank;
    return new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime();
  });
};
