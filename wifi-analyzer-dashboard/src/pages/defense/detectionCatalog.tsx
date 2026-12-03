// [M1] Rogue-detection catalogue (split out of config.tsx): the agent's
// default detection config, the detectors grouped by category with their
// thresholds, and the row that edits one detector.

import React from "react";
import {
  Typography,
  Tag,
  Switch,
  InputNumber,
  theme,
} from "antd";
import {
  ThunderboltOutlined,
  EyeOutlined,
  SafetyCertificateOutlined,
} from "@ant-design/icons";
import {
  RogueDetectionConfig,
} from "../../services/rogueDetectionApi";

import { type Accent } from "../../theme/semantic";
const { Text } = Typography;

export const DEFAULT_CONFIG: RogueDetectionConfig = {
  alert_unknown_ssids: false,
  karma_threshold: 3,
  detect_evil_twin: true,
  detect_downgrade: true,
  detect_suspicious_channel: true,
  detect_karma: true,
  detect_deauth_flood: true,
  detect_beacon_flood: true,
  detect_auth_flood: true,
  detect_wps_bruteforce: true,
  detect_disassoc_flood: true,
  detect_probe_flood: true,
  detect_ssid_spoofing: true,
  detect_rapid_bssid_change: true,
  detect_null_probe_resp: true,
  detect_assoc_flood: true,
  detect_rts_cts_abuse: true,
  detect_pmkid_attack: true,
  detect_client_targeted_deauth: true,
  detect_probe_resp_flood: true,
  detect_hidden_ssid_enum: true,
  detect_signal_anomaly: true,
  deauth_threshold: 10,
  deauth_window_secs: 10,
  beacon_flood_threshold: 20,
  beacon_flood_window_secs: 10,
  auth_flood_threshold: 15,
  auth_flood_window_secs: 10,
  wps_threshold: 5,
  wps_window_secs: 30,
  disassoc_threshold: 10,
  disassoc_window_secs: 10,
  probe_flood_threshold: 50,
  probe_flood_window_secs: 10,
  rapid_bssid_threshold: 5,
  rapid_bssid_window_secs: 30,
  null_probe_resp_threshold: 3,
  null_probe_resp_window_secs: 30,
  assoc_flood_threshold: 15,
  assoc_flood_window_secs: 10,
  rts_cts_threshold: 100,
  rts_cts_window_secs: 5,
  pmkid_threshold: 3,
  pmkid_window_secs: 60,
  client_deauth_threshold: 5,
  client_deauth_window_secs: 15,
  probe_resp_flood_threshold: 50,
  probe_resp_flood_window_secs: 10,
  hidden_ssid_enum_threshold: 10,
  hidden_ssid_enum_window_secs: 30,
  signal_anomaly_deviation: 15,
  signal_anomaly_min_samples: 10,
  signal_anomaly_consecutive: 3,
};

// --- Unified detection item: toggle + inline threshold ---

export interface DetectionItem {
  key: keyof RogueDetectionConfig;
  label: string;
  description: string;
  thresholds?: {
    key: keyof RogueDetectionConfig;
    label: string;
    min: number;
    max: number;
    default: number;
  }[];
}

export interface DetectionCategory {
  key: string;
  label: string;
  icon: React.ReactNode;
  accent: Accent;
  description: string;
  items: DetectionItem[];
}

export const CATEGORIES: DetectionCategory[] = [
  {
    key: "impersonation",
    label: "Impersonation Attacks",
    icon: <SafetyCertificateOutlined />,
    accent: "red",
    description: "Detect APs masquerading as legitimate networks",
    items: [
      {
        key: "detect_evil_twin",
        label: "Evil Twin",
        description: "AP impersonates a whitelisted SSID with an unknown BSSID",
      },
      {
        key: "detect_downgrade",
        label: "Downgrade Attack",
        description: "Known AP's security is weaker than expected",
      },
      {
        key: "detect_suspicious_channel",
        label: "Suspicious Channel",
        description: "Known AP appears on an unexpected channel",
      },
      {
        key: "detect_ssid_spoofing",
        label: "SSID Spoofing / Homoglyph",
        description: "SSID visually resembles a whitelisted one using lookalike characters",
      },
      {
        key: "detect_rapid_bssid_change",
        label: "Rapid BSSID Change",
        description: "Same SSID appears on many new BSSIDs rapidly (evil twin rotation)",
        thresholds: [
          { key: "rapid_bssid_threshold", label: "Unique BSSIDs", min: 2, max: 100, default: 5 },
          { key: "rapid_bssid_window_secs", label: "Window (sec)", min: 5, max: 600, default: 30 },
        ],
      },
      {
        key: "detect_signal_anomaly",
        label: "Signal Strength Anomaly",
        description: "Whitelisted AP's RSSI deviates significantly from baseline (physical impersonation)",
        thresholds: [
          { key: "signal_anomaly_deviation", label: "RSSI deviation (dBm)", min: 5, max: 40, default: 15 },
          { key: "signal_anomaly_min_samples", label: "Min history samples", min: 3, max: 100, default: 10 },
          { key: "signal_anomaly_consecutive", label: "Consecutive anomalous", min: 1, max: 20, default: 3 },
        ],
      },
    ],
  },
  {
    key: "flood",
    label: "Flood / DoS Attacks",
    icon: <ThunderboltOutlined />,
    accent: "volcano",
    description: "Detect frame flooding and denial-of-service attacks",
    items: [
      {
        key: "detect_deauth_flood",
        label: "Deauth Flood",
        description: "Excessive deauthentication frames target a single BSSID",
        thresholds: [
          { key: "deauth_threshold", label: "Frames", min: 1, max: 1000, default: 10 },
          { key: "deauth_window_secs", label: "Window (sec)", min: 1, max: 300, default: 10 },
        ],
      },
      {
        key: "detect_beacon_flood",
        label: "Beacon Flood",
        description: "Single source broadcasts many different SSIDs rapidly",
        thresholds: [
          { key: "beacon_flood_threshold", label: "Unique SSIDs", min: 1, max: 1000, default: 20 },
          { key: "beacon_flood_window_secs", label: "Window (sec)", min: 1, max: 300, default: 10 },
        ],
      },
      {
        key: "detect_auth_flood",
        label: "Auth Flood",
        description: "Many auth frames target a single BSSID in a short window",
        thresholds: [
          { key: "auth_flood_threshold", label: "Frames", min: 1, max: 1000, default: 15 },
          { key: "auth_flood_window_secs", label: "Window (sec)", min: 1, max: 300, default: 10 },
        ],
      },
      {
        key: "detect_disassoc_flood",
        label: "Disassociation Flood",
        description: "Excessive disassociation frames target a single BSSID",
        thresholds: [
          { key: "disassoc_threshold", label: "Frames", min: 1, max: 1000, default: 10 },
          { key: "disassoc_window_secs", label: "Window (sec)", min: 1, max: 300, default: 10 },
        ],
      },
      {
        key: "detect_assoc_flood",
        label: "Association Flood",
        description: "Many unique MACs send association requests to the same AP (table exhaustion DoS)",
        thresholds: [
          { key: "assoc_flood_threshold", label: "Unique MACs", min: 1, max: 1000, default: 15 },
          { key: "assoc_flood_window_secs", label: "Window (sec)", min: 1, max: 300, default: 10 },
        ],
      },
      {
        key: "detect_probe_flood",
        label: "Probe Request Flood",
        description: "Single MAC sends excessive probe requests (active reconnaissance)",
        thresholds: [
          { key: "probe_flood_threshold", label: "Requests", min: 10, max: 5000, default: 50 },
          { key: "probe_flood_window_secs", label: "Window (sec)", min: 1, max: 300, default: 10 },
        ],
      },
      {
        key: "detect_probe_resp_flood",
        label: "Probe Response Flood",
        description: "Single BSSID sends excessive probe responses (automated rogue AP tooling)",
        thresholds: [
          { key: "probe_resp_flood_threshold", label: "Responses/BSSID", min: 10, max: 5000, default: 50 },
          { key: "probe_resp_flood_window_secs", label: "Window (sec)", min: 1, max: 300, default: 10 },
        ],
      },
      {
        key: "detect_rts_cts_abuse",
        label: "RTS/CTS Abuse",
        description: "Excessive RTS or CTS frames reserve the channel (NAV manipulation DoS)",
        thresholds: [
          { key: "rts_cts_threshold", label: "Frames/source", min: 10, max: 10000, default: 100 },
          { key: "rts_cts_window_secs", label: "Window (sec)", min: 1, max: 60, default: 5 },
        ],
      },
      {
        key: "detect_client_targeted_deauth",
        label: "Client-Targeted Deauth",
        description: "Specific client is repeatedly deauthenticated (evil twin steering)",
        thresholds: [
          { key: "client_deauth_threshold", label: "Deauths/client", min: 1, max: 100, default: 5 },
          { key: "client_deauth_window_secs", label: "Window (sec)", min: 1, max: 300, default: 15 },
        ],
      },
    ],
  },
  {
    key: "recon",
    label: "Reconnaissance & Harvesting",
    icon: <EyeOutlined />,
    accent: "purple",
    description: "Detect network probing, credential harvesting, and enumeration",
    items: [
      {
        key: "detect_karma",
        label: "Karma/MANA",
        description: "Single BSSID responds to many different SSIDs",
        thresholds: [
          { key: "karma_threshold", label: "SSIDs", min: 2, max: 100, default: 3 },
        ],
      },
      {
        key: "detect_wps_bruteforce",
        label: "WPS Brute-Force",
        description: "Repeated WPS attempts target a single BSSID",
        thresholds: [
          { key: "wps_threshold", label: "Attempts", min: 1, max: 1000, default: 5 },
          { key: "wps_window_secs", label: "Window (sec)", min: 1, max: 600, default: 30 },
        ],
      },
      {
        key: "detect_null_probe_resp",
        label: "Null Probe Response",
        description: "AP sends probe responses with empty/null SSID (hidden network recon)",
        thresholds: [
          { key: "null_probe_resp_threshold", label: "Responses/AP", min: 1, max: 100, default: 3 },
          { key: "null_probe_resp_window_secs", label: "Window (sec)", min: 5, max: 600, default: 30 },
        ],
      },
      {
        key: "detect_pmkid_attack",
        label: "PMKID Attack",
        description: "AP sends multiple EAPOL M1 frames with PMKID without handshake completion",
        thresholds: [
          { key: "pmkid_threshold", label: "Unanswered M1s/AP", min: 1, max: 50, default: 3 },
          { key: "pmkid_window_secs", label: "Window (sec)", min: 10, max: 600, default: 60 },
        ],
      },
      {
        key: "detect_hidden_ssid_enum",
        label: "Hidden SSID Enumeration",
        description: "Many unique SSIDs probed targeting a hidden AP (brute-force discovery)",
        thresholds: [
          { key: "hidden_ssid_enum_threshold", label: "Unique SSIDs probed", min: 3, max: 500, default: 10 },
          { key: "hidden_ssid_enum_window_secs", label: "Window (sec)", min: 5, max: 600, default: 30 },
        ],
      },
    ],
  },
];

// --- Detection Row Component ---
export const DetectionRow: React.FC<{
  item: DetectionItem;
  config: RogueDetectionConfig;
  updateConfig: (key: keyof RogueDetectionConfig, value: any) => void;
}> = ({ item, config, updateConfig }) => {
  const { token } = theme.useToken();
  const enabled = config[item.key] as boolean;

  return (
    <div
      style={{
        borderRadius: 6,
        border: `1px solid ${token.colorBorderSecondary}`,
        padding: "12px 16px",
        marginBottom: 8,
        background: enabled ? token.colorBgContainer : token.colorFillQuaternary,
        transition: "all 0.2s",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
        <div style={{ flex: 1 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Text strong style={{ opacity: enabled ? 1 : 0.5 }}>{item.label}</Text>
            {!enabled && <Tag style={{ fontSize: 10, lineHeight: "16px", margin: 0 }}>OFF</Tag>}
          </div>
          <Text type="secondary" style={{ fontSize: 12, opacity: enabled ? 1 : 0.5 }}>
            {item.description}
          </Text>
        </div>
        <Switch
          checked={enabled}
          onChange={(val) => updateConfig(item.key, val)}
          size="small"
          style={{ marginLeft: 12, marginTop: 2 }}
        />
      </div>

      {/* Inline thresholds */}
      {item.thresholds && enabled && (
        <div style={{
          marginTop: 10,
          paddingTop: 10,
          borderTop: `1px dashed ${token.colorBorder}`,
          display: "flex",
          gap: 16,
          flexWrap: "wrap",
        }}>
          {item.thresholds.map((t) => (
            <div key={t.key} style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <Text type="secondary" style={{ fontSize: 11, whiteSpace: "nowrap" }}>{t.label}:</Text>
              <InputNumber
                size="small"
                min={t.min}
                max={t.max}
                value={config[t.key] as number}
                onChange={(val) => updateConfig(t.key, val ?? t.default)}
                style={{ width: 70 }}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

// --- Main Page ---
