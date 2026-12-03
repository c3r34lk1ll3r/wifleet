import React from "react";
import {
  Typography,
  Card,
  Space,
  Button,
  Row,
  Col,
  Statistic,
  Spin,
  Badge,
  Tag,
  Descriptions,
  Table,
  Divider,
  Tooltip,
} from "antd";
import {
  WifiOutlined,
  SettingOutlined,
  RadarChartOutlined,
  SafetyOutlined,
  SecurityScanOutlined,
  WarningOutlined,
  UserOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  ExclamationCircleOutlined,
  ApiOutlined,
  GlobalOutlined,
  ClockCircleOutlined,
  SyncOutlined,
} from "@ant-design/icons";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as ChartTooltip,
  ResponsiveContainer,
  Cell,
  LabelList,
} from "recharts";
import { useNavigate } from "react-router-dom";
import { RogueAlert } from "../../services/rogueDetectionApi";
import { WifiInterface } from "../../types/device";
import { AccessPoint } from "../../types/accessPoint";
import { getSignalColor, formatDuration } from "../../utils/formatters";
import { RelativeTime } from "../../components/RelativeTime";
import {
  securityTone,
  useSemanticColors,
  type SecurityLevel,
} from "../../theme/semantic";
import { ChooseDevice } from "../../components/DeviceScope";
import {
  useHoppingStatus,
} from "../../hooks/queries";

import type { DevicePublic } from "../../services/deviceApi";
import type { DeviceInfo } from "../../types/device";
import type { Band } from "../../utils/formatters";
import { ALERT_TYPE_LABEL, type ActivityItem } from "./dashboardData";

// [M1] The dashboard's sections (split out of index.tsx). Each takes the data
// the page already loaded; the page decides which ones to show.

const { Title, Text } = Typography;

const MODE_COLOR: Record<string, string> = {
  monitor: "volcano",
  managed: "blue",
  master: "green",
  "ad-hoc": "orange",
  mesh: "purple",
  unknown: "default",
};

const SEVERITY_COLOR: Record<string, string> = {
  high: "red",
  medium: "orange",
  low: "gold",
};

export interface DashboardStats {
  apCount: number;
  clientCount: number;
  handshakeCount: number;
  probeCount: number;
  rogueAlertActive: number;
}

/** Headline counts. [U2] Offline is not zero: "—" when no device answered, a warning when partial. */
export const StatTiles: React.FC<{
  scopeName?: string;
  statsLoading: boolean;
  stats: DashboardStats;
  bands: Record<Band, number>;
  countsUnavailable: boolean;
  countNote?: string;
}> = ({ scopeName, statsLoading, stats, bands, countsUnavailable, countNote }) => {
  const navigate = useNavigate();
  const sc = useSemanticColors();
  const countValue = (n: number | string) => (countsUnavailable ? "—" : n);
  const countSuffix = countNote ? (
    <Tooltip title={countNote}>
      <ExclamationCircleOutlined
        aria-label={countNote}
        style={{ fontSize: 14, marginLeft: 4, color: sc.tone("warning") }}
      />
    </Tooltip>
  ) : undefined;
  return (
    <div>
      <Title level={4} style={{ marginBottom: 12 }}>
        Network Statistics{" "}
        <Text type="secondary" style={{ fontSize: 14, fontWeight: 400 }}>
          · {scopeName ?? "all devices"}
        </Text>
      </Title>
      {statsLoading && !stats.apCount ? (
        <Card><Spin /></Card>
      ) : (
        <Row gutter={[16, 16]}>
          <Col xs={12} sm={8} lg={4}>
            <Card hoverable onClick={() => navigate("/access-points")}>
              <Statistic
                title="Access Points"
                value={countValue(stats.apCount)}
                suffix={countSuffix}
                prefix={<WifiOutlined style={{ color: sc.accent("blue") }} />}
              />
            </Card>
          </Col>
          <Col xs={12} sm={8} lg={4}>
            <Card hoverable onClick={() => navigate("/clients")}>
              <Statistic
                title="Clients"
                value={countValue(stats.clientCount)}
                suffix={countSuffix}
                prefix={<UserOutlined style={{ color: sc.accent("magenta") }} />}
              />
            </Card>
          </Col>
          <Col xs={12} sm={8} lg={4}>
            <Card hoverable onClick={() => navigate("/probes")}>
              <Statistic
                title="Probe Requests"
                value={countValue(stats.probeCount)}
                suffix={countSuffix}
                prefix={<RadarChartOutlined style={{ color: sc.accent("cyan") }} />}
              />
            </Card>
          </Col>
          <Col xs={12} sm={8} lg={4}>
            <Card hoverable onClick={() => navigate("/handshakes")}>
              <Statistic
                title="Handshakes"
                value={countValue(stats.handshakeCount)}
                suffix={countSuffix}
                prefix={<SafetyOutlined style={{ color: sc.accent("purple") }} />}
              />
            </Card>
          </Col>
          <Col xs={12} sm={8} lg={4}>
            <Card
              hoverable
              onClick={() => navigate("/defense/threats")}
              style={stats.rogueAlertActive > 0 ? { borderColor: sc.tone("critical") } : {}}
            >
              <Statistic
                title="Detected Attacks"
                value={countValue(stats.rogueAlertActive)}
                suffix={countSuffix}
                prefix={countsUnavailable ? <SafetyOutlined /> : stats.rogueAlertActive > 0 ? <WarningOutlined /> : <CheckCircleOutlined />}
                styles={{ content: { color: sc.tone(countsUnavailable ? "neutral" : stats.rogueAlertActive > 0 ? "critical" : "good") } }}
              />
            </Card>
          </Col>
          <Col xs={12} sm={8} lg={4}>
            <Card>
              <Statistic
                title={bands["6"] > 0 ? "2.4 / 5 / 6 GHz" : "2.4 GHz / 5 GHz"}
                value={countValue(bands["6"] > 0 ? `${bands["2.4"]} / ${bands["5"]} / ${bands["6"]}` : `${bands["2.4"]} / ${bands["5"]}`)}
                suffix={countSuffix}
                prefix={<WifiOutlined />}
                styles={{ content: { fontSize: 20 } }}
              />
            </Card>
          </Col>
        </Row>
      )}
    </div>
  );
};

export const DashboardCharts: React.FC<{
  channelData: { channel: number; count: number }[];
  securityData: { type: SecurityLevel; count: number; label: string }[];
  /** Channel the scoped device is on (its bar is marked "current"). */
  currentChannel?: number;
}> = ({ channelData, securityData, currentChannel }) => {
  const sc = useSemanticColors();
  return (
    <Row gutter={[16, 16]}>
      <Col xs={24} lg={14}>
        <Card title={<Space><RadarChartOutlined /><span>Channel Distribution</span></Space>}>
          <ResponsiveContainer width="100%" height={230}>
            <BarChart
              data={channelData}
              margin={{ top: 4, right: 8, left: -16, bottom: 16 }}
            >
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis
                dataKey="channel"
                label={{ value: "Channel", position: "insideBottom", offset: -8, fontSize: 12 }}
              />
              <YAxis allowDecimals={false} />
              <ChartTooltip
                formatter={(v) => [v, "APs"]}
                labelFormatter={(ch: number) => `Channel ${ch}`}
              />
              <Bar dataKey="count" name="Access Points" radius={[4, 4, 0, 0]}>
                {/* [F2] One series in the primary hue; the control device's
                    current channel is a darker step of the same hue plus a
                    text label — not red, which reads as an error. */}
                {channelData.map(entry => (
                  <Cell
                    key={entry.channel}
                    fill={entry.channel === currentChannel ? sc.token.colorPrimaryActive : sc.token.colorPrimary}
                  />
                ))}
                <LabelList
                  dataKey="channel"
                  position="top"
                  content={(props: any) => {
                    const { x, y, width, value } = props;
                    if (value !== currentChannel) return null;
                    return (
                      <text x={x + width / 2} y={y - 4} textAnchor="middle" fontSize={10} fill={sc.token.colorText}>
                        current
                      </text>
                    );
                  }}
                />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
          <Text type="secondary" style={{ fontSize: 11 }}>
            Darker bar marked "current" = channel the selected control device is on
          </Text>
        </Card>
      </Col>

      <Col xs={24} lg={10}>
        <Card
          title={<Space><SecurityScanOutlined /><span>Security Posture</span></Space>}
          style={{ height: "100%" }}
        >
          {/* [F2] Was a pie: five touching green→red slices can't be told
              apart under colour-blindness. Labelled bars keep the level name
              and count as text; the status colour is reinforcement only. */}
          <ResponsiveContainer width="100%" height={230}>
            <BarChart
              data={securityData}
              layout="vertical"
              margin={{ top: 4, right: 56, left: 8, bottom: 4 }}
            >
              <XAxis type="number" hide allowDecimals={false} />
              <YAxis type="category" dataKey="type" width={48} tickLine={false} axisLine={false} />
              <ChartTooltip
                formatter={(v) => [v, "APs"]}
                cursor={{ fill: sc.token.colorFillTertiary }}
              />
              <Bar dataKey="count" name="Access Points" radius={[0, 4, 4, 0]} barSize={18}>
                {securityData.map(entry => (
                  <Cell key={entry.type} fill={sc.tone(securityTone(entry.type))} />
                ))}
                <LabelList dataKey="label" position="right" fontSize={11} fill={sc.token.colorTextSecondary} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </Card>
      </Col>
    </Row>
  );
};

export const TopApsAndActivity: React.FC<{ topAPs: AccessPoint[]; activityFeed: ActivityItem[] }> = ({ topAPs, activityFeed }) => {
  const navigate = useNavigate();
  const sc = useSemanticColors();
  const topAPColumns = [
    {
      title: "SSID", dataIndex: "ssid", key: "ssid",
      render: (ssid: string, rec: AccessPoint) => (
        <Button type="link" style={{ padding: 0 }}
          onClick={() => navigate(`/access-points/${encodeURIComponent(rec.bssid)}`)}>
          {ssid || "Hidden Network"}
        </Button>
      ),
    },
    {
      title: "BSSID", dataIndex: "bssid", key: "bssid",
      render: (v: string) => (
        <Button type="link" style={{ padding: 0, fontSize: 11, fontFamily: "monospace" }}
          onClick={() => navigate(`/access-points/${encodeURIComponent(v)}`)}>
          {v}
        </Button>
      ),
    },
    {
      title: "Ch", dataIndex: "channel", key: "channel", width: 50,
      render: (v: number) => <Tag color="blue">{v}</Tag>,
    },
    {
      title: "Signal", dataIndex: "signal_strength", key: "signal_strength", width: 95,
      render: (v: number) => <Tag color={getSignalColor(v)}>{v} dBm</Tag>,
    },
  ];

  return (
    <Row gutter={[16, 16]}>
      {topAPs.length > 0 && (
        <Col xs={24} lg={12}>
          <Card
            title={<Space><WifiOutlined /><span>Strongest Access Points</span></Space>}
            extra={
              <Button size="small" type="link" onClick={() => navigate("/access-points")}>
                View all
              </Button>
            }
          >
            <Table<AccessPoint>
              dataSource={topAPs}
              columns={topAPColumns}
              rowKey="bssid"
              size="small"
              pagination={false}
            />
          </Card>
        </Col>
      )}

      {activityFeed.length > 0 && (
        <Col xs={24} lg={12}>
          <Card title={<Space><ClockCircleOutlined /><span>Recent Activity</span></Space>}>
            <Space orientation="vertical" style={{ width: "100%" }} size={0}>
              {activityFeed.map((item, idx) => (
                <div
                  key={item.key}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    padding: "7px 0",
                    borderBottom: idx < activityFeed.length - 1 ? `1px solid ${sc.token.colorBorderSecondary}` : "none",
                  }}
                >
                  <Space size={8}>
                    {item.type === "ap" && <WifiOutlined style={{ color: sc.accent("blue") }} />}
                    {item.type === "handshake" && <SafetyOutlined style={{ color: sc.accent("purple") }} />}
                    {item.type === "alert" && <WarningOutlined style={{ color: sc.tone("critical") }} />}
                    <Text style={{ fontSize: 13 }}>{item.text}</Text>
                  </Space>
                  <span style={{ fontSize: 11, whiteSpace: "nowrap", marginLeft: 8 }}>
                    <RelativeTime value={item.timestamp} muted />
                  </span>
                </div>
              ))}
            </Space>
          </Card>
        </Col>
      )}
    </Row>
  );
};

export const RogueAlertsCard: React.FC<{ rogueAlerts: RogueAlert[] }> = ({ rogueAlerts }) => {
  const navigate = useNavigate();
  const sc = useSemanticColors();
  const rogueAlertColumns = [
    {
      title: "Sev", dataIndex: "severity", key: "severity", width: 80,
      render: (v: string) => <Tag color={SEVERITY_COLOR[v]}>{v?.toUpperCase()}</Tag>,
    },
    {
      title: "Type", dataIndex: "alert_type", key: "alert_type",
      render: (v: string) => <Tag color="volcano">{ALERT_TYPE_LABEL[v] || v}</Tag>,
    },
    {
      title: "SSID", dataIndex: "ssid", key: "ssid",
      render: (v: string) => v ? <Text strong>{v}</Text> : <Text type="secondary">—</Text>,
    },
    {
      title: "BSSID", dataIndex: "bssid", key: "bssid",
      render: (v: string) => <Text code style={{ fontSize: 11 }}>{v}</Text>,
    },
    {
      title: "Time", dataIndex: "timestamp", key: "timestamp", width: 110,
      render: (v: string) => <RelativeTime value={v} muted />,
    },
    {
      title: "", key: "action", width: 80,
      render: (_: unknown, rec: RogueAlert) => (
        <Button size="small" type="link"
          onClick={() => navigate(`/access-points/${encodeURIComponent(rec.bssid)}`)}>
          View AP
        </Button>
      ),
    },
  ];

  return (
    <Card
      title={
        <Space>
          <WarningOutlined style={{ color: sc.tone("critical") }} />
          <Text strong type="danger">
            Active Rogue Alerts ({rogueAlerts.length})
          </Text>
        </Space>
      }
      extra={
        <Button size="small" onClick={() => navigate("/defense/threats")}>
          Manage
        </Button>
      }
    >
      <Table<RogueAlert>
        dataSource={rogueAlerts}
        columns={rogueAlertColumns}
        rowKey="id"
        size="small"
        pagination={false}
      />
    </Card>
  );
};

/** One card per configured device: reachability, host, channel, interfaces. */
export const CaptureDevices: React.FC<{
  allDevices: DevicePublic[];
  devicesLoading: boolean;
  deviceInfos: Record<number, DeviceInfo | null>;
  deviceInfoLoading: Record<number, boolean>;
}> = ({ allDevices, devicesLoading, deviceInfos, deviceInfoLoading }) => {
  const navigate = useNavigate();
  const sc = useSemanticColors();
  const interfaceColumns = [
    {
      title: "Interface", dataIndex: "name", key: "name",
      render: (v: string) => <Text code>{v}</Text>,
    },
    {
      title: "MAC", dataIndex: "mac_address", key: "mac_address",
      render: (v: string) => <Text type="secondary" style={{ fontSize: 12 }}>{v}</Text>,
    },
    {
      title: "Mode", dataIndex: "mode", key: "mode",
      render: (v: string) => <Tag color={MODE_COLOR[v] ?? "default"}>{v}</Tag>,
    },
    {
      title: "Driver", dataIndex: "driver", key: "driver",
      render: (v: string) => <Text type="secondary">{v}</Text>,
    },
    {
      title: "Chipset", dataIndex: "chipset", key: "chipset",
      render: (v: string) => <Text type="secondary" style={{ fontSize: 12 }}>{v || "—"}</Text>,
    },
    {
      title: "TX", dataIndex: "tx_power", key: "tx_power", width: 75,
      render: (v?: number) => v != null ? `${v} dBm` : "—",
    },
    {
      title: "Mon", dataIndex: "supports_monitor", key: "supports_monitor", width: 60,
      render: (v?: boolean) => v ? <Tag color="green">Yes</Tag> : <Tag color="red">No</Tag>,
    },
  ];

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
        <Title level={4} style={{ margin: 0 }}>
          <ApiOutlined style={{ marginRight: 8 }} />
          Capture Devices
        </Title>
        <Button size="small" icon={<SettingOutlined />} onClick={() => navigate("/devices")}>
          Manage Devices
        </Button>
      </div>

      {devicesLoading && allDevices.length === 0 ? (
        <Card><div style={{ textAlign: "center", padding: 24 }}><Spin /></div></Card>
      ) : allDevices.length === 0 ? (
        <Card>
          <Space>
            <CloseCircleOutlined style={{ color: sc.token.colorTextTertiary }} />
            <Text type="secondary">
              No devices configured.{" "}
              <Button type="link" style={{ padding: 0 }} onClick={() => navigate("/devices")}>
                Add one on the Devices page.
              </Button>
            </Text>
          </Space>
        </Card>
      ) : (
        <Row gutter={[16, 16]}>
          {allDevices.map(device => {
            const info = deviceInfos[device.id];
            const loading = deviceInfoLoading[device.id] ?? false;
            const connected = !loading && info != null;

            return (
              <Col xs={24} xl={12} key={device.id}>
                <Card
                  style={{ height: "100%" }}
                  title={
                    <Space>
                      <ApiOutlined />
                      <Text strong>{device.name}</Text>
                      {!device.enabled ? (
                        <Badge status="default" text={<Text type="secondary">Disabled</Text>} />
                      ) : loading ? (
                        <Spin size="small" />
                      ) : connected ? (
                        <Badge status="success" text={<Text type="success">Connected</Text>} />
                      ) : (
                        <Badge status="error" text={<Text type="danger">Unreachable</Text>} />
                      )}
                    </Space>
                  }
                >
                  {!device.enabled ? (
                    <Text type="secondary">
                      This device is disabled. Enable it on the Devices page to use it.
                    </Text>
                  ) : loading ? (
                    <div style={{ textAlign: "center", padding: 24 }}><Spin /></div>
                  ) : !connected ? (
                    <Space>
                      <CloseCircleOutlined style={{ color: sc.tone("critical") }} />
                      <Text type="secondary">Device unreachable. Check its API URL on the Devices page.</Text>
                    </Space>
                  ) : (
                    <>
                      <Row gutter={[16, 4]}>
                        <Col xs={24} sm={12} md={8}>
                          <Descriptions column={1} size="small"
                            items={[
                              { key: "item", label: <Space size={4}><GlobalOutlined /><span>Host</span></Space>, children: <Text strong>{info!.hostname ?? info!.ip_address}</Text> },
                              { key: "item_2", label: <Space size={4}><ApiOutlined /><span>IP</span></Space>, children: <Text code>{info!.ip_address}</Text> },
                            ]}
                          />
                        </Col>
                        <Col xs={24} sm={12} md={8}>
                          <Descriptions column={1} size="small"
                            items={[
                              { key: "item", label: <Space size={4}><WifiOutlined /><span>Band</span></Space>, children: <Tag color="blue">{info!.frequency_band}</Tag> },
                              { key: "item_2", label: <Space size={4}><RadarChartOutlined /><span>Channel</span></Space>, children: <Tag color="geekblue">{info!.current_channel}</Tag> },
                            ]}
                          />
                        </Col>
                        <Col xs={24} sm={12} md={8}>
                          <Descriptions column={1} size="small"
                            items={[
                              { key: "item", label: <Space size={4}><RadarChartOutlined /><span>Scanning</span></Space>, children: (
                                  <>
                                    {info!.scanning
                                      ? <Tag color="green" icon={<CheckCircleOutlined />}>Active</Tag>
                                      : <Tag color="default">Idle</Tag>}
                                  </>
                                ) },
                              ...(info!.uptime != null ? [{ key: "item_2", label: <Space size={4}><ClockCircleOutlined /><span>Uptime</span></Space>, children: <Text>{formatDuration(info!.uptime)}</Text> }] : []),
                            ]}
                          />
                        </Col>
                      </Row>
                      <Divider style={{ margin: "12px 0" }} />
                      <Table<WifiInterface>
                        dataSource={info!.interfaces}
                        columns={interfaceColumns}
                        rowKey="name"
                        size="small"
                        pagination={false}
                        locale={{ emptyText: "No interfaces reported" }}
                      />
                    </>
                  )}
                </Card>
              </Col>
            );
          })}
        </Row>
      )}
    </div>
  );
};

/** Read-only status of the scoped device; in "All" it asks which one. */
export const DeviceStatusCard: React.FC<{
  hasEnabledDevice: boolean;
  selectedControlDeviceId: number | null;
  deviceName?: string;
  selectedDeviceInfo: DeviceInfo | null;
}> = ({ hasEnabledDevice, selectedControlDeviceId, deviceName, selectedDeviceInfo }) => {
  const navigate = useNavigate();
  const { data: hoppingStatus = null } = useHoppingStatus(selectedControlDeviceId ?? undefined);
  const monitorIface = selectedDeviceInfo?.interfaces?.find(i => i.mode === "monitor")?.name ?? "";
  return (
    <Row>
      <Col xs={24} lg={12}>
        <Card
          title={<Space><SyncOutlined /><span>Device Status</span></Space>}
          extra={
            <Button
              size="small"
              icon={<SettingOutlined />}
              onClick={() => navigate(selectedControlDeviceId != null ? `/devices/${selectedControlDeviceId}` : "/devices")}
            >
              All controls
            </Button>
          }
        >
          {!hasEnabledDevice ? (
            <Text type="secondary">No enabled devices. Enable one on the Devices page to use controls.</Text>
          ) : (
            <Space orientation="vertical" size="middle" style={{ width: "100%" }}>
              {selectedControlDeviceId != null && (
                <Text strong>{deviceName}</Text>
              )}

              {selectedControlDeviceId == null ? (
                <ChooseDevice what="Device status" bare />
              ) : !selectedDeviceInfo ? (
                <Text type="secondary">Device unreachable.</Text>
              ) : (
                <Descriptions size="small" column={{ xs: 1, sm: 2 }} bordered
                  items={[
                    { key: "scanning", label: "Scanning", children: (
                        <>
                          {selectedDeviceInfo.scanning
                            ? <Tag color="green">Active</Tag>
                            : <Tag>Idle</Tag>}
                        </>
                      ) },
                    { key: "channel_hopping", label: "Channel Hopping", children: (
                        <>
                          {hoppingStatus?.is_hopping
                            ? <Tag color="green">On{hoppingStatus.current_channel != null ? ` · Ch ${hoppingStatus.current_channel}` : ""}</Tag>
                            : <Tag>Off</Tag>}
                        </>
                      ) },
                    { key: "current_channel", label: "Current Channel", children: selectedDeviceInfo.current_channel ?? <Text type="secondary">—</Text> },
                    { key: "monitor_interface", label: "Monitor Interface", children: (
                        <>
                          {monitorIface
                            ? <Text code>{monitorIface}</Text>
                            : <Text type="secondary">None</Text>}
                        </>
                      ) },
                  ]}
                />
              )}
            </Space>
          )}
        </Card>
      </Col>
    </Row>
  );
};
