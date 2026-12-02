import React, { useEffect, useState, useCallback, useMemo, useRef } from "react";
import { useGetIdentity } from "@refinedev/core";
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
  Select,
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
  ReloadOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  ApiOutlined,
  GlobalOutlined,
  ClockCircleOutlined,
  SyncOutlined,
  FileTextOutlined,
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
import { AuthUser } from "../../services/authProvider";
import { getProfileApi } from "../../services/authApi";
import {
  fetchAccessPoints,
  fetchClients,
  fetchHandshakes,
  fetchProbes,
  fetchDeviceInfoById,
  getHoppingStatus,
} from "../../services/apiService";
import { listDevices, DevicePublic } from "../../services/deviceApi";
import { getAlerts, RogueAlert } from "../../services/rogueDetectionApi";
import { DeviceInfo, WifiInterface, HoppingStatus } from "../../types/device";
import { AccessPoint } from "../../types/accessPoint";
import { Handshake } from "../../types/handshake";
import { getSignalColor, formatDuration } from "../../utils/formatters";
import { RelativeTime } from "../../components/RelativeTime";
import { GenerateReportModal } from "../reports/GenerateReportModal";
import { SetupCard } from "./SetupCard";
import {
  classifySecurity,
  SECURITY_LEVELS,
  securityTone,
  useSemanticColors,
  type SecurityLevel,
} from "../../theme/semantic";

const { Title, Text, Paragraph } = Typography;

// ── Constants ──────────────────────────────────────────────────────────────────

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

const ALERT_TYPE_LABEL: Record<string, string> = {
  evil_twin: "Evil Twin",
  downgrade_attack: "Downgrade",
  suspicious_channel: "Susp. Channel",
  unknown_ssid: "Unknown SSID",
  karma_attack: "Karma/MANA",
};

interface ActivityItem {
  key: string;
  type: "ap" | "handshake" | "alert";
  text: string;
  timestamp: string;
}

// ── Component ──────────────────────────────────────────────────────────────────

export const DashboardPage: React.FC = () => {
  const navigate = useNavigate();
  const sc = useSemanticColors();
  const { data: user } = useGetIdentity<AuthUser>();
  const [displayName, setDisplayName] = useState<string | null>(null);
  const [legalDismissed, setLegalDismissed] = useState<boolean>(
    () => localStorage.getItem("wifleet.legalNotice.dismissed") === "1"
  );

  useEffect(() => {
    if (!user?.id) return;
    getProfileApi()
      .then(p => setDisplayName(p.display_name ?? null))
      .catch(() => {});
  }, [user?.id]);

  const dismissLegalNotice = () => {
    localStorage.setItem("wifleet.legalNotice.dismissed", "1");
    setLegalDismissed(true);
  };

  // ── Report generation modal ──────────────────────────────────────────────
  const [reportModalOpen, setReportModalOpen] = useState(false);

  // ── Device list + per-device info ─────────────────────────────────────────
  const [allDevices, setAllDevices] = useState<DevicePublic[]>([]);
  const [devicesLoading, setDevicesLoading] = useState(true);
  const [deviceInfos, setDeviceInfos] = useState<Record<number, DeviceInfo | null>>({});
  const [deviceInfoLoading, setDeviceInfoLoading] = useState<Record<number, boolean>>({});

  // ── Device controls ───────────────────────────────────────────────────────
  const [selectedControlDeviceId, setSelectedControlDeviceId] = useState<number | null>(null);
  const [hoppingStatus, setHoppingStatus] = useState<HoppingStatus | null>(null);

  // ── Stats ─────────────────────────────────────────────────────────────────
  const [statsLoading, setStatsLoading] = useState(true);
  const [accessPoints, setAccessPoints] = useState<AccessPoint[]>([]);
  const [handshakes, setHandshakes] = useState<Handshake[]>([]);
  const [rogueAlerts, setRogueAlerts] = useState<RogueAlert[]>([]);
  const [stats, setStats] = useState({
    apCount: 0,
    clientCount: 0,
    handshakeCount: 0,
    probeCount: 0,
    rogueAlertActive: 0,
  });

  // ── Request generation counters (prevent stale response overwriting newer data) ──
  const statsGenRef = useRef(0);
  const deviceGenRef = useRef(0);

  // ── Data loaders ──────────────────────────────────────────────────────────

  const loadDevice = useCallback(async () => {
    if (!user?.id) return;
    const gen = ++deviceGenRef.current;
    setDevicesLoading(true);
    try {
      const devices = await listDevices();
      if (deviceGenRef.current !== gen) return;
      setAllDevices(devices);

      // Set default selected control device to first enabled one (keep existing selection)
      setSelectedControlDeviceId(prev => {
        if (prev != null && devices.some(d => d.id === prev && d.enabled)) return prev;
        return devices.find(d => d.enabled)?.id ?? null;
      });

      // Load info for all enabled devices in parallel
      const enabled = devices.filter(d => d.enabled);
      if (enabled.length > 0) {
        setDeviceInfoLoading(Object.fromEntries(enabled.map(d => [d.id, true])));
        await Promise.allSettled(
          enabled.map(async d => {
            try {
              const info = await fetchDeviceInfoById(d.id);
              setDeviceInfos(prev => ({ ...prev, [d.id]: info }));
            } catch {
              setDeviceInfos(prev => ({ ...prev, [d.id]: null }));
            } finally {
              setDeviceInfoLoading(prev => ({ ...prev, [d.id]: false }));
            }
          })
        );
      }
    } catch {
      // ignore — devices stay empty
    } finally {
      if (deviceGenRef.current === gen) setDevicesLoading(false);
    }
  }, [user?.id]);

  const loadStats = useCallback(async () => {
    if (!user?.id) return;
    const gen = ++statsGenRef.current;
    setStatsLoading(true);
    try {
      // All five calls fan out to every enabled device and aggregate results
      const [apData, clientData, hsData, probeData, alertData] = await Promise.all([
        fetchAccessPoints().catch(() => ({ access_points: [] as AccessPoint[] })),
        fetchClients().catch(() => ({ clients: [] })),
        fetchHandshakes().catch(() => ({ handshakes: [] as Handshake[] })),
        fetchProbes().catch(() => ({ probes: [] })),
        getAlerts(true).catch(() => ({ alerts: [] as RogueAlert[], total: 0, active: 0 })),
      ]);

      if (statsGenRef.current !== gen) return;

      const aps = apData.access_points ?? [];
      const hs = hsData.handshakes ?? [];
      const alerts = alertData.alerts ?? [];

      setAccessPoints(aps);
      setHandshakes(hs);
      setRogueAlerts(alerts);
      setStats({
        apCount: aps.length,
        clientCount: clientData.clients?.length ?? 0,
        handshakeCount: hs.length,
        probeCount: probeData.probes?.length ?? 0,
        rogueAlertActive: alertData.active ?? 0,
      });
    } finally {
      if (statsGenRef.current === gen) setStatsLoading(false);
    }
  }, [user?.id]);

  useEffect(() => {
    loadDevice();
    loadStats();
    const interval = setInterval(() => {
      loadDevice();
      loadStats();
    }, 10000);
    return () => clearInterval(interval);
  }, [loadDevice, loadStats]);

  // Reload hopping status whenever the selected control device changes
  useEffect(() => {
    if (!user?.id || selectedControlDeviceId == null) { setHoppingStatus(null); return; }
    getHoppingStatus(selectedControlDeviceId).then(setHoppingStatus).catch(() => setHoppingStatus(null));
  }, [user?.id, selectedControlDeviceId]);

  // ── Derived values ────────────────────────────────────────────────────────

  const enabledDevices = useMemo(() => allDevices.filter(d => d.enabled), [allDevices]);
  // Only after the first device load has finished, so the setup card doesn't flash.
  const noDevices = !devicesLoading && allDevices.length === 0;

  const selectedDeviceInfo = selectedControlDeviceId != null
    ? (deviceInfos[selectedControlDeviceId] ?? null)
    : null;

  const monitorIface = selectedDeviceInfo?.interfaces?.find(i => i.mode === "monitor")?.name ?? "";

  const channelData = useMemo(() => {
    if (accessPoints.length === 0) return [];
    const counts: Record<number, number> = {};
    accessPoints.forEach(ap => { counts[ap.channel] = (counts[ap.channel] || 0) + 1; });
    return Object.entries(counts)
      .map(([ch, count]) => ({ channel: Number(ch), count }))
      .sort((a, b) => a.channel - b.channel);
  }, [accessPoints]);

  // [F2] Fixed strongest→weakest order; each row is labelled, so the status
  // colour only reinforces the risk reading (never carries it alone).
  const securityData = useMemo(() => {
    if (accessPoints.length === 0) return [];
    const counts = {} as Record<SecurityLevel, number>;
    accessPoints.forEach(ap => {
      const level = classifySecurity(ap.security);
      counts[level] = (counts[level] || 0) + 1;
    });
    return SECURITY_LEVELS.filter(level => counts[level] > 0).map(level => ({
      type: level,
      count: counts[level],
      label: `${counts[level]} (${Math.round((counts[level] / accessPoints.length) * 100)}%)`,
    }));
  }, [accessPoints]);

  const topAPs = useMemo(() => {
    if (accessPoints.length === 0) return [];
    return [...accessPoints].sort((a, b) => b.signal_strength - a.signal_strength).slice(0, 5);
  }, [accessPoints]);

  const activityFeed = useMemo<ActivityItem[]>(() => {
    if (accessPoints.length === 0 && handshakes.length === 0 && rogueAlerts.length === 0) return [];
    const items: ActivityItem[] = [];
    [...accessPoints]
      .filter(ap => Boolean(ap.last_seen))
      .sort((a, b) => new Date(b.last_seen!).getTime() - new Date(a.last_seen!).getTime())
      .slice(0, 5)
      .forEach(ap => items.push({
        key: `ap-${ap.bssid}`,
        type: "ap",
        text: `AP: ${ap.ssid || "Hidden Network"} · ${ap.bssid} · Ch ${ap.channel}`,
        timestamp: ap.last_seen!,
      }));
    [...handshakes]
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, 5)
      .forEach(hs => items.push({
        key: `hs-${hs.id}`,
        type: "handshake",
        text: `Handshake: ${hs.ssid} (${hs.capture_type})`,
        timestamp: hs.timestamp,
      }));
    [...rogueAlerts]
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, 5)
      .forEach(alert => {
        const label = ALERT_TYPE_LABEL[alert.alert_type] || alert.alert_type;
        const target = alert.ssid || alert.bssid;
        items.push({
          key: `alert-${alert.id}`,
          type: "alert",
          text: target ? `Rogue: ${label} · ${target}` : `Rogue: ${label}`,
          timestamp: alert.timestamp,
        });
      });
    return items
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, 15);
  }, [accessPoints, handshakes, rogueAlerts]);

  const band24Count = accessPoints.filter(ap => ap.frequency < 3000).length;
  const band5Count = accessPoints.filter(ap => ap.frequency >= 5000).length;

  // ── Table columns ─────────────────────────────────────────────────────────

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

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div style={{ padding: 24 }}>
      <Space orientation="vertical" size="large" style={{ width: "100%" }}>

        {/* ── Header ──────────────────────────────────────────────────────── */}
        <Card>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 12 }}>
            <div style={{ minWidth: 0, flex: "1 1 240px" }}>
              <Title level={2} style={{ margin: 0 }}>
                <SecurityScanOutlined /> WiFleet Dashboard
              </Title>
              <Paragraph style={{ marginTop: 8, marginBottom: 0 }}>
                Welcome back, <strong>{displayName || user?.email}</strong>. Monitor your capture devices,
                detected networks and defensive alerts from this overview.
              </Paragraph>
            </div>
            <Space wrap>
              <Tooltip title={noDevices ? "Add a capture device first" : ""}>
                <Button
                  type="primary"
                  icon={<FileTextOutlined />}
                  onClick={() => setReportModalOpen(true)}
                  disabled={noDevices}
                >
                  Generate Report
                </Button>
              </Tooltip>
              <Button
                icon={<ReloadOutlined />}
                onClick={() => { loadDevice(); loadStats(); }}
                loading={devicesLoading || statsLoading}
              >
                Refresh
              </Button>
            </Space>
          </div>
          {!legalDismissed && (
            <Card
              type="inner"
              style={{ backgroundColor: sc.toneBg("serious"), border: `1px solid ${sc.toneBorder("serious")}`, marginTop: 16 }}
            >
              <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
                <WarningOutlined style={{ fontSize: 18, color: sc.tone("serious"), marginTop: 2 }} />
                <Text style={{ flex: 1 }}>
                  <Text strong>Legal Notice: </Text>
                  This tool is designed for authorized security testing only. Ensure you have
                  explicit permission to test target networks. Unauthorized access is illegal.
                </Text>
                <Button
                  size="small"
                  type="text"
                  icon={<CloseCircleOutlined />}
                  onClick={dismissLegalNotice}
                  aria-label="Dismiss legal notice"
                />
              </div>
            </Card>
          )}
        </Card>

        {/* [U5] No devices yet → one setup card instead of empty tiles/cards. */}
        {noDevices ? (
          <SetupCard />
        ) : (
        <>
        {/* ── Network Statistics ───────────────────────────────────────────── */}
        {/* Counts are aggregated across ALL enabled devices via fan-out endpoints */}
        <div>
          <Title level={4} style={{ marginBottom: 12 }}>Network Statistics</Title>
          {statsLoading && !stats.apCount ? (
            <Card><Spin /></Card>
          ) : (
            <Row gutter={[16, 16]}>
              <Col xs={12} sm={8} lg={4}>
                <Card hoverable onClick={() => navigate("/access-points")}>
                  <Statistic
                    title="Access Points"
                    value={stats.apCount}
                    prefix={<WifiOutlined style={{ color: sc.accent("blue") }} />}
                  />
                </Card>
              </Col>
              <Col xs={12} sm={8} lg={4}>
                <Card hoverable onClick={() => navigate("/clients")}>
                  <Statistic
                    title="Clients"
                    value={stats.clientCount}
                    prefix={<UserOutlined style={{ color: sc.accent("magenta") }} />}
                  />
                </Card>
              </Col>
              <Col xs={12} sm={8} lg={4}>
                <Card hoverable onClick={() => navigate("/probes")}>
                  <Statistic
                    title="Probe Requests"
                    value={stats.probeCount}
                    prefix={<RadarChartOutlined style={{ color: sc.accent("cyan") }} />}
                  />
                </Card>
              </Col>
              <Col xs={12} sm={8} lg={4}>
                <Card hoverable onClick={() => navigate("/handshakes")}>
                  <Statistic
                    title="Handshakes"
                    value={stats.handshakeCount}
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
                    value={stats.rogueAlertActive}
                    prefix={stats.rogueAlertActive > 0 ? <WarningOutlined /> : <CheckCircleOutlined />}
                    styles={{ content: { color: sc.tone(stats.rogueAlertActive > 0 ? "critical" : "good") } }}
                  />
                </Card>
              </Col>
              <Col xs={12} sm={8} lg={4}>
                <Card>
                  <Statistic
                    title="2.4 GHz / 5 GHz"
                    value={`${band24Count} / ${band5Count}`}
                    prefix={<WifiOutlined />}
                    styles={{ content: { fontSize: 20 } }}
                  />
                </Card>
              </Col>
            </Row>
          )}
        </div>

        {/* ── Charts ──────────────────────────────────────────────────────── */}
        {accessPoints.length > 0 && (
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
                          fill={entry.channel === selectedDeviceInfo?.current_channel ? sc.token.colorPrimaryActive : sc.token.colorPrimary}
                        />
                      ))}
                      <LabelList
                        dataKey="channel"
                        position="top"
                        content={(props: any) => {
                          const { x, y, width, value } = props;
                          if (value !== selectedDeviceInfo?.current_channel) return null;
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
        )}

        {/* ── Top APs + Activity Feed ──────────────────────────────────────── */}
        {(topAPs.length > 0 || activityFeed.length > 0) && (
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
        )}

        {/* ── Active Rogue Alerts inline ───────────────────────────────────── */}
        {rogueAlerts.length > 0 && (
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
        )}

        {/* ── Capture Devices (one card per device) ───────────────────────── */}
        <div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
            <Title level={4} style={{ margin: 0 }}>
              <ApiOutlined style={{ marginRight: 8 }} />
              Capture Devices
            </Title>
            <Button size="small" icon={<SettingOutlined />} onClick={() => navigate("/settings")}>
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
                  <Button type="link" style={{ padding: 0 }} onClick={() => navigate("/settings")}>
                    Add one in Settings.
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
                          This device is disabled. Enable it in Settings to use it.
                        </Text>
                      ) : loading ? (
                        <div style={{ textAlign: "center", padding: 24 }}><Spin /></div>
                      ) : !connected ? (
                        <Space>
                          <CloseCircleOutlined style={{ color: sc.tone("critical") }} />
                          <Text type="secondary">Device unreachable. Check the API URL in Settings.</Text>
                        </Space>
                      ) : (
                        <>
                          <Row gutter={[16, 4]}>
                            <Col xs={24} sm={12} md={8}>
                              <Descriptions column={1} size="small">
                                <Descriptions.Item label={<Space size={4}><GlobalOutlined /><span>Host</span></Space>}>
                                  <Text strong>{info!.hostname ?? info!.ip_address}</Text>
                                </Descriptions.Item>
                                <Descriptions.Item label={<Space size={4}><ApiOutlined /><span>IP</span></Space>}>
                                  <Text code>{info!.ip_address}</Text>
                                </Descriptions.Item>
                              </Descriptions>
                            </Col>
                            <Col xs={24} sm={12} md={8}>
                              <Descriptions column={1} size="small">
                                <Descriptions.Item label={<Space size={4}><WifiOutlined /><span>Band</span></Space>}>
                                  <Tag color="blue">{info!.frequency_band}</Tag>
                                </Descriptions.Item>
                                <Descriptions.Item label={<Space size={4}><RadarChartOutlined /><span>Channel</span></Space>}>
                                  <Tag color="geekblue">{info!.current_channel}</Tag>
                                </Descriptions.Item>
                              </Descriptions>
                            </Col>
                            <Col xs={24} sm={12} md={8}>
                              <Descriptions column={1} size="small">
                                <Descriptions.Item label={<Space size={4}><RadarChartOutlined /><span>Scanning</span></Space>}>
                                  {info!.scanning
                                    ? <Tag color="green" icon={<CheckCircleOutlined />}>Active</Tag>
                                    : <Tag color="default">Idle</Tag>}
                                </Descriptions.Item>
                                {info!.uptime != null && (
                                  <Descriptions.Item label={<Space size={4}><ClockCircleOutlined /><span>Uptime</span></Space>}>
                                    <Text>{formatDuration(info!.uptime)}</Text>
                                  </Descriptions.Item>
                                )}
                              </Descriptions>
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

        {/* ── Device Status (read-only) ───────────────────────────────────── */}
        <Row>
          <Col xs={24} lg={12}>
            <Card
              title={<Space><SyncOutlined /><span>Device Status</span></Space>}
              extra={
                <Button
                  size="small"
                  icon={<SettingOutlined />}
                  onClick={() => navigate("/settings")}
                >
                  Manage in Settings
                </Button>
              }
            >
              {enabledDevices.length === 0 ? (
                <Text type="secondary">No enabled devices. Enable a device in Settings to use controls.</Text>
              ) : (
                <Space orientation="vertical" size="middle" style={{ width: "100%" }}>
                  <div>
                    <Text strong style={{ marginRight: 8 }}>Device:</Text>
                    <Select
                      value={selectedControlDeviceId}
                      onChange={id => setSelectedControlDeviceId(id)}
                      style={{ minWidth: 220 }}
                      placeholder="Select device"
                    >
                      {enabledDevices.map(d => (
                        <Select.Option key={d.id} value={d.id}>{d.name}</Select.Option>
                      ))}
                    </Select>
                  </div>

                  {selectedControlDeviceId == null || !selectedDeviceInfo ? (
                    <Text type="secondary">
                      {selectedControlDeviceId == null
                        ? "Select a device above."
                        : "Device unreachable."}
                    </Text>
                  ) : (
                    <Descriptions size="small" column={{ xs: 1, sm: 2 }} bordered>
                      <Descriptions.Item label="Scanning">
                        {selectedDeviceInfo.scanning
                          ? <Tag color="green">Active</Tag>
                          : <Tag>Idle</Tag>}
                      </Descriptions.Item>
                      <Descriptions.Item label="Channel Hopping">
                        {hoppingStatus?.is_hopping
                          ? <Tag color="green">On{hoppingStatus.current_channel != null ? ` · Ch ${hoppingStatus.current_channel}` : ""}</Tag>
                          : <Tag>Off</Tag>}
                      </Descriptions.Item>
                      <Descriptions.Item label="Current Channel">
                        {selectedDeviceInfo.current_channel ?? <Text type="secondary">—</Text>}
                      </Descriptions.Item>
                      <Descriptions.Item label="Monitor Interface">
                        {monitorIface
                          ? <Text code>{monitorIface}</Text>
                          : <Text type="secondary">None</Text>}
                      </Descriptions.Item>
                    </Descriptions>
                  )}
                </Space>
              )}
            </Card>
          </Col>
        </Row>
        </>
        )}

      </Space>

      <GenerateReportModal
        open={reportModalOpen}
        onClose={() => setReportModalOpen(false)}
        onCreated={() => navigate(`/reports`)}
      />
    </div>
  );
};
