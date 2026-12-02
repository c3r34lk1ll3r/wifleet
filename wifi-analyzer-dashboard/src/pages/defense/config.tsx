import React, { useState, useEffect, useCallback } from "react";
import { isFormValidationError } from "../../utils/errors";
import { useGetIdentity } from "@refinedev/core";
import {
  Card,
  Typography,
  message,
  Button,
  Space,
  Tag,
  Row,
  Col,
  Table,
  Tabs,
  Switch,
  InputNumber,
  Form,
  Input,
  Popconfirm,
  Collapse,
  Modal,
  Dropdown,
  Tooltip,
  theme,
} from "antd";
import {
  ReloadOutlined,
  CheckCircleOutlined,
  DeleteOutlined,
  PlusOutlined,
  SaveOutlined,
  SettingOutlined,
  ToolOutlined,
  ThunderboltOutlined,
  EyeOutlined,
  SafetyCertificateOutlined,
  WifiOutlined,
  SearchOutlined,
  EditOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import { AuthUser } from "../../services/authProvider";
import { listDevices, DevicePublic } from "../../services/deviceApi";
import { fetchAccessPoints } from "../../services/apiService";
import { AccessPoint, AccessPointsResponse } from "../../types/accessPoint";
import {
  getWhitelist,
  addWhitelistEntry,
  updateWhitelistEntry,
  deleteWhitelistEntry,
  getDetectionConfig,
  updateDetectionConfig,
  WhitelistEntry,
  UpdateWhitelistEntry,
  RogueDetectionConfig,
} from "../../services/rogueDetectionApi";

import { useSemanticColors, type Accent } from "../../theme/semantic";
const { Title, Text } = Typography;

const DEFAULT_CONFIG: RogueDetectionConfig = {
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

interface DetectionItem {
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

interface DetectionCategory {
  key: string;
  label: string;
  icon: React.ReactNode;
  accent: Accent;
  description: string;
  items: DetectionItem[];
}

const CATEGORIES: DetectionCategory[] = [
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
const DetectionRow: React.FC<{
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
export const DefenseConfigPage: React.FC = () => {
  const sc = useSemanticColors();
  const { data: user } = useGetIdentity<AuthUser>();

  const [allDevices, setAllDevices] = useState<DevicePublic[]>([]);

  // Whitelist
  const [whitelist, setWhitelist] = useState<(WhitelistEntry & { _device_id?: number; _device_name?: string })[]>([]);
  const [whitelistLoading, setWhitelistLoading] = useState(false);
  const [addForm] = Form.useForm();
  const [addingEntry, setAddingEntry] = useState(false);

  // Detected APs (for quick-add)
  const [detectedAPs, setDetectedAPs] = useState<AccessPoint[]>([]);
  const [apsLoading, setApsLoading] = useState(false);
  const [apSearch, setApSearch] = useState("");
  const [quickAddNotes, setQuickAddNotes] = useState<Record<string, string>>({});

  // Config — device selection is per-tab (detection settings)
  const [configDeviceId, setConfigDeviceId] = useState<number | "all" | undefined>(undefined);
  const [config, setConfig] = useState<RogueDetectionConfig>(DEFAULT_CONFIG);
  const [configLoading, setConfigLoading] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);

  // Edit whitelist modal
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<(WhitelistEntry & { _device_id?: number }) | null>(null);
  const [editForm] = Form.useForm();
  const [editingLoading, setEditingLoading] = useState(false);

  // Data loaders

  const loadDevices = useCallback(async () => {
    if (!user) return;
    try {
      const devices = await listDevices();
      setAllDevices(devices);
      setConfigDeviceId(prev => prev ?? "all");
    } catch {
      // not critical
    }
  }, [user?.id]);

  const loadWhitelist = useCallback(async () => {
    if (!user || allDevices.length === 0) return;
    setWhitelistLoading(true);
    try {
      const enabledDevices = allDevices.filter(d => d.enabled);
      const results = await Promise.allSettled(
        enabledDevices.map(async (device) => {
          const res = await getWhitelist(device.id);
          return (res.entries || []).map(e => ({
            ...e,
            _device_id: device.id,
            _device_name: device.name,
          }));
        })
      );
      const merged = results
        .filter((r): r is PromiseFulfilledResult<(WhitelistEntry & { _device_id: number; _device_name: string })[]> => r.status === "fulfilled")
        .flatMap(r => r.value);
      setWhitelist(merged);
    } catch (err) {
      message.error((err as Error).message || "Failed to load whitelist");
    } finally {
      setWhitelistLoading(false);
    }
  }, [user?.id, allDevices]);

  const loadConfig = useCallback(async () => {
    if (!user) return;
    setConfigLoading(true);
    try {
      const deviceId = configDeviceId === "all"
        ? allDevices.find(d => d.enabled)?.id
        : configDeviceId;
      const cfg = await getDetectionConfig(deviceId);
      setConfig({ ...DEFAULT_CONFIG, ...cfg });
    } catch (err) {
      message.error((err as Error).message || "Failed to load detection config");
    } finally {
      setConfigLoading(false);
    }
  }, [user?.id, configDeviceId, allDevices]);

  const loadDetectedAPs = useCallback(async () => {
    if (!user) return;
    setApsLoading(true);
    try {
      const res: AccessPointsResponse = await fetchAccessPoints();
      setDetectedAPs(res.access_points || []);
    } catch {
      // not critical — APs may not be available if no device is connected
    } finally {
      setApsLoading(false);
    }
  }, [user?.id]);

  useEffect(() => { loadDevices(); }, [loadDevices]);
  useEffect(() => { loadWhitelist(); loadConfig(); loadDetectedAPs(); }, [loadWhitelist, loadConfig, loadDetectedAPs]);

  // Whitelist actions

  const handleAddWhitelist = async (values: any, deviceId: number | undefined, scopeLabel: string) => {
    if (!user) return;
    setAddingEntry(true);
    try {
      const entry: any = { ssid: values.ssid };
      if (values.bssid) entry.bssid = values.bssid;
      if (values.security) entry.security = values.security;
      if (values.channel) entry.channel = values.channel;
      if (values.notes) entry.notes = values.notes;
      if (deviceId === undefined) {
        const enabledDevices = allDevices.filter(d => d.enabled);
        await Promise.all(enabledDevices.map(d => addWhitelistEntry(entry, d.id)));
      } else {
        await addWhitelistEntry(entry, deviceId);
      }
      message.success(`Whitelist entry added to ${scopeLabel}`);
      addForm.resetFields();
      loadWhitelist();
    } catch (err) {
      message.error((err as Error).message || "Failed to add entry");
    } finally {
      setAddingEntry(false);
    }
  };

  const handleEditWhitelist = (record: WhitelistEntry & { _device_id?: number }) => {
    setEditingEntry(record);
    editForm.setFieldsValue({
      bssid: record.bssid || "",
      security: record.security || "",
      channel: record.channel ?? undefined,
      notes: record.notes || "",
    });
    setEditModalOpen(true);
  };

  const handleEditSubmit = async () => {
    if (!user || !editingEntry) return;
    setEditingLoading(true);
    try {
      const values = await editForm.validateFields();
      const update: UpdateWhitelistEntry = {};
      if (values.bssid !== undefined) update.bssid = values.bssid || "";
      if (values.security !== undefined) update.security = values.security || "";
      update.channel = values.channel ?? null;
      if (values.notes !== undefined) update.notes = values.notes || "";
      await updateWhitelistEntry(editingEntry.id, update, editingEntry._device_id);
      message.success("Whitelist entry updated");
      setEditModalOpen(false);
      setEditingEntry(null);
      loadWhitelist();
    } catch (err) {
      if (isFormValidationError(err)) return; // form validation
      message.error((err as Error).message || "Failed to update entry");
    } finally {
      setEditingLoading(false);
    }
  };

  const handleQuickAdd = async (
    ap: AccessPoint,
    deviceId: number | undefined,
    scopeLabel: string,
  ) => {
    if (!user) return;
    try {
      const note = quickAddNotes[ap.bssid];
      const entry: any = {
        ssid: ap.ssid,
        bssid: ap.bssid,
        security: ap.security || undefined,
        channel: ap.channel || undefined,
        ...(note ? { notes: note } : {}),
      };
      if (deviceId === undefined) {
        const enabledDevices = allDevices.filter(d => d.enabled);
        await Promise.all(enabledDevices.map(d => addWhitelistEntry(entry, d.id)));
      } else {
        await addWhitelistEntry(entry, deviceId);
      }
      message.success(`"${ap.ssid || ap.bssid}" added to ${scopeLabel}`);
      setQuickAddNotes(prev => { const n = { ...prev }; delete n[ap.bssid]; return n; });
      loadWhitelist();
    } catch (err) {
      message.error((err as Error).message || "Failed to add entry");
    }
  };

  // Build the "Add to device…" menu items shared by quick-add rows and the manual form.
  const buildAddMenuItems = (
    onPick: (deviceId: number | undefined, scopeLabel: string) => void,
  ) => {
    const enabledDevices = allDevices.filter(d => d.enabled);
    const items: any[] = [];
    if (enabledDevices.length > 1) {
      items.push({
        key: "all",
        label: `All devices (${enabledDevices.length})`,
        onClick: () => onPick(undefined, `all ${enabledDevices.length} devices`),
      });
      items.push({ type: "divider" as const });
    }
    for (const d of enabledDevices) {
      items.push({
        key: String(d.id),
        label: d.name,
        onClick: () => onPick(d.id, d.name),
      });
    }
    return items;
  };

  // Filter detected APs: exclude already-whitelisted ones
  const whitelistedBSSIDs = new Set(whitelist.map(w => w.bssid?.toLowerCase()).filter(Boolean));
  const availableAPs = detectedAPs
    .filter(ap => !whitelistedBSSIDs.has(ap.bssid.toLowerCase()))
    .filter(ap => {
      if (!apSearch) return true;
      const lower = apSearch.toLowerCase();
      return ap.ssid.toLowerCase().includes(lower) ||
        ap.bssid.toLowerCase().includes(lower) ||
        (ap.security || "").toLowerCase().includes(lower);
    })
    .sort((a, b) => b.signal_strength - a.signal_strength);

  // Config actions

  const handleSaveConfig = async () => {
    if (!user) return;
    setSavingConfig(true);
    try {
      if (configDeviceId === "all") {
        const enabledDevices = allDevices.filter(d => d.enabled);
        const results = await Promise.allSettled(
          enabledDevices.map(d => updateDetectionConfig(config, d.id))
        );
        const failed = results.filter(r => r.status === "rejected").length;
        if (failed > 0) {
          message.warning(`Saved to ${enabledDevices.length - failed}/${enabledDevices.length} devices`);
        } else {
          message.success(`Configuration saved to all ${enabledDevices.length} devices`);
        }
      } else {
        const updated = await updateDetectionConfig(config, configDeviceId);
        setConfig({ ...DEFAULT_CONFIG, ...updated });
        message.success("Configuration saved");
      }
    } catch (err) {
      message.error((err as Error).message || "Failed to save config");
    } finally {
      setSavingConfig(false);
    }
  };

  const updateConfigField = (key: keyof RogueDetectionConfig, value: any) => {
    setConfig(c => ({ ...c, [key]: value }));
  };

  // Table columns

  // Group whitelist entries by (ssid, bssid). Each group aggregates the per-device
  // entries that share the same logical whitelist item.
  type WhitelistGroup = {
    key: string;
    ssid: string;
    bssid?: string;
    security?: string;
    channel?: number;
    notes?: string;
    added_at: string;
    entries: (WhitelistEntry & { _device_id?: number; _device_name?: string })[];
  };
  const groupedWhitelist: WhitelistGroup[] = (() => {
    const map = new Map<string, WhitelistGroup>();
    for (const w of whitelist) {
      const key = `${(w.ssid || "").toLowerCase()}|${(w.bssid || "").toLowerCase()}`;
      const existing = map.get(key);
      if (existing) {
        existing.entries.push(w);
        if (!existing.security && w.security) existing.security = w.security;
        if (existing.channel == null && w.channel != null) existing.channel = w.channel;
        if (!existing.notes && w.notes) existing.notes = w.notes;
        if (new Date(w.added_at) < new Date(existing.added_at)) existing.added_at = w.added_at;
      } else {
        map.set(key, {
          key,
          ssid: w.ssid,
          bssid: w.bssid,
          security: w.security,
          channel: w.channel,
          notes: w.notes,
          added_at: w.added_at,
          entries: [w],
        });
      }
    }
    return Array.from(map.values());
  })();

  const handleDeleteFromDevices = async (
    targets: (WhitelistEntry & { _device_id?: number; _device_name?: string })[],
  ) => {
    if (!user || targets.length === 0) return;
    try {
      await Promise.all(targets.map(e => deleteWhitelistEntry(e.id, e._device_id)));
      const first = targets[0];
      message.success(
        targets.length > 1
          ? `Entry removed from ${targets.length} devices`
          : first._device_name
          ? `Entry removed from ${first._device_name}`
          : "Entry removed",
      );
      loadWhitelist();
    } catch (err) {
      message.error((err as Error).message || "Failed to delete entry");
    }
  };

  const confirmDelete = (
    group: WhitelistGroup,
    targets: (WhitelistEntry & { _device_id?: number; _device_name?: string })[],
    scopeLabel: string,
  ) => {
    Modal.confirm({
      title: `Remove "${group.ssid}" from ${scopeLabel}?`,
      okText: "Remove",
      okButtonProps: { danger: true },
      onOk: () => handleDeleteFromDevices(targets),
    });
  };

  const whitelistColumns = [
    {
      title: "SSID",
      dataIndex: "ssid",
      key: "ssid",
      render: (ssid: string) => <Text strong>{ssid}</Text>,
    },
    {
      title: "BSSID",
      dataIndex: "bssid",
      key: "bssid",
      render: (bssid?: string) =>
        bssid ? <Text code>{bssid}</Text> : <Text type="secondary">Any</Text>,
    },
    {
      title: "Security",
      dataIndex: "security",
      key: "security",
      render: (sec?: string) => sec || <Text type="secondary">&mdash;</Text>,
    },
    {
      title: "Channel",
      dataIndex: "channel",
      key: "channel",
      width: 90,
      render: (ch?: number) =>
        ch ? <Tag color="blue">{ch}</Tag> : <Text type="secondary">&mdash;</Text>,
    },
    {
      title: "Notes",
      dataIndex: "notes",
      key: "notes",
      render: (notes?: string) => notes ? <Text type="secondary" style={{ fontSize: 12 }}>{notes}</Text> : <Text type="secondary">&mdash;</Text>,
    },
    {
      title: "Devices",
      key: "_devices",
      width: 200,
      render: (_: any, group: WhitelistGroup) => (
        <Space size={4} wrap>
          {group.entries.map(e => (
            <Tag key={`${e._device_id}-${e.id}`}>
              {e._device_name || `Device ${e._device_id}`}
            </Tag>
          ))}
        </Space>
      ),
    },
    {
      title: "Added",
      dataIndex: "added_at",
      key: "added_at",
      width: 145,
      render: (ts: string) => (
        <Text type="secondary" style={{ fontSize: 12 }}>
          {dayjs(ts).format("YYYY-MM-DD HH:mm")}
        </Text>
      ),
    },
    {
      title: "Action",
      key: "action",
      width: 110,
      render: (_: any, group: WhitelistGroup) => (
        <Space size={4}>
          <Tooltip title={group.entries.length > 1 ? "Edit on first device only" : "Edit"}>
            <Button
              size="small"
              icon={<EditOutlined />}
              aria-label="Edit whitelist entry"
              onClick={() => handleEditWhitelist(group.entries[0])}
            />
          </Tooltip>
          {group.entries.length > 1 ? (
            <Dropdown
              trigger={["click"]}
              menu={{
                items: [
                  {
                    key: "all",
                    danger: true,
                    label: `All devices (${group.entries.length})`,
                    onClick: () =>
                      confirmDelete(group, group.entries, `all ${group.entries.length} devices`),
                  },
                  { type: "divider" as const },
                  ...group.entries.map(e => ({
                    key: String(e._device_id ?? e.id),
                    danger: true,
                    label: e._device_name || `Device ${e._device_id}`,
                    onClick: () =>
                      confirmDelete(group, [e], e._device_name || `Device ${e._device_id}`),
                  })),
                ],
              }}
            >
              <Button
                size="small"
                danger
                icon={<DeleteOutlined />}
                title="Remove from…"
                aria-label="Remove whitelist entry from…"
              />
            </Dropdown>
          ) : (
            <Popconfirm
              title="Remove this whitelist entry?"
              onConfirm={() => handleDeleteFromDevices(group.entries)}
              okText="Remove"
              okButtonProps={{ danger: true }}
            >
              <Tooltip title="Remove">
                <Button size="small" danger icon={<DeleteOutlined />} aria-label="Remove whitelist entry" />
              </Tooltip>
            </Popconfirm>
          )}
        </Space>
      ),
    },
  ];

  // Compute enabled counts per category
  const getCategoryCounts = (cat: DetectionCategory) => {
    const total = cat.items.length;
    const enabled = cat.items.filter(i => config[i.key] as boolean).length;
    return { total, enabled };
  };

  // Toggle all detections in a category on or off
  const toggleCategory = (cat: DetectionCategory, enable: boolean) => {
    setConfig(c => {
      const updates: Partial<RogueDetectionConfig> = {};
      for (const item of cat.items) {
        (updates as any)[item.key] = enable;
      }
      return { ...c, ...updates };
    });
  };

  return (
    <div style={{ padding: 24 }}>
      <Space orientation="vertical" size="large" style={{ width: "100%" }}>
        {/* Header */}
        <Card>
          <div>
            <Title level={2} style={{ margin: 0 }}>
              <ToolOutlined style={{ marginRight: 8, color: sc.token.colorPrimary }} />
              Defense Configuration
            </Title>
            <Text type="secondary">
              Manage whitelist and detection engine settings
            </Text>
          </div>
        </Card>

        {/* Tabs */}
        <Tabs
          defaultActiveKey="whitelist"
          items={[
            {
              key: "whitelist",
              label: (
                <span>
                  <CheckCircleOutlined />
                  {` Whitelist (${whitelist.length})`}
                </span>
              ),
              children: (
                <Space orientation="vertical" size="middle" style={{ width: "100%" }}>
                  {/* Quick-add from detected APs */}
                  <Card
                    size="small"
                    title={
                      <Space>
                        <WifiOutlined />
                        <span>Quick Add from Detected APs ({availableAPs.length})</span>
                      </Space>
                    }
                    extra={
                      <Space>
                        <Input
                          placeholder="Filter..."
                          prefix={<SearchOutlined />}
                          size="small"
                          value={apSearch}
                          onChange={(e) => setApSearch(e.target.value)}
                          allowClear
                          style={{ width: 180 }}
                        />
                        <Tooltip title="Reload detected APs">
                          <Button
                            icon={<ReloadOutlined />}
                            size="small"
                            aria-label="Reload detected access points"
                            onClick={loadDetectedAPs}
                            loading={apsLoading}
                          />
                        </Tooltip>
                      </Space>
                    }
                  >
                    {detectedAPs.length === 0 && !apsLoading ? (
                      <div style={{ textAlign: "center", padding: "16px 0", color: sc.token.colorTextTertiary, fontSize: 13 }}>
                        No detected access points available. Start a scan to discover nearby APs.
                      </div>
                    ) : availableAPs.length === 0 && detectedAPs.length > 0 ? (
                      <div style={{ textAlign: "center", padding: "16px 0", color: sc.token.colorTextTertiary, fontSize: 13 }}>
                        {apSearch ? "No matching APs found." : "All detected APs are already whitelisted."}
                      </div>
                    ) : (
                      <div style={{ maxHeight: 320, overflowY: "auto" }}>
                        {availableAPs.map((ap) => (
                          <div
                            key={ap.bssid}
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              padding: "8px 12px",
                              borderRadius: 6,
                              border: `1px solid ${sc.token.colorBorderSecondary}`,
                              marginBottom: 6,
                              background: sc.token.colorBgContainer,
                            }}
                          >
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                                <Text strong style={{ fontSize: 13 }}>
                                  {ap.ssid || <Text type="secondary" italic>Hidden</Text>}
                                </Text>
                                <Text code style={{ fontSize: 11 }}>{ap.bssid}</Text>
                              </div>
                              <div style={{ display: "flex", gap: 8, marginTop: 4, flexWrap: "wrap", alignItems: "center" }}>
                                {ap.security && (
                                  <Tag style={{ fontSize: 10, margin: 0, lineHeight: "16px" }}>
                                    {ap.security}
                                  </Tag>
                                )}
                                <Tag color="blue" style={{ fontSize: 10, margin: 0, lineHeight: "16px" }}>
                                  Ch {ap.channel}
                                </Tag>
                                <Text type="secondary" style={{ fontSize: 11 }}>
                                  {ap.signal_strength} dBm
                                </Text>
                              </div>
                            </div>
                            <div style={{ display: "flex", alignItems: "center", gap: 8, marginLeft: 12, flexShrink: 0 }}>
                              <Input
                                size="small"
                                placeholder="Note (optional)"
                                value={quickAddNotes[ap.bssid] || ""}
                                onChange={(e) => setQuickAddNotes(prev => ({ ...prev, [ap.bssid]: e.target.value }))}
                                style={{ width: 150 }}
                              />
                              {allDevices.filter(d => d.enabled).length > 1 ? (
                                <Dropdown
                                  trigger={["click"]}
                                  menu={{
                                    items: buildAddMenuItems((deviceId, scopeLabel) =>
                                      handleQuickAdd(ap, deviceId, scopeLabel),
                                    ),
                                  }}
                                >
                                  <Button
                                    size="small"
                                    type="primary"
                                    ghost
                                    icon={<PlusOutlined />}
                                  >
                                    Add to…
                                  </Button>
                                </Dropdown>
                              ) : (
                                <Button
                                  size="small"
                                  type="primary"
                                  ghost
                                  icon={<PlusOutlined />}
                                  onClick={() => {
                                    const only = allDevices.find(d => d.enabled);
                                    handleQuickAdd(ap, only?.id, only?.name || "device");
                                  }}
                                >
                                  Add
                                </Button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </Card>

                  {/* Manual add form */}
                  <Collapse
                    size="small"
                    items={[{
                      key: "manual",
                      label: (
                        <Space>
                          <ToolOutlined />
                          <span>Add Manually</span>
                          <Text type="secondary" style={{ fontSize: 12, fontWeight: 400 }}>
                            Enter AP details by hand
                          </Text>
                        </Space>
                      ),
                      children: (
                        <Form form={addForm} layout="vertical">
                          <Row gutter={16}>
                            <Col xs={24} md={8}>
                              <Form.Item
                                name="ssid"
                                label="SSID"
                                rules={[{ required: true, message: "SSID is required" }]}
                              >
                                <Input placeholder="HomeNetwork" />
                              </Form.Item>
                            </Col>
                            <Col xs={24} md={8}>
                              <Form.Item
                                name="bssid"
                                label="BSSID (optional)"
                                extra="Leave empty to allow any BSSID for this SSID"
                              >
                                <Input placeholder="AA:BB:CC:DD:EE:FF" />
                              </Form.Item>
                            </Col>
                            <Col xs={24} md={8}>
                              <Form.Item
                                name="security"
                                label="Security (optional)"
                                extra="Omit to skip downgrade check"
                              >
                                <Input placeholder="WPA2-PSK/CCMP" />
                              </Form.Item>
                            </Col>
                          </Row>
                          <Row gutter={16}>
                            <Col xs={24} md={8}>
                              <Form.Item
                                name="channel"
                                label="Channel (optional)"
                                extra="Omit to allow any channel"
                              >
                                <InputNumber
                                  min={1}
                                  max={165}
                                  placeholder="6"
                                  style={{ width: "100%" }}
                                />
                              </Form.Item>
                            </Col>
                            <Col xs={24} md={16}>
                              <Form.Item name="notes" label="Notes (optional)">
                                <Input placeholder="Living room router" />
                              </Form.Item>
                            </Col>
                          </Row>
                          {allDevices.filter(d => d.enabled).length > 1 ? (
                            <Dropdown
                              trigger={["click"]}
                              menu={{
                                items: buildAddMenuItems((deviceId, scopeLabel) => {
                                  addForm
                                    .validateFields()
                                    .then(values => handleAddWhitelist(values, deviceId, scopeLabel))
                                    .catch(() => {});
                                }),
                              }}
                            >
                              <Button
                                type="primary"
                                icon={<PlusOutlined />}
                                loading={addingEntry}
                              >
                                Add to Whitelist…
                              </Button>
                            </Dropdown>
                          ) : (
                            <Button
                              type="primary"
                              icon={<PlusOutlined />}
                              loading={addingEntry}
                              onClick={() => {
                                const only = allDevices.find(d => d.enabled);
                                addForm
                                  .validateFields()
                                  .then(values => handleAddWhitelist(values, only?.id, only?.name || "device"))
                                  .catch(() => {});
                              }}
                            >
                              Add to Whitelist
                            </Button>
                          )}
                        </Form>
                      ),
                    }]}
                  />

                  <Card
                    size="small"
                    title={`Whitelisted Access Points (${groupedWhitelist.length}${whitelist.length !== groupedWhitelist.length ? ` · ${whitelist.length} device entries` : ""})`}
                    extra={
                      <Button
                        icon={<ReloadOutlined />}
                        size="small"
                        onClick={loadWhitelist}
                        loading={whitelistLoading}
                      >
                        Refresh
                      </Button>
                    }
                  >
                    <Table
                      dataSource={groupedWhitelist}
                      columns={whitelistColumns}
                      rowKey="key"
                      loading={whitelistLoading}
                      pagination={{ pageSize: 10 }}
                      size="small"
                      locale={{
                        emptyText: "No whitelist entries yet. Add your legitimate APs above.",
                      }}
                    />
                  </Card>

                  <Modal
                    title={editingEntry ? `Edit "${editingEntry.ssid}"` : "Edit Whitelist Entry"}
                    open={editModalOpen}
                    onOk={handleEditSubmit}
                    onCancel={() => { setEditModalOpen(false); setEditingEntry(null); }}
                    confirmLoading={editingLoading}
                    okText="Save"
                    destroyOnHidden
                  >
                    <Form form={editForm} layout="vertical" preserve={false}>
                      <Form.Item label="SSID">
                        <Input value={editingEntry?.ssid} disabled />
                      </Form.Item>
                      <Form.Item name="bssid" label="BSSID">
                        <Input placeholder="Leave empty for any BSSID" />
                      </Form.Item>
                      <Form.Item name="security" label="Security">
                        <Input placeholder="e.g. WPA2-PSK/CCMP" />
                      </Form.Item>
                      <Form.Item name="channel" label="Channel">
                        <InputNumber min={1} max={196} placeholder="Any" style={{ width: "100%" }} />
                      </Form.Item>
                      <Form.Item name="notes" label="Notes">
                        <Input.TextArea rows={2} placeholder="Optional notes" />
                      </Form.Item>
                    </Form>
                  </Modal>
                </Space>
              ),
            },
            {
              key: "detection",
              label: (
                <span>
                  <SettingOutlined /> Detection Settings
                </span>
              ),
              children: (
                <div>
                  {/* Device selector for detection config */}
                  <div style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    background: sc.token.colorFillQuaternary,
                    borderRadius: 8,
                    padding: "10px 16px",
                    border: `1px solid ${sc.token.colorBorderSecondary}`,
                    marginBottom: 16,
                  }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <Text type="secondary" style={{ fontSize: 13 }}>Configure for:</Text>
                      <Tag
                        color={configDeviceId === "all" ? "blue" : "default"}
                        style={{ cursor: "pointer", fontSize: 12, margin: 0 }}
                        onClick={() => setConfigDeviceId("all")}
                      >
                        All devices
                      </Tag>
                      {allDevices.filter(d => d.enabled).map(d => (
                        <Tag
                          key={d.id}
                          color={configDeviceId === d.id ? "blue" : "default"}
                          style={{ cursor: "pointer", fontSize: 12, margin: 0 }}
                          onClick={() => setConfigDeviceId(d.id)}
                        >
                          {d.name}
                        </Tag>
                      ))}
                    </div>
                    <Button
                      icon={<ReloadOutlined />}
                      size="small"
                      onClick={loadConfig}
                      loading={configLoading}
                    >
                      Refresh
                    </Button>
                  </div>

                  {/* Unknown SSID toggle */}
                  <Card size="small" style={{ marginBottom: 16 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <div>
                        <Text strong>Alert on Unknown SSIDs</Text>
                        <br />
                        <Text type="secondary" style={{ fontSize: 12 }}>
                          When enabled and the whitelist is non-empty, any SSID not in the whitelist
                          triggers an <Tag color="gold" style={{ margin: 0, fontSize: 10 }}>unknown_ssid</Tag> alert.
                        </Text>
                      </div>
                      <Switch
                        checked={config.alert_unknown_ssids}
                        onChange={(val) => updateConfigField("alert_unknown_ssids", val)}
                      />
                    </div>
                  </Card>

                  {/* Detection categories */}
                  <Collapse
                    defaultActiveKey={CATEGORIES.map(c => c.key)}
                    style={{ background: "transparent", border: "none" }}
                    items={CATEGORIES.map((cat) => {
                      const { total, enabled } = getCategoryCounts(cat);
                      return {
                        key: cat.key,
                        style: { marginBottom: 12, borderRadius: 8, border: `1px solid ${sc.token.colorBorderSecondary}`, overflow: "hidden" },
                        label: (
                          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                            <span style={{ color: sc.accent(cat.accent), fontSize: 16 }}>{cat.icon}</span>
                            <div>
                              <Text strong>{cat.label}</Text>
                              <Text type="secondary" style={{ fontSize: 12, marginLeft: 8 }}>
                                {cat.description}
                              </Text>
                            </div>
                            <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 8 }}>
                              <Tag
                                color={enabled === total ? "green" : enabled === 0 ? "default" : "blue"}
                                style={{ borderRadius: 10, fontSize: 11, margin: 0 }}
                              >
                                {enabled}/{total} active
                              </Tag>
                              <Switch
                                size="small"
                                checked={enabled > 0}
                                onChange={(checked, e) => {
                                  e.stopPropagation();
                                  toggleCategory(cat, checked);
                                }}
                              />
                            </div>
                          </div>
                        ),
                        children: (
                          <div>
                            {cat.items.map((item) => (
                              <DetectionRow
                                key={item.key}
                                item={item}
                                config={config}
                                updateConfig={updateConfigField}
                              />
                            ))}
                          </div>
                        ),
                      };
                    })}
                  />

                  {/* Sticky save bar */}
                  <div style={{
                    position: "sticky",
                    bottom: 0,
                    background: sc.token.colorBgContainer,
                    padding: "12px 0",
                    borderTop: `1px solid ${sc.token.colorBorderSecondary}`,
                    marginTop: 16,
                    zIndex: 10,
                  }}>
                    <Button
                      type="primary"
                      icon={<SaveOutlined />}
                      onClick={handleSaveConfig}
                      loading={savingConfig}
                      size="large"
                    >
                      Save Configuration
                    </Button>
                    <Text type="secondary" style={{ marginLeft: 12, fontSize: 12 }}>
                      Saving to: <Text strong style={{ fontSize: 12 }}>{configDeviceId === "all" ? "All devices" : allDevices.find(d => d.id === configDeviceId)?.name || "selected device"}</Text>
                    </Text>
                  </div>
                </div>
              ),
            },
          ]}
        />
      </Space>
    </div>
  );
};
