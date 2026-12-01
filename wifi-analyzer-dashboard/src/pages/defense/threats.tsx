import React, { useState, useEffect, useCallback } from "react";
import { useGetIdentity } from "@refinedev/core";
import { useNavigate } from "react-router-dom";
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
  Badge,
  Tooltip,
  Popconfirm,
  Spin,
  Empty,
  Select,
} from "antd";
import {
  ReloadOutlined,
  SecurityScanOutlined,
  WarningOutlined,
  DeleteOutlined,
  EyeInvisibleOutlined,
  RadarChartOutlined,
  SafetyCertificateOutlined,
  ClockCircleOutlined,
  ExclamationCircleOutlined,
  LinkOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import relativeTime from "dayjs/plugin/relativeTime";
import { AuthUser } from "../../services/authProvider";
import { listDevices, DevicePublic } from "../../services/deviceApi";
import {
  getAlerts,
  dismissAlert,
  deleteAlert,
  clearAllAlerts,
  getKarmaEntries,
  getDetectionConfig,
  RogueAlert,
} from "../../services/rogueDetectionApi";

dayjs.extend(relativeTime);

const { Title, Text } = Typography;

const SEVERITY_COLOR: Record<string, string> = {
  high: "#ff4d4f",
  medium: "#fa8c16",
  low: "#faad14",
};

const SEVERITY_BG: Record<string, string> = {
  high: "#fff2f0",
  medium: "#fff7e6",
  low: "#fffbe6",
};

const SEVERITY_ICON: Record<string, React.ReactNode> = {
  high: <ExclamationCircleOutlined style={{ color: "#ff4d4f", fontSize: 20 }} />,
  medium: <WarningOutlined style={{ color: "#fa8c16", fontSize: 20 }} />,
  low: <ClockCircleOutlined style={{ color: "#faad14", fontSize: 20 }} />,
};

const ALERT_TYPE_LABEL: Record<string, string> = {
  evil_twin: "Evil Twin",
  downgrade_attack: "Downgrade Attack",
  suspicious_channel: "Suspicious Channel",
  unknown_ssid: "Unknown SSID",
  karma_attack: "Karma/MANA Attack",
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
  probe_resp_flood: "Probe Response Flood",
  hidden_ssid_enum: "Hidden SSID Enum",
  signal_anomaly: "Signal Anomaly",
};

const ALERT_CATEGORY: Record<string, { label: string; color: string }> = {
  evil_twin: { label: "Impersonation", color: "red" },
  downgrade_attack: { label: "Impersonation", color: "red" },
  suspicious_channel: { label: "Impersonation", color: "red" },
  ssid_spoofing: { label: "Impersonation", color: "red" },
  rapid_bssid_change: { label: "Impersonation", color: "red" },
  signal_anomaly: { label: "Impersonation", color: "red" },
  unknown_ssid: { label: "Impersonation", color: "red" },
  deauth_flood: { label: "Flood / DoS", color: "volcano" },
  beacon_flood: { label: "Flood / DoS", color: "volcano" },
  auth_flood: { label: "Flood / DoS", color: "volcano" },
  disassoc_flood: { label: "Flood / DoS", color: "volcano" },
  assoc_flood: { label: "Flood / DoS", color: "volcano" },
  probe_flood: { label: "Flood / DoS", color: "volcano" },
  probe_resp_flood: { label: "Flood / DoS", color: "volcano" },
  rts_cts_abuse: { label: "Flood / DoS", color: "volcano" },
  karma_attack: { label: "Reconnaissance", color: "purple" },
  wps_bruteforce: { label: "Reconnaissance", color: "purple" },
  null_probe_resp: { label: "Reconnaissance", color: "purple" },
  pmkid_attack: { label: "Reconnaissance", color: "purple" },
  client_targeted_deauth: { label: "Reconnaissance", color: "purple" },
  hidden_ssid_enum: { label: "Reconnaissance", color: "purple" },
};

// --- Consolidated alert: one or more raw alerts grouped by (type, bssid) ---
interface ConsolidatedAlert extends RogueAlert {
  _device_names: string[];
  _device_ids: number[];
  _source_alerts: { id: string; device_id: number; device_name: string }[];
}

// --- Alert Card Component ---
const AlertCard: React.FC<{
  alert: ConsolidatedAlert;
  onDismiss: (id: string, deviceId?: number) => void;
  onDelete: (id: string, deviceId?: number) => void;
  onViewDetail: (alert: ConsolidatedAlert) => void;
}> = ({ alert, onDismiss, onDelete, onViewDetail }) => {
  const severity = alert.severity || "low";
  const category = ALERT_CATEGORY[alert.alert_type];
  const timeAgo = dayjs(alert.timestamp).fromNow();
  const timeFormatted = dayjs(alert.timestamp).format("YYYY-MM-DD HH:mm:ss");

  return (
    <div
      style={{
        borderLeft: `4px solid ${SEVERITY_COLOR[severity]}`,
        background: alert.dismissed ? "#fafafa" : SEVERITY_BG[severity],
        borderRadius: 8,
        padding: "14px 18px",
        marginBottom: 10,
        opacity: alert.dismissed ? 0.65 : 1,
        transition: "all 0.2s",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
        <div style={{ display: "flex", gap: 12, flex: 1, minWidth: 0 }}>
          <div style={{ paddingTop: 2 }}>{SEVERITY_ICON[severity]}</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            {/* First line: type + severity + category + status */}
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <Text strong style={{ fontSize: 14 }}>
                {ALERT_TYPE_LABEL[alert.alert_type] || alert.alert_type}
              </Text>
              <Tag color={SEVERITY_COLOR[severity]} style={{ margin: 0, borderRadius: 4, textTransform: "uppercase", fontSize: 10, lineHeight: "18px" }}>
                {severity}
              </Tag>
              {category && (
                <Tag color={category.color} style={{ margin: 0, borderRadius: 4, fontSize: 10, lineHeight: "18px" }}>
                  {category.label}
                </Tag>
              )}
              {alert.dismissed && (
                <Tag color="default" style={{ margin: 0, borderRadius: 4, fontSize: 10, lineHeight: "18px" }}>
                  Dismissed
                </Tag>
              )}
            </div>

            {/* Second line: BSSID + SSID */}
            <div style={{ marginTop: 6, display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center" }}>
              <Text style={{ fontSize: 12 }}>
                <Text type="secondary" style={{ fontSize: 12 }}>BSSID: </Text>
                <Text code style={{ fontSize: 12 }}>{alert.bssid}</Text>
              </Text>
              {alert.ssid && (
                <Text style={{ fontSize: 12 }}>
                  <Text type="secondary" style={{ fontSize: 12 }}>SSID: </Text>
                  <Text strong style={{ fontSize: 12 }}>{alert.ssid}</Text>
                </Text>
              )}
            </div>

            {/* Third line: details */}
            {alert.details && (
              <div style={{ marginTop: 6 }}>
                <Text type="secondary" style={{ fontSize: 12, lineHeight: "18px" }}>
                  {alert.details}
                </Text>
              </div>
            )}

            {/* Device + Timestamp */}
            <div style={{ marginTop: 6, display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
              <Tooltip title={timeFormatted}>
                <Text type="secondary" style={{ fontSize: 11 }}>
                  <ClockCircleOutlined style={{ marginRight: 4 }} />
                  {timeAgo}
                </Text>
              </Tooltip>
              <span style={{ display: "inline-flex", gap: 4, alignItems: "center" }}>
                {alert._device_names.map((name) => (
                  <Tag key={name} style={{ margin: 0, fontSize: 10, lineHeight: "16px" }}>{name}</Tag>
                ))}
                {alert._device_names.length > 1 && (
                  <Text type="secondary" style={{ fontSize: 10 }}>
                    ({alert._device_names.length} devices)
                  </Text>
                )}
              </span>
            </div>
          </div>
        </div>

        {/* Actions */}
        <Space size={4} style={{ marginLeft: 12, flexShrink: 0 }}>
          <Tooltip title="View details">
            <Button
              size="small"
              type="text"
              icon={<LinkOutlined />}
              aria-label="View alert details"
              onClick={() => onViewDetail(alert)}
            />
          </Tooltip>
          {!alert.dismissed && (
            <Tooltip title={alert._source_alerts.length > 1 ? "Dismiss on all devices" : "Dismiss"}>
              <Button
                size="small"
                type="text"
                icon={<EyeInvisibleOutlined />}
                aria-label="Dismiss alert"
                onClick={() => alert._source_alerts.forEach(s => onDismiss(s.id, s.device_id))}
              />
            </Tooltip>
          )}
          <Popconfirm
            title={alert._source_alerts.length > 1 ? "Delete this alert from all devices?" : "Delete this alert?"}
            onConfirm={() => alert._source_alerts.forEach(s => onDelete(s.id, s.device_id))}
          >
            <Tooltip title="Delete">
              <Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label="Delete alert" />
            </Tooltip>
          </Popconfirm>
        </Space>
      </div>
    </div>
  );
};

// --- Main Page ---
export const DefenseThreatsPage: React.FC = () => {
  const { data: user } = useGetIdentity<AuthUser>();
  const navigate = useNavigate();

  const [allDevices, setAllDevices] = useState<DevicePublic[]>([]);

  const [alerts, setAlerts] = useState<ConsolidatedAlert[]>([]);
  const [alertsLoading, setAlertsLoading] = useState(false);
  const [showAllAlerts, setShowAllAlerts] = useState(false);
  const [alertTotal, setAlertTotal] = useState(0);
  const [alertActive, setAlertActive] = useState(0);
  const [severityFilter, setSeverityFilter] = useState<Set<string>>(new Set());
  const [typeFilter, setTypeFilter] = useState<string | null>(null);
  const [timeRangeHours, setTimeRangeHours] = useState<number | null>(null);

  const [karmaEntries, setKarmaEntries] = useState<Record<string, string[]>>({});
  const [karmaLoading, setKarmaLoading] = useState(false);
  const [karmaThreshold, setKarmaThreshold] = useState(3);

  // Data loaders

  const loadDevices = useCallback(async () => {
    if (!user) return;
    try {
      const devices = await listDevices();
      setAllDevices(devices);
    } catch {
      // not critical
    }
  }, [user?.id]);

  const loadAlerts = useCallback(async () => {
    if (!user || allDevices.length === 0) return;
    setAlertsLoading(true);
    try {
      const enabledDevices = allDevices.filter(d => d.enabled);
      const results = await Promise.allSettled(
        enabledDevices.map(async (device) => {
          const res = await getAlerts(!showAllAlerts, device.id);
          return { device, alerts: res.alerts || [], total: res.total ?? 0, active: res.active ?? 0 };
        })
      );

      // Flatten all alerts with device info
      const allRawAlerts: (RogueAlert & { _device_id: number; _device_name: string })[] = [];
      let totalSum = 0;
      let activeSum = 0;

      for (const r of results) {
        if (r.status !== "fulfilled") continue;
        totalSum += r.value.total;
        activeSum += r.value.active;
        for (const a of r.value.alerts) {
          allRawAlerts.push({ ...a, _device_id: r.value.device.id, _device_name: r.value.device.name });
        }
      }

      // Consolidate: group by (alert_type, bssid) — same attack on same target
      const groups = new Map<string, ConsolidatedAlert>();
      for (const a of allRawAlerts) {
        const key = `${a.alert_type}::${a.bssid}`;
        const existing = groups.get(key);
        if (existing) {
          // Merge into existing — keep the most recent timestamp, highest severity
          if (!existing._device_ids.includes(a._device_id)) {
            existing._device_ids.push(a._device_id);
            existing._device_names.push(a._device_name);
          }
          existing._source_alerts.push({ id: a.id, device_id: a._device_id, device_name: a._device_name });
          if (new Date(a.timestamp) > new Date(existing.timestamp)) {
            existing.timestamp = a.timestamp;
          }
          const sevOrder = { high: 3, medium: 2, low: 1 };
          if ((sevOrder[a.severity] || 0) > (sevOrder[existing.severity] || 0)) {
            existing.severity = a.severity;
          }
          if (!existing.dismissed && a.dismissed) {
            // keep as not dismissed if any source is active
          } else if (existing.dismissed && !a.dismissed) {
            existing.dismissed = false;
          }
        } else {
          groups.set(key, {
            ...a,
            _device_names: [a._device_name],
            _device_ids: [a._device_id],
            _source_alerts: [{ id: a.id, device_id: a._device_id, device_name: a._device_name }],
          });
        }
      }

      setAlerts(Array.from(groups.values()));
      setAlertTotal(totalSum);
      setAlertActive(activeSum);
    } catch (err) {
      message.error((err as Error).message || "Failed to load alerts");
    } finally {
      setAlertsLoading(false);
    }
  }, [user, showAllAlerts, allDevices]);

  const loadKarma = useCallback(async () => {
    if (!user) return;
    setKarmaLoading(true);
    try {
      const firstDevice = allDevices.find(d => d.enabled);
      const res = await getKarmaEntries(firstDevice?.id);
      setKarmaEntries(res.entries || {});
    } catch (err) {
      message.error((err as Error).message || "Failed to load karma data");
    } finally {
      setKarmaLoading(false);
    }
  }, [user?.id, allDevices]);

  const loadConfig = useCallback(async () => {
    if (!user) return;
    try {
      const firstDevice = allDevices.find(d => d.enabled);
      const cfg = await getDetectionConfig(firstDevice?.id);
      setKarmaThreshold(cfg.karma_threshold);
    } catch {
      // not critical for this page
    }
  }, [user?.id, allDevices]);

  useEffect(() => { loadDevices(); }, [loadDevices]);
  useEffect(() => { loadAlerts(); }, [loadAlerts]);
  useEffect(() => { loadKarma(); loadConfig(); }, [loadKarma, loadConfig]);

  // WebSocket: reload alerts on new rogue alert event
  useEffect(() => {
    const handler = (event: any) => {
      if (event.detail?.type === "rogue_alert_detected") {
        loadAlerts();
      }
    };
    window.addEventListener("ws-notification", handler);
    return () => window.removeEventListener("ws-notification", handler);
  }, [loadAlerts]);

  // Alert actions

  const handleDismiss = async (id: string, deviceId?: number) => {
    try {
      await dismissAlert(id, deviceId);
      loadAlerts();
    } catch (err) {
      message.error((err as Error).message || "Failed to dismiss alert");
    }
  };

  const handleDeleteAlert = async (id: string, deviceId?: number) => {
    try {
      await deleteAlert(id, deviceId);
      loadAlerts();
    } catch (err) {
      message.error((err as Error).message || "Failed to delete alert");
    }
  };

  const handleClearAll = async () => {
    try {
      const enabledDevices = allDevices.filter(d => d.enabled);
      const results = await Promise.allSettled(enabledDevices.map(d => clearAllAlerts(d.id)));
      // [T4] Don't report success for devices that didn't actually clear.
      const failed = enabledDevices.filter((_, i) => results[i].status === "rejected");
      if (failed.length === 0) {
        message.success("All alerts cleared");
      } else {
        message.warning(`Alerts not cleared on: ${failed.map(d => d.name).join(", ")}`);
      }
      loadAlerts();
    } catch (err) {
      message.error((err as Error).message || "Failed to clear alerts");
    }
  };

  // Karma table

  const karmaTableData = Object.entries(karmaEntries).map(([bssid, ssids]) => ({
    bssid,
    ssids,
    count: ssids.length,
  }));

  const karmaColumns = [
    {
      title: "BSSID",
      dataIndex: "bssid",
      key: "bssid",
      render: (bssid: string) => <Text code>{bssid}</Text>,
    },
    {
      title: "SSIDs Responded To",
      dataIndex: "ssids",
      key: "ssids",
      render: (ssids: string[]) => (
        <Space wrap size={4}>
          {ssids.map((ssid) => (
            <Tag key={ssid} color="blue">{ssid}</Tag>
          ))}
        </Space>
      ),
    },
    {
      title: "Count",
      dataIndex: "count",
      key: "count",
      width: 90,
      sorter: (a: any, b: any) => b.count - a.count,
      render: (count: number) => (
        <Tag color={count >= karmaThreshold ? "red" : "default"}>
          {count}
        </Tag>
      ),
    },
  ];

  // Computed stats
  const highSeverityActive = alerts.filter(
    (a) => a.severity === "high" && !a.dismissed
  ).length;

  const alertsByType = alerts.reduce<Record<string, number>>((acc, a) => {
    if (!a.dismissed) {
      acc[a.alert_type] = (acc[a.alert_type] || 0) + 1;
    }
    return acc;
  }, {});

  // Apply filters + sort: active first, then by timestamp desc
  const cutoffMs = timeRangeHours != null ? Date.now() - timeRangeHours * 3600_000 : null;
  const filteredAlerts = alerts.filter((a) => {
    if (severityFilter.size > 0 && !severityFilter.has(a.severity || "low")) return false;
    if (typeFilter && a.alert_type !== typeFilter) return false;
    if (cutoffMs != null && new Date(a.timestamp).getTime() < cutoffMs) return false;
    return true;
  });
  const sortedAlerts = [...filteredAlerts].sort((a, b) => {
    if (a.dismissed !== b.dismissed) return a.dismissed ? 1 : -1;
    return new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime();
  });
  const availableTypes = Array.from(new Set(alerts.map((a) => a.alert_type))).sort();
  const activeFilterCount =
    severityFilter.size + (typeFilter ? 1 : 0) + (timeRangeHours != null ? 1 : 0);
  const clearFilters = () => {
    setSeverityFilter(new Set());
    setTypeFilter(null);
    setTimeRangeHours(null);
  };

  return (
    <div style={{ padding: 24 }}>
      <Space orientation="vertical" size="large" style={{ width: "100%" }}>
        {/* Header */}
        <Card>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
            <div style={{ minWidth: 0, flex: "1 1 240px" }}>
              <Title level={2} style={{ margin: 0 }}>
                <SafetyCertificateOutlined style={{ marginRight: 8, color: "#cf1322" }} />
                Detected Threats
              </Title>
              <Text type="secondary">
                Real-time alerts from passive wireless threat detection
              </Text>
            </div>
            <Button
              type="primary"
              icon={<ReloadOutlined />}
              onClick={() => { loadAlerts(); loadKarma(); }}
              loading={alertsLoading}
            >
              Refresh
            </Button>
          </div>
        </Card>

        {/* Stats row */}
        <Row gutter={12}>
          <Col xs={12} sm={6}>
            <Card size="small" style={{ borderTop: "3px solid #1890ff" }}>
              <div style={{ textAlign: "center" }}>
                <Text type="secondary" style={{ fontSize: 12 }}>Total Alerts</Text>
                <div style={{ fontSize: 28, fontWeight: 700, color: "#1890ff", lineHeight: "36px" }}>
                  {alertTotal}
                </div>
              </div>
            </Card>
          </Col>
          <Col xs={12} sm={6}>
            <Card size="small" style={{ borderTop: `3px solid ${alertActive > 0 ? "#ff4d4f" : "#d9d9d9"}` }}>
              <div style={{ textAlign: "center" }}>
                <Text type="secondary" style={{ fontSize: 12 }}>Active</Text>
                <div style={{ fontSize: 28, fontWeight: 700, color: alertActive > 0 ? "#ff4d4f" : "#8c8c8c", lineHeight: "36px" }}>
                  {alertActive}
                </div>
              </div>
            </Card>
          </Col>
          <Col xs={12} sm={6}>
            <Card size="small" style={{ borderTop: `3px solid ${highSeverityActive > 0 ? "#ff4d4f" : "#d9d9d9"}` }}>
              <div style={{ textAlign: "center" }}>
                <Text type="secondary" style={{ fontSize: 12 }}>High Severity</Text>
                <div style={{ fontSize: 28, fontWeight: 700, color: highSeverityActive > 0 ? "#ff4d4f" : "#8c8c8c", lineHeight: "36px" }}>
                  {highSeverityActive}
                </div>
              </div>
            </Card>
          </Col>
          <Col xs={12} sm={6}>
            <Card size="small" style={{ borderTop: "3px solid #722ed1" }}>
              <div style={{ textAlign: "center" }}>
                <Text type="secondary" style={{ fontSize: 12 }}>Attack Types</Text>
                <div style={{ fontSize: 28, fontWeight: 700, color: "#722ed1", lineHeight: "36px" }}>
                  {Object.keys(alertsByType).length}
                </div>
                {Object.keys(alertsByType).length > 0 && (
                  <div style={{ marginTop: 4 }}>
                    {Object.entries(alertsByType).map(([t, c]) => (
                      <Tag key={t} style={{ fontSize: 10, marginBottom: 2, padding: "0 4px" }}>
                        {ALERT_TYPE_LABEL[t] || t}: {c}
                      </Tag>
                    ))}
                  </div>
                )}
              </div>
            </Card>
          </Col>
        </Row>

        {/* Tabs */}
        <Tabs
          defaultActiveKey="alerts"
          items={[
            {
              key: "alerts",
              label: (
                <span>
                  <WarningOutlined />
                  {" Alerts"}
                  {alertActive > 0 && (
                    <Badge count={alertActive} size="small" style={{ marginLeft: 6 }} />
                  )}
                </span>
              ),
              children: (
                <Card
                  size="small"
                  title={
                    <Space>
                      <SecurityScanOutlined />
                      <span>
                        {showAllAlerts ? "All Alerts" : "Active Alerts"}
                        <Text type="secondary" style={{ fontWeight: 400, fontSize: 13, marginLeft: 8 }}>
                          ({sortedAlerts.length})
                        </Text>
                      </span>
                    </Space>
                  }
                  extra={
                    <Space>
                      <Tooltip title={showAllAlerts ? "Showing all alerts including dismissed" : "Showing active alerts only"}>
                        <Switch
                          checked={showAllAlerts}
                          onChange={setShowAllAlerts}
                          checkedChildren="All"
                          unCheckedChildren="Active"
                          size="small"
                        />
                      </Tooltip>
                      <Popconfirm
                        title="Clear all alerts (active and dismissed)?"
                        description={`Clears alerts on every enabled device (${allDevices.filter(d => d.enabled).map(d => d.name).join(", ") || "none"}). This cannot be undone.`}
                        onConfirm={handleClearAll}
                        okText="Clear All"
                        okButtonProps={{ danger: true }}
                      >
                        <Button danger size="small" icon={<DeleteOutlined />}>
                          Clear All
                        </Button>
                      </Popconfirm>
                    </Space>
                  }
                >
                  <div
                    style={{
                      display: "flex",
                      gap: 8,
                      alignItems: "center",
                      flexWrap: "wrap",
                      marginBottom: 12,
                      paddingBottom: 8,
                      borderBottom: "1px solid #f0f0f0",
                    }}
                  >
                    <Text type="secondary" style={{ fontSize: 12 }}>Severity:</Text>
                    {(["high", "medium", "low"] as const).map((sev) => {
                      const active = severityFilter.has(sev);
                      return (
                        <Tag.CheckableTag
                          key={sev}
                          checked={active}
                          onChange={(checked) => {
                            setSeverityFilter((prev) => {
                              const next = new Set(prev);
                              if (checked) next.add(sev); else next.delete(sev);
                              return next;
                            });
                          }}
                          style={{
                            textTransform: "uppercase",
                            fontSize: 10,
                            padding: "2px 8px",
                            borderRadius: 4,
                            border: `1px solid ${active ? SEVERITY_COLOR[sev] : "#d9d9d9"}`,
                            background: active ? SEVERITY_COLOR[sev] : undefined,
                            color: active ? "#fff" : undefined,
                          }}
                        >
                          {sev}
                        </Tag.CheckableTag>
                      );
                    })}
                    <Select
                      size="small"
                      placeholder="All types"
                      value={typeFilter}
                      onChange={setTypeFilter}
                      allowClear
                      style={{ minWidth: 180 }}
                      options={availableTypes.map((t) => ({
                        label: ALERT_TYPE_LABEL[t] || t,
                        value: t,
                      }))}
                    />
                    <Select
                      size="small"
                      placeholder="Any time"
                      value={timeRangeHours}
                      onChange={(v: number | null) => setTimeRangeHours(v ?? null)}
                      allowClear
                      style={{ minWidth: 130 }}
                      options={[
                        { label: "Last hour", value: 1 },
                        { label: "Last 6 hours", value: 6 },
                        { label: "Last 24 hours", value: 24 },
                        { label: "Last 7 days", value: 168 },
                      ]}
                    />
                    {activeFilterCount > 0 && (
                      <Button size="small" type="link" onClick={clearFilters}>
                        Clear filters ({activeFilterCount})
                      </Button>
                    )}
                  </div>

                  {alertsLoading && alerts.length === 0 ? (
                    <div style={{ textAlign: "center", padding: 60 }}>
                      <Spin size="large" />
                    </div>
                  ) : sortedAlerts.length === 0 ? (
                    <Empty
                      description={
                        <span>
                          {activeFilterCount > 0
                            ? "No alerts match the current filters"
                            : <>No {showAllAlerts ? "" : "active "}alerts detected</>}
                          <br />
                          <Text type="secondary" style={{ fontSize: 12 }}>
                            {activeFilterCount > 0
                              ? "Try clearing filters or expanding the time range"
                              : "The detection engine is monitoring traffic against your whitelist"}
                          </Text>
                        </span>
                      }
                      style={{ padding: "40px 0" }}
                    />
                  ) : (
                    <div style={{ maxHeight: 700, overflowY: "auto", padding: "4px 0" }}>
                      {sortedAlerts.map((alert) => (
                        <AlertCard
                          key={alert.id}
                          alert={alert}
                          onDismiss={handleDismiss}
                          onDelete={handleDeleteAlert}
                          onViewDetail={(a) => navigate(`/defense/alerts/${a.id}`, { state: { alert: a } })}
                        />
                      ))}
                    </div>
                  )}
                </Card>
              ),
            },
            {
              key: "karma",
              label: (
                <span>
                  <RadarChartOutlined /> Karma Tracker
                </span>
              ),
              children: (
                <Card
                  size="small"
                  title={
                    <Space>
                      <RadarChartOutlined />
                      <span>BSSID &rarr; SSID Response Map</span>
                    </Space>
                  }
                >
                  <div style={{
                    background: "#f0f5ff",
                    borderRadius: 6,
                    padding: "10px 14px",
                    marginBottom: 16,
                    fontSize: 12,
                    color: "#595959",
                  }}>
                    A <Tag color="magenta" style={{ margin: 0, fontSize: 11 }}>Karma/MANA</Tag> alert
                    fires when a single BSSID responds to{" "}
                    <strong>{karmaThreshold}+</strong> distinct SSIDs.
                    Counts in <Tag color="red" style={{ margin: 0, fontSize: 11 }}>red</Tag> have reached the threshold.
                  </div>
                  {karmaLoading && Object.keys(karmaEntries).length === 0 ? (
                    <div style={{ textAlign: "center", padding: 40 }}>
                      <Spin />
                    </div>
                  ) : (
                    <Table
                      dataSource={karmaTableData}
                      columns={karmaColumns}
                      rowKey="bssid"
                      loading={karmaLoading}
                      pagination={{ pageSize: 15 }}
                      size="small"
                      locale={{ emptyText: "No probe-response data captured yet." }}
                    />
                  )}
                </Card>
              ),
            },
          ]}
        />
      </Space>
    </div>
  );
};
