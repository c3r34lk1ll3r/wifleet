import React, { useState, useEffect, useCallback, useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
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
  LinkOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import relativeTime from "dayjs/plugin/relativeTime";
import { AuthUser } from "../../services/authProvider";
import {
  dismissAlert,
  deleteAlert,
  clearAllAlerts,
  getKarmaEntries,
  getDetectionConfig,
  RogueAlert,
} from "../../services/rogueDetectionApi";

dayjs.extend(relativeTime);

import { severityTone, toneTagColor, useSemanticColors, type Severity } from "../../theme/semantic";
import { SeverityIcon } from "../../components/SeverityIcon";
import { PageContainer, PageHeader } from "../../components/layout/PageContainer";
import { NO_DEVICES, useAlertsPerDevice, useDevices } from "../../hooks/queries";
import { useDeviceScope } from "../../contexts/DeviceScopeContext";
const { Text } = Typography;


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
  const sc = useSemanticColors();
  const severity: Severity = alert.severity || "low";
  const category = ALERT_CATEGORY[alert.alert_type];
  const timeAgo = dayjs(alert.timestamp).fromNow();
  const timeFormatted = dayjs(alert.timestamp).format("YYYY-MM-DD HH:mm:ss");

  return (
    <div
      style={{
        borderLeft: `4px solid ${sc.severity(severity)}`,
        background: alert.dismissed ? sc.token.colorFillQuaternary : sc.severityBg(severity),
        borderRadius: 8,
        padding: "14px 18px",
        marginBottom: 10,
        opacity: alert.dismissed ? 0.65 : 1,
        transition: "all 0.2s",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
        <div style={{ display: "flex", gap: 12, flex: 1, minWidth: 0 }}>
          <div style={{ paddingTop: 2 }}><SeverityIcon severity={severity} size={20} /></div>
          <div style={{ flex: 1, minWidth: 0 }}>
            {/* First line: type + severity + category + status */}
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <Text strong style={{ fontSize: 14 }}>
                {ALERT_TYPE_LABEL[alert.alert_type] || alert.alert_type}
              </Text>
              <Tag color={toneTagColor(severityTone(severity))} style={{ margin: 0, borderRadius: 4, textTransform: "uppercase", fontSize: 10, lineHeight: "18px" }}>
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
  const sc = useSemanticColors();
  const { data: user } = useGetIdentity<AuthUser>();
  const navigate = useNavigate();

  // [F5] Shared device list.
  const { data: allDevices = NO_DEVICES, refetch: refetchDevices } = useDevices();

  const queryClient = useQueryClient();
  const [showAllAlerts, setShowAllAlerts] = useState(false);
  const [severityFilter, setSeverityFilter] = useState<Set<string>>(new Set());
  const [typeFilter, setTypeFilter] = useState<string | null>(null);
  const [timeRangeHours, setTimeRangeHours] = useState<number | null>(null);

  const [karmaEntries, setKarmaEntries] = useState<Record<string, string[]>>({});
  const [karmaLoading, setKarmaLoading] = useState(false);
  const [karmaThreshold, setKarmaThreshold] = useState(3);

  // Data loaders

  const loadDevices = useCallback(async () => {
    await refetchDevices();
  }, [refetchDevices]);

  // [F5] One shared query per device (same keys as useAlerts). A
  // rogue_alert_detected event from a device invalidates that device's
  // queries (WebSocketContext), so this page updates live. It used to listen
  // for a window event the WebSocket context never dispatched for alerts.
  // [U1] Follow the header's device scope: one device, or every enabled one.
  const { deviceId: scopeDeviceId } = useDeviceScope();
  const enabledDevices = useMemo(
    () => allDevices.filter(d => d.enabled && (scopeDeviceId === undefined || d.id === scopeDeviceId)),
    [allDevices, scopeDeviceId],
  );
  const enabledIds = useMemo(() => enabledDevices.map(d => d.id), [enabledDevices]);
  const alertQueries = useAlertsPerDevice(enabledIds, !showAllAlerts);
  const alertsLoading = alertQueries.some(q => q.isFetching);
  const alertsFirstLoad = alertQueries.some(q => q.isLoading);
  // Changes only when some device's data does (useQueries returns a new array per render).
  const alertsVersion = alertQueries.map(q => q.dataUpdatedAt).join(",");

  const { alerts, alertTotal, alertActive } = useMemo(() => {
    // Flatten all alerts with device info (devices that failed are skipped).
    const allRawAlerts: (RogueAlert & { _device_id: number; _device_name: string })[] = [];
    let totalSum = 0;
    let activeSum = 0;
    enabledDevices.forEach((device, i) => {
      const res = alertQueries[i]?.data;
      if (!res) return;
      totalSum += res.total ?? 0;
      activeSum += res.active ?? 0;
      for (const a of res.alerts || []) {
        allRawAlerts.push({ ...a, _device_id: device.id, _device_name: device.name });
      }
    });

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

    return { alerts: Array.from(groups.values()), alertTotal: totalSum, alertActive: activeSum };
    // alertQueries is a new array each render; alertsVersion tracks its data.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabledDevices, alertsVersion]);

  /** After a dismiss / delete / clear: refetch every alert scope. */
  const loadAlerts = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["alerts"] });
  }, [queryClient]);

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
  useEffect(() => { loadKarma(); loadConfig(); }, [loadKarma, loadConfig]);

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
    <PageContainer>
        <PageHeader
          icon={<SafetyCertificateOutlined style={{ color: sc.tone("critical") }} />}
          title="Detected Threats"
          subtitle="Real-time alerts from passive wireless threat detection"
          extra={
            <Button
              type="primary"
              icon={<ReloadOutlined />}
              onClick={() => { loadAlerts(); loadKarma(); }}
              loading={alertsLoading}
            >
              Refresh
            </Button>
          }
        />

        {/* Stats row */}
        <Row gutter={12}>
          <Col xs={12} sm={6}>
            <Card size="small" style={{ borderTop: `3px solid ${sc.tone("info")}` }}>
              <div style={{ textAlign: "center" }}>
                <Text type="secondary" style={{ fontSize: 12 }}>Total Alerts</Text>
                <div style={{ fontSize: 28, fontWeight: 700, color: sc.tone("info"), lineHeight: "36px" }}>
                  {alertTotal}
                </div>
              </div>
            </Card>
          </Col>
          <Col xs={12} sm={6}>
            <Card size="small" style={{ borderTop: `3px solid ${alertActive > 0 ? sc.tone("critical") : sc.token.colorBorder}` }}>
              <div style={{ textAlign: "center" }}>
                <Text type="secondary" style={{ fontSize: 12 }}>Active</Text>
                <div style={{ fontSize: 28, fontWeight: 700, color: sc.tone(alertActive > 0 ? "critical" : "neutral"), lineHeight: "36px" }}>
                  {alertActive}
                </div>
              </div>
            </Card>
          </Col>
          <Col xs={12} sm={6}>
            <Card size="small" style={{ borderTop: `3px solid ${highSeverityActive > 0 ? sc.tone("critical") : sc.token.colorBorder}` }}>
              <div style={{ textAlign: "center" }}>
                <Text type="secondary" style={{ fontSize: 12 }}>High Severity</Text>
                <div style={{ fontSize: 28, fontWeight: 700, color: sc.tone(highSeverityActive > 0 ? "critical" : "neutral"), lineHeight: "36px" }}>
                  {highSeverityActive}
                </div>
              </div>
            </Card>
          </Col>
          <Col xs={12} sm={6}>
            <Card size="small" style={{ borderTop: `3px solid ${sc.accent("purple")}` }}>
              <div style={{ textAlign: "center" }}>
                <Text type="secondary" style={{ fontSize: 12 }}>Attack Types</Text>
                <div style={{ fontSize: 28, fontWeight: 700, color: sc.accent("purple"), lineHeight: "36px" }}>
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
                        description={`Clears alerts on ${enabledDevices.length === 1 ? enabledDevices[0].name : `every device in scope (${enabledDevices.map(d => d.name).join(", ") || "none"})`}. This cannot be undone.`}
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
                      borderBottom: `1px solid ${sc.token.colorBorderSecondary}`,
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
                            border: `1px solid ${active ? sc.severity(sev) : sc.token.colorBorder}`,
                            background: active ? sc.severity(sev) : undefined,
                            color: active ? sc.token.colorTextLightSolid : undefined,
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

                  {alertsFirstLoad && alerts.length === 0 ? (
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
                    background: sc.token.colorPrimaryBg,
                    borderRadius: 6,
                    padding: "10px 14px",
                    marginBottom: 16,
                    fontSize: 12,
                    color: sc.token.colorTextSecondary,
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
    </PageContainer>
  );
};
