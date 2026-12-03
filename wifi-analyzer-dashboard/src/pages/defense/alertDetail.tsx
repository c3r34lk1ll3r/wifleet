import React, { useState, useEffect, useCallback } from "react";
import { Link, useParams, useNavigate, useLocation } from "react-router-dom";
import { useGetIdentity } from "@refinedev/core";
import {
  Card,
  Typography,
  Breadcrumb,
  Button,
  Space,
  Tag,
  Row,
  Col,
  Statistic,
  Descriptions,
  Table,
  Tooltip,
  Popconfirm,
  Spin,
  Empty,
  message,
  Divider,
} from "antd";
import {
  ArrowLeftOutlined,
  DeleteOutlined,
  EyeInvisibleOutlined,
  LinkOutlined,
  CheckCircleOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import relativeTime from "dayjs/plugin/relativeTime";
import { AuthUser } from "../../services/authProvider";
import {
  getAlerts,
  dismissAlert,
  deleteAlert,
  RogueAlert,
} from "../../services/rogueDetectionApi";
import { fetchAccessPointDetail } from "../../services/apiService";
import { ALERT_TYPE_INFO } from "../../data/alertTypeInfo";

dayjs.extend(relativeTime);

import { severityTone, toneTagColor, useSemanticColors, type SemanticColors, type Severity } from "../../theme/semantic";
import { SeverityIcon } from "../../components/SeverityIcon";
import { NO_DEVICES, useDevices } from "../../hooks/queries";
const { Title, Text, Paragraph } = Typography;

// [F2] Severity colours/icons come from the theme (theme/semantic.ts).
const severityTag = (s: Severity) => toneTagColor(severityTone(s));

interface ConsolidatedAlert extends RogueAlert {
  _device_names: string[];
  _device_ids: number[];
  _source_alerts: { id: string; device_id: number; device_name: string }[];
}

interface APDetail {
  ssid?: string;
  bssid?: string;
  channel?: number;
  security?: string;
  vendor?: string;
  signal_strength?: number;
}

export const AlertDetailPage: React.FC = () => {
  const sc = useSemanticColors();
  const { alertId } = useParams<{ alertId: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const { data: user } = useGetIdentity<AuthUser>();

  const [alert, setAlert] = useState<ConsolidatedAlert | null>(
    (location.state as any)?.alert ?? null
  );
  const [loading, setLoading] = useState(!alert);
  const [apDetail, setApDetail] = useState<APDetail | null>(null);
  const [relatedAlerts, setRelatedAlerts] = useState<ConsolidatedAlert[]>([]);
  // [F5] Shared device list.
  const { data: allDevices = NO_DEVICES } = useDevices();

  // Fallback: re-fetch alerts if no state was passed
  const loadAlert = useCallback(async () => {
    if (alert || !user || allDevices.length === 0 || !alertId) return;
    setLoading(true);
    try {
      const enabledDevices = allDevices.filter((d) => d.enabled);
      const results = await Promise.allSettled(
        enabledDevices.map(async (device) => {
          const res = await getAlerts(false, device.id);
          return { device, alerts: res.alerts || [] };
        })
      );

      const allRawAlerts: (RogueAlert & {
        _device_id: number;
        _device_name: string;
      })[] = [];
      for (const r of results) {
        if (r.status !== "fulfilled") continue;
        for (const a of r.value.alerts) {
          allRawAlerts.push({
            ...a,
            _device_id: r.value.device.id,
            _device_name: r.value.device.name,
          });
        }
      }

      // Consolidate
      const groups = new Map<string, ConsolidatedAlert>();
      for (const a of allRawAlerts) {
        const key = `${a.alert_type}::${a.bssid}`;
        const existing = groups.get(key);
        if (existing) {
          if (!existing._device_ids.includes(a._device_id)) {
            existing._device_ids.push(a._device_id);
            existing._device_names.push(a._device_name);
          }
          existing._source_alerts.push({
            id: a.id,
            device_id: a._device_id,
            device_name: a._device_name,
          });
          if (new Date(a.timestamp) > new Date(existing.timestamp)) {
            existing.timestamp = a.timestamp;
          }
          // Merge extra — keep whichever is non-null
          if (!existing.extra && a.extra) {
            existing.extra = a.extra;
          }
        } else {
          groups.set(key, {
            ...a,
            _device_names: [a._device_name],
            _device_ids: [a._device_id],
            _source_alerts: [
              {
                id: a.id,
                device_id: a._device_id,
                device_name: a._device_name,
              },
            ],
          });
        }
      }

      // Find by ID
      const found = Array.from(groups.values()).find(
        (a) =>
          a.id === alertId ||
          a._source_alerts.some((s) => s.id === alertId)
      );
      if (found) {
        setAlert(found);
      }
    } catch {
      message.error("Failed to load alert");
    } finally {
      setLoading(false);
    }
  }, [alert, user, allDevices, alertId]);

  useEffect(() => {
    loadAlert();
  }, [loadAlert]);

  // Load AP detail
  useEffect(() => {
    if (!alert?.bssid || !alert.bssid.includes(":")) return;
    fetchAccessPointDetail(alert.bssid)
      .then((data: any) => {
        if (data) setApDetail(data);
      })
      .catch(() => {});
  }, [alert?.bssid]);

  // Load related alerts (same BSSID, different alert)
  useEffect(() => {
    if (!alert || !user || allDevices.length === 0) return;
    const loadRelated = async () => {
      try {
        const enabledDevices = allDevices.filter((d) => d.enabled);
        const results = await Promise.allSettled(
          enabledDevices.map(async (device) => {
            const res = await getAlerts(false, device.id);
            return { device, alerts: res.alerts || [] };
          })
        );

        const related: ConsolidatedAlert[] = [];
        for (const r of results) {
          if (r.status !== "fulfilled") continue;
          for (const a of r.value.alerts) {
            if (
              a.bssid === alert.bssid &&
              a.id !== alert.id &&
              !alert._source_alerts.some((s) => s.id === a.id)
            ) {
              related.push({
                ...a,
                _device_names: [r.value.device.name],
                _device_ids: [r.value.device.id],
                _source_alerts: [
                  {
                    id: a.id,
                    device_id: r.value.device.id,
                    device_name: r.value.device.name,
                  },
                ],
              });
            }
          }
        }
        setRelatedAlerts(related);
      } catch {
        // non-critical
      }
    };
    loadRelated();
  }, [alert, user, allDevices]);

  const handleDismiss = async () => {
    if (!alert) return;
    try {
      for (const s of alert._source_alerts) {
        await dismissAlert(s.id, s.device_id);
      }
      setAlert({ ...alert, dismissed: true });
      message.success("Alert dismissed");
    } catch {
      message.error("Failed to dismiss alert");
    }
  };

  const handleDelete = async () => {
    if (!alert) return;
    try {
      for (const s of alert._source_alerts) {
        await deleteAlert(s.id, s.device_id);
      }
      message.success("Alert deleted");
      navigate("/defense/threats");
    } catch {
      message.error("Failed to delete alert");
    }
  };

  if (loading) {
    return (
      <div style={{ padding: 24, textAlign: "center", paddingTop: 100 }}>
        <Spin size="large" />
      </div>
    );
  }

  if (!alert) {
    return (
      <div style={{ padding: 24 }}>
        <Button
          icon={<ArrowLeftOutlined />}
          onClick={() => navigate("/defense/threats")}
          style={{ marginBottom: 16 }}
        >
          Back to Threats
        </Button>
        <Empty description="Alert not found" />
      </div>
    );
  }

  const typeInfo = ALERT_TYPE_INFO[alert.alert_type];
  const severity: Severity = alert.severity || "low";
  const extra = alert.extra || {};

  return (
    // [F6] Keeps its own severity-accent header (no card) by design; the
    // shell already pads the page, so no extra root padding.
    <div style={{ maxWidth: 1000 }}>
      {/* Header with severity accent */}
      <div
        style={{
          borderLeft: `4px solid ${sc.severity(severity)}`,
          paddingLeft: 16,
          marginBottom: 24,
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            flexWrap: "wrap",
            gap: 12,
          }}
        >
          <div style={{ minWidth: 0 }}>
            {/* [W5] Threats › AP › this alert (the AP links to its page). */}
            <Breadcrumb
              style={{ marginBottom: 8 }}
              items={[
                { title: <Link to="/defense/threats">Threats</Link> },
                ...(alert.bssid && alert.bssid.includes(":")
                  ? [{ title: <Link to={`/access-points/${encodeURIComponent(alert.bssid)}`}>{alert.ssid || alert.bssid}</Link> }]
                  : []),
                { title: typeInfo?.label ?? alert.alert_type },
              ]}
            />
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                flexWrap: "wrap",
              }}
            >
              <SeverityIcon severity={severity} />
              <Title level={3} style={{ margin: 0 }}>
                {typeInfo?.label || alert.alert_type}
              </Title>
              <Tag
                color={severityTag(severity)}
                style={{
                  textTransform: "uppercase",
                  fontSize: 11,
                  borderRadius: 4,
                }}
              >
                {severity}
              </Tag>
              {typeInfo && (
                <Tag
                  color={typeInfo.categoryColor}
                  style={{ fontSize: 11, borderRadius: 4 }}
                >
                  {typeInfo.category}
                </Tag>
              )}
              {alert.dismissed ? (
                <Tag
                  icon={<CheckCircleOutlined />}
                  color="default"
                  style={{ fontSize: 11, borderRadius: 4 }}
                >
                  Dismissed
                </Tag>
              ) : (
                <Tag color="error" style={{ fontSize: 11, borderRadius: 4 }}>
                  Active
                </Tag>
              )}
            </div>
            <div style={{ marginTop: 8 }}>
              {alert._device_names.map((name) => (
                <Tag key={name} style={{ fontSize: 10 }}>
                  {name}
                </Tag>
              ))}
            </div>
          </div>

          <Space>
            {alert.bssid && alert.bssid.includes(":") && (
              <Tooltip title="View AP details">
                <Button
                  icon={<LinkOutlined />}
                  onClick={() =>
                    navigate(
                      `/access-points/${encodeURIComponent(alert.bssid)}`
                    )
                  }
                >
                  View AP
                </Button>
              </Tooltip>
            )}
            {!alert.dismissed && (
              <Button
                icon={<EyeInvisibleOutlined />}
                onClick={handleDismiss}
              >
                Dismiss
              </Button>
            )}
            <Popconfirm
              title="Delete this alert?"
              onConfirm={handleDelete}
              okButtonProps={{ danger: true }}
            >
              <Button danger icon={<DeleteOutlined />}>
                Delete
              </Button>
            </Popconfirm>
          </Space>
        </div>
      </div>

      <Space orientation="vertical" size="large" style={{ width: "100%" }}>
        {/* Section 1: Attack Overview */}
        <Card title="Attack Overview" size="small">
          {typeInfo && (
            <Paragraph type="secondary" style={{ marginBottom: 16 }}>
              {typeInfo.description}
            </Paragraph>
          )}
          <Descriptions column={{ xs: 1, sm: 2 }} size="small" bordered>
            <Descriptions.Item label="Alert Type">
              {typeInfo?.label || alert.alert_type}
            </Descriptions.Item>
            <Descriptions.Item label="Severity">
              <Tag color={severityTag(severity)}>{severity.toUpperCase()}</Tag>
            </Descriptions.Item>
            <Descriptions.Item label="BSSID">
              <Text code>{alert.bssid}</Text>
            </Descriptions.Item>
            {(alert.ssid || apDetail?.ssid) && (
              <Descriptions.Item label="SSID">
                <Text strong>{alert.ssid || apDetail?.ssid}</Text>
              </Descriptions.Item>
            )}
            {(apDetail?.channel || extra.channel) && (
              <Descriptions.Item label="Channel">
                {apDetail?.channel || extra.channel}
              </Descriptions.Item>
            )}
            {(apDetail?.security || extra.security) && (
              <Descriptions.Item label="Security">
                {apDetail?.security || extra.security}
              </Descriptions.Item>
            )}
            {(apDetail?.vendor || extra.vendor) && (
              <Descriptions.Item label="Vendor">
                {apDetail?.vendor || extra.vendor}
              </Descriptions.Item>
            )}
            {extra.source_mac && (
              <Descriptions.Item label="Attacker MAC">
                <Text code>{extra.source_mac}</Text>
              </Descriptions.Item>
            )}
            {extra.target_client_mac && (
              <Descriptions.Item label="Target Client">
                <Text code>{extra.target_client_mac}</Text>
              </Descriptions.Item>
            )}
            {extra.client_mac && (
              <Descriptions.Item label="Client MAC">
                <Text code>{extra.client_mac}</Text>
              </Descriptions.Item>
            )}
            <Descriptions.Item label="Timestamp">
              <Tooltip
                title={dayjs(alert.timestamp).format("YYYY-MM-DD HH:mm:ss")}
              >
                {dayjs(alert.timestamp).format("YYYY-MM-DD HH:mm:ss")}{" "}
                <Text type="secondary">({dayjs(alert.timestamp).fromNow()})</Text>
              </Tooltip>
            </Descriptions.Item>
          </Descriptions>
          {alert.details && (
            <div
              style={{
                marginTop: 16,
                padding: "10px 14px",
                background: sc.token.colorFillTertiary,
                borderRadius: 6,
                fontSize: 13,
              }}
            >
              <Text type="secondary" style={{ fontSize: 11 }}>
                Raw Details
              </Text>
              <br />
              <Text>{alert.details}</Text>
            </div>
          )}
        </Card>

        {/* Section 2: Attack Metrics */}
        {Object.keys(extra).length > 0 && (
          <Card title="Attack Metrics" size="small">
            {renderMetrics(alert.alert_type, extra, sc, typeInfo)}
          </Card>
        )}

        {/* Section 3: Recommended Mitigations */}
        {typeInfo && typeInfo.mitigations.length > 0 && (
          <Card
            title="Recommended Mitigations"
            size="small"
            style={{ borderLeft: `3px solid ${sc.tone("good")}` }}
          >
            <ul style={{ margin: 0, paddingLeft: 20 }}>
              {typeInfo.mitigations.map((m, i) => (
                <li key={i} style={{ marginBottom: 6, fontSize: 13 }}>
                  {m}
                </li>
              ))}
            </ul>
          </Card>
        )}

        {/* Section 4: Related Alerts */}
        {relatedAlerts.length > 0 && (
          <Card title="Related Alerts" size="small">
            <Text type="secondary" style={{ fontSize: 12, display: "block", marginBottom: 12 }}>
              Other alerts involving the same BSSID
            </Text>
            <Table
              dataSource={relatedAlerts}
              rowKey="id"
              size="small"
              pagination={false}
              onRow={(record) => ({
                style: { cursor: "pointer" },
                onClick: () =>
                  navigate(`/defense/alerts/${record.id}`, {
                    state: { alert: record },
                  }),
              })}
              columns={[
                {
                  title: "Type",
                  dataIndex: "alert_type",
                  render: (t: string) =>
                    ALERT_TYPE_INFO[t]?.label || t,
                  width: 160,
                },
                {
                  title: "Severity",
                  dataIndex: "severity",
                  width: 90,
                  render: (s: Severity) => (
                    <Tag
                      color={severityTag(s)}
                      style={{ textTransform: "uppercase", fontSize: 10 }}
                    >
                      {s}
                    </Tag>
                  ),
                },
                {
                  title: "Time",
                  dataIndex: "timestamp",
                  width: 120,
                  render: (t: string) => (
                    <Tooltip title={dayjs(t).format("YYYY-MM-DD HH:mm:ss")}>
                      {dayjs(t).fromNow()}
                    </Tooltip>
                  ),
                },
                {
                  title: "Details",
                  dataIndex: "details",
                  render: (d: string) => (
                    <Tooltip title={d} placement="topLeft">
                      <Text
                        type="secondary"
                        style={{ fontSize: 12, display: "block", maxHeight: 40, overflow: "hidden" }}
                      >
                        {d}
                      </Text>
                    </Tooltip>
                  ),
                },
              ]}
            />
          </Card>
        )}
      </Space>
    </div>
  );
};

// --- Helper: check if a value looks like a MAC address ---
function isMacAddress(value: any): boolean {
  return typeof value === "string" && /^([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$/.test(value);
}

// --- Helper: check if a value is numeric (for Statistic) ---
function isNumericValue(value: any): boolean {
  return typeof value === "number" || (typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value));
}

// --- Helper: format a non-numeric metric value ---
function formatMetricValue(_key: string, value: any): React.ReactNode {
  if (value === null || value === undefined || value === "null") {
    return <Text type="secondary">Unknown</Text>;
  }
  if (isMacAddress(value)) {
    return <Text code style={{ fontSize: 14 }}>{value}</Text>;
  }
  if (typeof value === "string" && value.length > 30) {
    return (
      <Tooltip title={value}>
        <Text style={{ fontSize: 13, wordBreak: "break-word" }}>{value}</Text>
      </Tooltip>
    );
  }
  return <Text style={{ fontSize: 14 }}>{String(value)}</Text>;
}

// --- Metric rendering helper ---
function renderMetrics(
  alertType: string,
  extra: Record<string, any>,
  sc: SemanticColors,
  typeInfo?: { extraFieldLabels: Record<string, string> }
) {
  const labels = typeInfo?.extraFieldLabels || {};

  // Flood attacks: show stats in a grid
  const isFlood = [
    "deauth_flood",
    "auth_flood",
    "beacon_flood",
    "probe_flood",
    "assoc_flood",
    "disassoc_flood",
    "rts_cts_abuse",
    "probe_resp_flood",
    "wps_bruteforce",
    "pmkid_attack",
    "client_targeted_deauth",
    "null_probe_resp",
    "hidden_ssid_enum",
  ].includes(alertType);

  // Impersonation: show comparison
  const isComparison = [
    "downgrade_attack",
    "suspicious_channel",
    "signal_anomaly",
  ].includes(alertType);

  if (isComparison && alertType === "signal_anomaly") {
    return (
      <Row gutter={16}>
        <Col span={6}>
          <Statistic
            title="Current RSSI"
            value={extra.current_rssi}
            suffix="dBm"
            styles={{
              content: {
                color:
                  Math.abs(extra.deviation_dbm) >= 15 ? sc.tone("critical") : undefined,
              },
            }}
          />
        </Col>
        <Col span={6}>
          <Statistic
            title="Baseline (Median)"
            value={extra.median_rssi}
            suffix="dBm"
          />
        </Col>
        <Col span={6}>
          <Statistic
            title="Deviation"
            value={extra.deviation_dbm}
            suffix="dBm"
            styles={{ content: { color: sc.tone("critical") } }}
          />
        </Col>
        <Col span={6}>
          <Statistic
            title="Consecutive Anomalies"
            value={extra.consecutive_count}
          />
        </Col>
      </Row>
    );
  }

  if (isComparison && alertType === "downgrade_attack") {
    return (
      <Row gutter={16}>
        <Col span={12}>
          <Card
            size="small"
            style={{
              background: sc.toneBg("good"),
              borderColor: sc.toneBorder("good"),
              textAlign: "center",
            }}
          >
            <Text type="secondary" style={{ fontSize: 11 }}>
              Expected
            </Text>
            <div style={{ fontSize: 18, fontWeight: 600, color: sc.token.colorSuccessText }}>
              {extra.expected_security}
            </div>
          </Card>
        </Col>
        <Col span={12}>
          <Card
            size="small"
            style={{
              background: sc.toneBg("critical"),
              borderColor: sc.toneBorder("critical"),
              textAlign: "center",
            }}
          >
            <Text type="secondary" style={{ fontSize: 11 }}>
              Observed
            </Text>
            <div style={{ fontSize: 18, fontWeight: 600, color: sc.token.colorErrorText }}>
              {extra.observed_security}
            </div>
          </Card>
        </Col>
      </Row>
    );
  }

  if (isComparison && alertType === "suspicious_channel") {
    return (
      <Row gutter={16}>
        <Col span={8}>
          <Card
            size="small"
            style={{
              background: sc.toneBg("good"),
              borderColor: sc.toneBorder("good"),
              textAlign: "center",
            }}
          >
            <Text type="secondary" style={{ fontSize: 11 }}>
              Expected Channel
            </Text>
            <div style={{ fontSize: 24, fontWeight: 600, color: sc.token.colorSuccessText }}>
              {extra.expected_channel}
            </div>
          </Card>
        </Col>
        <Col span={8}>
          <Card
            size="small"
            style={{
              background: sc.toneBg("critical"),
              borderColor: sc.toneBorder("critical"),
              textAlign: "center",
            }}
          >
            <Text type="secondary" style={{ fontSize: 11 }}>
              Observed Channel
            </Text>
            <div style={{ fontSize: 24, fontWeight: 600, color: sc.token.colorErrorText }}>
              {extra.observed_channel}
            </div>
          </Card>
        </Col>
        <Col span={8}>
          <div>
            <Text type="secondary" style={{ fontSize: 12 }}>Vendor</Text>
            <div style={{ fontSize: 14, fontWeight: 500, marginTop: 4 }}>
              {extra.vendor || "Unknown"}
            </div>
          </div>
        </Col>
      </Row>
    );
  }

  if (isFlood) {
    // Separate numeric fields (use Statistic) from non-numeric (use styled text)
    const scalarFields = Object.entries(extra).filter(
      ([k]) => !Array.isArray(extra[k]) && typeof extra[k] !== "object"
    );
    const numericFields = scalarFields.filter(([, v]) => isNumericValue(v));
    const textFields = scalarFields.filter(([, v]) => !isNumericValue(v));

    return (
      <>
        {/* Numeric metrics as Statistic cards */}
        {numericFields.length > 0 && (
          <Row gutter={[16, 16]}>
            {numericFields.map(([key, value]) => (
              <Col xs={12} sm={8} md={6} key={key}>
                <Statistic
                  title={labels[key] || key.replace(/_/g, " ")}
                  value={value}
                  styles={{
                    content:
                      key.includes("count") || key.includes("attempt")
                        ? { color: sc.tone("critical") }
                        : undefined,
                  }}
                  suffix={key === "window_secs" ? "s" : undefined}
                />
              </Col>
            ))}
          </Row>
        )}
        {/* Text fields (MACs, reason codes, etc.) as labeled values */}
        {textFields.length > 0 && (
          <>
            {numericFields.length > 0 && <Divider style={{ margin: "12px 0" }} />}
            <Descriptions column={{ xs: 1, sm: 2 }} size="small" bordered>
              {textFields.map(([key, value]) => (
                <Descriptions.Item
                  key={key}
                  label={labels[key] || key.replace(/_/g, " ")}
                >
                  {formatMetricValue(key, value)}
                </Descriptions.Item>
              ))}
            </Descriptions>
          </>
        )}
        {/* Show arrays below */}
        {Object.entries(extra)
          .filter(([, v]) => Array.isArray(v))
          .map(([key, value]) => (
            <div key={key} style={{ marginTop: 12 }}>
              <Text type="secondary" style={{ fontSize: 12 }}>
                {labels[key] || key.replace(/_/g, " ")}
              </Text>
              <div style={{ marginTop: 4 }}>
                {(value as string[]).map((item: string, i: number) => (
                  <Tag key={i} style={{ marginBottom: 4 }}>
                    {item}
                  </Tag>
                ))}
              </div>
            </div>
          ))}
      </>
    );
  }

  // Evil twin / karma / ssid_spoofing / generic: show key-value pairs
  return (
    <Descriptions column={{ xs: 1, sm: 2 }} size="small" bordered>
      {Object.entries(extra)
        .filter(([, value]) => value !== null && value !== undefined && value !== "null")
        .map(([key, value]) => (
        <Descriptions.Item
          key={key}
          label={labels[key] || key.replace(/_/g, " ")}
          span={Array.isArray(value) ? 2 : 1}
        >
          {Array.isArray(value) ? (
            <Space wrap size={4}>
              {(value as string[]).map((item: string, i: number) => (
                <Tag key={i}>{item}</Tag>
              ))}
            </Space>
          ) : isMacAddress(value) ? (
            <Text code>{value}</Text>
          ) : typeof value === "string" && value.includes(":") ? (
            <Text code>{value}</Text>
          ) : (
            String(value)
          )}
        </Descriptions.Item>
      ))}
    </Descriptions>
  );
}
