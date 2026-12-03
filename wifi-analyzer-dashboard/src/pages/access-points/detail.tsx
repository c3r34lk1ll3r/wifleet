import React, { useState, useEffect, useMemo } from "react";
import { useGetIdentity } from "@refinedev/core";
import { useParams, useNavigate } from "react-router-dom";
import {
  Card,
  Typography,
  message,
  Button,
  Space,
  Tag,
  Spin,
  Row,
  Col,
  Statistic,
  Descriptions,
  Table,
  Divider,
  Tabs,
  Progress,
  Radio,
  Alert,
  Empty,
} from "antd";
import {
  ReloadOutlined,
  WifiOutlined,
  LockOutlined,
  UnlockOutlined,
  UserOutlined,
  SignalFilled,
  ApiOutlined,
  EnvironmentOutlined,
  EyeOutlined,
  SafetyCertificateOutlined,
  ThunderboltOutlined,
} from "@ant-design/icons";
import {
  LineChart,
  Line,
  ScatterChart,
  Scatter,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  ZAxis,
  ReferenceLine,
  ReferenceArea,
} from "recharts";
import { MapContainer, TileLayer, Marker, Popup, Circle, useMap } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import "../../utils/leaflet";
import dayjs from "dayjs";
import relativeTime from "dayjs/plugin/relativeTime";
dayjs.extend(relativeTime);
import { fetchAccessPointDetail } from "../../services/apiService";
import { addWhitelistEntry, getAlerts, RogueAlert, AlertType } from "../../services/rogueDetectionApi";
import { RelativeTime } from "../../components/RelativeTime";
import { AuthUser } from "../../services/authProvider";
import { AccessPointDetail, AccessPointDetailResponse, ConnectedClient } from "../../types/accessPoint";
import { getSignalColor, formatBytes, formatDuration } from "../../utils/formatters";
import { severityTone, SIGNAL_THRESHOLDS, toneTagColor, useSemanticColors, type Severity } from "../../theme/semantic";
import { SeverityIcon } from "../../components/SeverityIcon";
import { attackLink, handshakesForApLink } from "../../utils/deepLinks";
import { NO_HANDSHAKES, useHandshakes } from "../../hooks/queries";
import type { Handshake } from "../../types/handshake";
import { DevicesTag } from "../../components/DeviceScope";
import { PageContainer, PageHeader } from "../../components/layout/PageContainer";
import { DetailLoadError } from "../../components/DetailLoadError";
import { getErrorMessage } from "../../utils/errors";
import { NO_DEVICES, useDevices } from "../../hooks/queries";

const { Text } = Typography;

const ALERT_TYPE_LABEL: Partial<Record<AlertType, string>> = {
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

// Component to handle map center changes
const MapCenterControl: React.FC<{ center: [number, number] }> = ({ center }) => {
  const map = useMap();
  useEffect(() => {
    map.setView(center, map.getZoom());
  }, [center, map]);
  return null;
};

export const AccessPointDetailPage: React.FC = () => {
  const sc = useSemanticColors();
  const { bssid } = useParams<{ bssid: string }>();
  const navigate = useNavigate();
  const { data: user } = useGetIdentity<AuthUser>();
  const [loading, setLoading] = useState(false);
  const [apDetail, setApDetail] = useState<AccessPointDetail | null>(null);
  // [U2] Last load failure; shown as an error state when there's no data yet.
  const [loadError, setLoadError] = useState<unknown>(null);
  // [F5] Shared device list.
  const { data: allDevices = NO_DEVICES } = useDevices();
  const [detectedBy, setDetectedBy] = useState<number[]>([]);
  const [mapViewMode, setMapViewMode] = useState<"scatter" | "geo">("geo");
  const [addingToWhitelist, setAddingToWhitelist] = useState(false);
  const [relatedAlerts, setRelatedAlerts] = useState<RogueAlert[]>([]);
  // [W5] Handshakes from this AP, from the shared fan-out list.
  const allHandshakes = useHandshakes().data ?? NO_HANDSHAKES;
  const apHandshakes = useMemo(
    () => allHandshakes.filter((h) => h.ap_mac?.toLowerCase() === bssid?.toLowerCase()),
    [allHandshakes, bssid],
  );
  const [alertsLoading, setAlertsLoading] = useState(false);

  const loadAccessPointDetail = async () => {
    if (!user || !bssid) {
      message.error("User not authenticated or BSSID missing");
      return;
    }

    setLoading(true);
    try {
      const response: AccessPointDetailResponse = await fetchAccessPointDetail(bssid);
      setApDetail(response.access_point);
      setDetectedBy(response._detected_by ?? []);
      setLoadError(null);
    } catch (error) {
      setLoadError(error);
      // A failed refresh keeps the data already on screen; say so in a toast.
      // With nothing loaded yet, the page shows the error state instead.
      if (apDetail) message.error(getErrorMessage(error) || "Failed to refresh access point details");
    } finally {
      setLoading(false);
    }
  };

  const loadRelatedAlerts = async () => {
    if (!bssid) return;
    setAlertsLoading(true);
    try {
      // include dismissed so the tab reflects the AP's full history
      const res = await getAlerts(false);
      const target = bssid.toLowerCase();
      setRelatedAlerts((res.alerts ?? []).filter((a) => a.bssid?.toLowerCase() === target));
    } catch {
      setRelatedAlerts([]);
    } finally {
      setAlertsLoading(false);
    }
  };

  useEffect(() => {
    loadAccessPointDetail();
    loadRelatedAlerts();
  }, [user, bssid]);

  // [W1] Carry the sensor that hears the AP best, so the attack runs there.
  const handleLaunchAttack = () => {
    if (!apDetail) return;
    const best = (apDetail as { _best_device_id?: number })._best_device_id;
    navigate(attackLink({ bssid: apDetail.bssid, ssid: apDetail.ssid, channel: apDetail.channel }, { deviceId: best }));
  };

  const handleAddToWhitelist = async () => {
    if (!user || !apDetail) return;
    setAddingToWhitelist(true);
    try {
      await addWhitelistEntry({
        ssid: apDetail.ssid,
        bssid: apDetail.bssid,
        security: apDetail.security || undefined,
        channel: apDetail.channel || undefined,
      });
      message.success(`"${apDetail.ssid || apDetail.bssid}" added to rogue detection whitelist`);
    } catch (error) {
      message.error((error as Error).message || "Failed to add to whitelist");
    } finally {
      setAddingToWhitelist(false);
    }
  };

  const getDeviceName = (deviceId: number) => {
    const dev = allDevices.find(d => d.id === deviceId);
    return dev ? dev.name : `Device #${deviceId}`;
  };

  const getSecurityIcon = (security: string) => {
    const lowerSec = security.toLowerCase();
    if (lowerSec.includes("open") || lowerSec.includes("none")) {
      return <UnlockOutlined style={{ color: sc.tone("critical") }} />;
    }
    return <LockOutlined style={{ color: sc.tone("good") }} />;
  };

  const getCircleRadius = (signal: number): number => {
    const normalized = Math.max(0, Math.min(100, signal + 100));
    return 10 + (normalized / 100) * 40;
  };

  const clientColumns = [
    {
      title: "Actions",
      key: "actions",
      render: (_: any, record: ConnectedClient) => (
        <Button
          type="link"
          icon={<EyeOutlined />}
          // [W5] Tell the client page where we came from (breadcrumb AP › client).
          onClick={() => navigate(`/clients/${encodeURIComponent(record.mac_address)}`, { state: { fromAp: { bssid: apDetail?.bssid, ssid: apDetail?.ssid } } })}
        >
          Details
        </Button>
      ),
    },
    {
      title: "Client MAC",
      dataIndex: "mac_address",
      key: "mac_address",
      render: (mac: string) => <Text code>{mac}</Text>,
    },
    {
      title: "Signal",
      dataIndex: "signal_strength",
      key: "signal_strength",
      render: (signal: number) => (
        <Tag color={getSignalColor(signal)}>{signal} dBm</Tag>
      ),
      sorter: (a: ConnectedClient, b: ConnectedClient) => b.signal_strength - a.signal_strength,
    },
    {
      title: "Connected",
      dataIndex: "connected_duration",
      key: "connected_duration",
      render: (duration: number) => formatDuration(duration),
    },
    {
      title: "TX",
      dataIndex: "data_transmitted",
      key: "data_transmitted",
      render: (bytes: number) => formatBytes(bytes),
    },
    {
      title: "RX",
      dataIndex: "data_received",
      key: "data_received",
      render: (bytes: number) => formatBytes(bytes),
    },
    {
      title: "Power Save",
      dataIndex: "power_save_mode",
      key: "power_save_mode",
      render: (ps: boolean) => (
        <Tag color={ps ? "blue" : "default"}>{ps ? "On" : "Off"}</Tag>
      ),
    },
    {
      title: "First Seen",
      dataIndex: "first_seen",
      key: "first_seen",
      render: (time: string) => time ? dayjs(time).format("HH:mm:ss") : "-",
    },
    {
      title: "Last Seen",
      dataIndex: "last_seen",
      key: "last_seen",
      render: (time: string) => dayjs(time).format("HH:mm:ss"),
    },
  ];

  if (!apDetail) {
    if (loadError && !loading) {
      return (
        <DetailLoadError
          entity="access point"
          id={bssid ?? ""}
          icon={<WifiOutlined />}
          error={loadError}
          onRetry={loadAccessPointDetail}
          back={{ label: "Access points", onClick: () => navigate("/access-points") }}
        />
      );
    }
    return (
      <div style={{ padding: 24, textAlign: "center" }}>
        <Spin size="large" />
      </div>
    );
  }

  // Group signal history by device
  const signalByDevice = new Map<number, typeof apDetail.signal_history>();
  for (const m of apDetail.signal_history) {
    const id = m._device_id ?? 0;
    if (!signalByDevice.has(id)) signalByDevice.set(id, []);
    signalByDevice.get(id)!.push(m);
  }
  const signalDeviceIds = [...signalByDevice.keys()];

  // Build unified time series keyed by timestamp so the X-axis shows real time.
  // connectNulls on each Line bridges gaps where a device has no reading at a given moment.
  const chartDataMap = new Map<string, Record<string, any>>();
  for (const [deviceId, measurements] of signalByDevice) {
    for (const m of measurements) {
      const time = dayjs(m.timestamp).format("HH:mm:ss");
      if (!chartDataMap.has(time)) chartDataMap.set(time, { time });
      chartDataMap.get(time)![`signal_${deviceId}`] = m.signal_strength;
    }
  }
  const signalChartData = [...chartDataMap.values()].sort((a, b) => a.time.localeCompare(b.time));

  const heatmapData = apDetail.signal_history
    .filter(m => m.latitude && m.longitude)
    .map(m => ({
      lat: m.latitude!,
      lng: m.longitude!,
      signal: m.signal_strength,
      size: Math.max(0, m.signal_strength + 100),
      deviceId: m._device_id ?? 0,
    }));

  return (
    <PageContainer>
        <PageHeader
          breadcrumb={[{ title: "Access points", to: "/access-points" }, { title: apDetail.ssid || apDetail.bssid }]}
          icon={<WifiOutlined />}
          title={<>
            {apDetail.ssid || <Text type="secondary" italic>Hidden Network</Text>}
            {apDetail.ssid_hidden && (
              <Tag color="orange" icon={<EyeOutlined />} style={{ marginLeft: 12, verticalAlign: 'middle', fontSize: 12 }}>Hidden SSID</Tag>
            )}
          </>}
          subtitle={<>
            <Text code style={{ fontSize: 16 }}>{apDetail.bssid}</Text>
            <Tag color={getSignalColor(apDetail.signal_strength)} style={{ marginLeft: 12 }}>
              {apDetail.signal_strength} dBm
            </Tag>
            {apDetail.ssid_discovered_via && (
              <Tag color="cyan" style={{ marginLeft: 8 }}>
                Discovered via {apDetail.ssid_discovered_via}
              </Tag>
            )}
          </>}
          extra={<>
            <Button
              type="primary"
              icon={<ReloadOutlined />}
              onClick={loadAccessPointDetail}
              loading={loading}
            >
              Refresh
            </Button>
            <Button
              icon={<SafetyCertificateOutlined />}
              onClick={handleAddToWhitelist}
              loading={addingToWhitelist}
              style={{ color: sc.token.colorSuccessText, borderColor: sc.tone("good") }}
            >
              Add to Whitelist
            </Button>
            <Button
              danger
              icon={<ThunderboltOutlined />}
              onClick={handleLaunchAttack}
            >
              Launch Attack
            </Button>
          </>}
        />

        <Tabs defaultActiveKey="overview" items={[
          { key: "overview", label: "Overview", children: (<>
            <Row gutter={[16, 16]}>
              <Col xs={24} sm={12} md={6}>
                <Card>
                  <Statistic
                    title="Signal Strength"
                    value={apDetail.signal_strength}
                    suffix="dBm"
                    prefix={<SignalFilled />}
                    styles={{ content: { color: sc.signal(apDetail.signal_strength) } }}
                  />
                </Card>
              </Col>
              <Col xs={24} sm={12} md={6}>
                <Card>
                  <Statistic
                    title="Connected Clients"
                    value={apDetail.connected_clients.length}
                    prefix={<UserOutlined />}
                  />
                </Card>
              </Col>
              <Col xs={24} sm={12} md={6}>
                <Card>
                  <Statistic
                    title="Channel Utilization"
                    value={Math.round(apDetail.channel_utilization * 10) / 10}
                    suffix="%"
                    prefix={<ApiOutlined />}
                  />
                  <Progress percent={Math.round(apDetail.channel_utilization * 10) / 10} showInfo={false} />
                </Card>
              </Col>
              <Col xs={24} sm={12} md={6}>
                <Card>
                  <Statistic
                    title="Retry Rate"
                    value={Math.round(apDetail.retry_rate * 10) / 10}
                    suffix="%"
                    prefix={<ReloadOutlined />}
                  />
                  <Progress
                    percent={Math.round(apDetail.retry_rate * 10) / 10}
                    showInfo={false}
                    status={apDetail.retry_rate > 20 ? "exception" : "normal"}
                  />
                </Card>
              </Col>
            </Row>

            <Card title="Basic Information" style={{ marginTop: 16 }}>
              <Descriptions bordered column={{ xs: 1, sm: 2, md: 3 }}>
                <Descriptions.Item label="SSID">
                  {apDetail.ssid || <Text type="secondary" italic>Hidden Network</Text>}
                </Descriptions.Item>
                <Descriptions.Item label="BSSID">
                  <Text code>{apDetail.bssid}</Text>
                </Descriptions.Item>
                <Descriptions.Item label="Vendor">{apDetail.vendor}</Descriptions.Item>
                <Descriptions.Item label="Security">
                  <Space>
                    {getSecurityIcon(apDetail.security)}
                    {apDetail.security}
                  </Space>
                </Descriptions.Item>
                <Descriptions.Item label="Encryption">{apDetail.encryption_cipher}</Descriptions.Item>
                <Descriptions.Item label="Authentication">{apDetail.authentication_method}</Descriptions.Item>
                <Descriptions.Item label="Channel">
                  <Tag color="blue">{apDetail.channel}</Tag>
                </Descriptions.Item>
                <Descriptions.Item label="Frequency">{apDetail.frequency} MHz</Descriptions.Item>
                <Descriptions.Item label="Bandwidth">{apDetail.bandwidth}</Descriptions.Item>
                <Descriptions.Item label="Max Data Rate">
                  {apDetail.max_data_rate && apDetail.max_data_rate !== "Unknown"
                    ? apDetail.max_data_rate
                    : <Text type="secondary">N/A</Text>}
                </Descriptions.Item>
                <Descriptions.Item label="Country">
                  {apDetail.country_code}
                  {apDetail.country_environment && (
                    <Tag style={{ marginLeft: 8 }}>{apDetail.country_environment}</Tag>
                  )}
                </Descriptions.Item>
                <Descriptions.Item label="Beacon Interval">{apDetail.beacon_interval} ms</Descriptions.Item>
                <Descriptions.Item label="WPS Enabled">
                  <Tag color={apDetail.wps_enabled ? "orange" : "green"}>
                    {apDetail.wps_enabled ? "Yes" : "No"}
                  </Tag>
                </Descriptions.Item>
                <Descriptions.Item label="WPS Locked">
                  <Tag color={apDetail.wps_locked ? "green" : "orange"}>
                    {apDetail.wps_locked ? "Yes" : "No"}
                  </Tag>
                </Descriptions.Item>
                {apDetail.wps_enabled && apDetail.wps_device_name ? (
                  <Descriptions.Item label="WPS Device Name">{apDetail.wps_device_name}</Descriptions.Item>
                ) : null}
                {apDetail.wps_enabled && apDetail.wps_manufacturer ? (
                  <Descriptions.Item label="WPS Manufacturer">{apDetail.wps_manufacturer}</Descriptions.Item>
                ) : null}
                {apDetail.wps_enabled && apDetail.wps_model ? (
                  <Descriptions.Item label="WPS Model">
                    {apDetail.wps_model}{apDetail.wps_model_number ? ` (${apDetail.wps_model_number})` : ''}
                  </Descriptions.Item>
                ) : null}
                {apDetail.wps_enabled && apDetail.wps_serial_number ? (
                  <Descriptions.Item label="WPS Serial">{apDetail.wps_serial_number}</Descriptions.Item>
                ) : null}
                <Descriptions.Item label="MFP (802.11w)">
                  {apDetail.mfp_required ? (
                    <Tag color="green">Required</Tag>
                  ) : apDetail.mfp_capable ? (
                    <Tag color="blue">Capable</Tag>
                  ) : (
                    <Tag color="default">Not Supported</Tag>
                  )}
                </Descriptions.Item>
                <Descriptions.Item label="First Seen">
                  {dayjs(apDetail.first_seen).format("YYYY-MM-DD HH:mm:ss")}
                  <Text type="secondary" style={{ marginLeft: 8 }}>({dayjs(apDetail.first_seen).fromNow()})</Text>
                </Descriptions.Item>
                <Descriptions.Item label="Last Seen">
                  {dayjs(apDetail.last_seen).format("YYYY-MM-DD HH:mm:ss")}
                  <Text type="secondary" style={{ marginLeft: 8 }}>({dayjs(apDetail.last_seen).fromNow()})</Text>
                </Descriptions.Item>
                {detectedBy.length > 0 && (
                  <Descriptions.Item label="Detected by devices" span="filled">
                    <Space wrap>
                      {detectedBy.map((id, i) => (
                        <Tag key={id} color="blue" style={{ borderLeft: `4px solid ${sc.series(i)}` }}>
                          {getDeviceName(id)}
                        </Tag>
                      ))}
                    </Space>
                  </Descriptions.Item>
                )}
              </Descriptions>
            </Card>

            <Card title="Traffic Statistics" style={{ marginTop: 16 }}>
              <Row gutter={[16, 16]}>
                <Col xs={24} sm={12} md={6}>
                  <Statistic title="Beacon Frames" value={apDetail.beacon_count} />
                </Col>
                <Col xs={24} sm={12} md={6}>
                  <Statistic title="Data Packets" value={apDetail.data_packets} />
                </Col>
                <Col xs={24} sm={12} md={6}>
                  <Statistic title="Management Packets" value={apDetail.management_packets} />
                </Col>
                <Col xs={24} sm={12} md={6}>
                  <Statistic title="Control Packets" value={apDetail.control_packets} />
                </Col>
              </Row>
            </Card>
          </>) },
          { key: "signal", label: "Signal Analysis", children: (<>
            <Card title="Signal Strength Over Time">
              <ResponsiveContainer width="100%" height={300}>
                {/* Right margin leaves room for the threshold labels, which are
                    the only carrier of the quality bands' meaning. */}
                <LineChart data={signalChartData} margin={{ top: 8, right: 72, left: 8, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" />
                  {/* [F2] Quality bands in neutral ink — the lines below are
                      coloured per device, so status hues here would collide.
                      The text labels carry the meaning. */}
                  <ReferenceArea y1={-80} y2={-100} fill={sc.token.colorFillSecondary} fillOpacity={1} />
                  {SIGNAL_THRESHOLDS.map(th => (
                    <ReferenceLine
                      key={th.dbm}
                      y={th.dbm}
                      stroke={sc.token.colorTextQuaternary}
                      strokeDasharray="4 4"
                      label={{ value: th.label, position: "right", fill: sc.token.colorTextSecondary, fontSize: 11 }}
                    />
                  ))}
                  <XAxis dataKey="time" />
                  <YAxis domain={[-100, -30]} unit=" dBm" width={72} />
                  <Tooltip formatter={(value: any, name: string | undefined) => [`${value} dBm`, name ?? ""]} />
                  <Legend />
                  {signalDeviceIds.map((deviceId, i) => (
                    <Line
                      key={deviceId}
                      type="monotone"
                      dataKey={`signal_${deviceId}`}
                      stroke={sc.series(i)}
                      name={getDeviceName(deviceId)}
                      strokeWidth={2}
                      dot={{ r: 3 }}
                      connectNulls
                    />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            </Card>

            <Card
              title={
                <Space style={{ width: "100%", justifyContent: "space-between" }}>
                  <span>
                    <EnvironmentOutlined /> Signal Strength Heatmap
                  </span>
                  {heatmapData.length > 0 && (
                    <Radio.Group
                      value={mapViewMode}
                      onChange={(e) => setMapViewMode(e.target.value)}
                      size="small"
                    >
                      <Radio.Button value="geo">Geographic Map</Radio.Button>
                      <Radio.Button value="scatter">Scatter Plot</Radio.Button>
                    </Radio.Group>
                  )}
                </Space>
              }
              style={{ marginTop: 16 }}
            >
              {heatmapData.length > 0 ? (
                <>
                  <Alert
                    title={mapViewMode === "geo" ? "Geographic Signal Map" : "Signal Scatter Plot"}
                    description={
                      mapViewMode === "geo"
                        ? "Interactive map showing signal measurements at GPS coordinates. Circles are colored by capture device. Click markers for details."
                        : "Each point represents a signal measurement at a specific location. Points are colored by capture device."
                    }
                    type="info"
                    showIcon
                    style={{ marginBottom: 16 }}
                  />

                  {mapViewMode === "geo" ? (
                    <div style={{ height: 500, width: "100%", position: "relative", zIndex: 1 }}>
                      <MapContainer
                        center={[heatmapData[0].lat, heatmapData[0].lng]}
                        zoom={16}
                        style={{ height: "100%", width: "100%", borderRadius: "8px" }}
                        scrollWheelZoom={true}
                      >
                        <MapCenterControl center={[heatmapData[0].lat, heatmapData[0].lng]} />
                        <TileLayer
                          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                        />

                        {heatmapData.map((point, index) => {
                          const colorIndex = signalDeviceIds.indexOf(point.deviceId);
                          const color = sc.series(colorIndex >= 0 ? colorIndex : 0);
                          return (
                            <Circle
                              key={`circle-${index}`}
                              center={[point.lat, point.lng]}
                              radius={getCircleRadius(point.signal)}
                              pathOptions={{
                                color,
                                fillColor: color,
                                fillOpacity: 0.3,
                                weight: 2,
                              }}
                            />
                          );
                        })}

                        {heatmapData.map((point, index) => (
                          <Marker
                            key={`marker-${index}`}
                            position={[point.lat, point.lng]}
                          >
                            <Popup>
                              <div style={{ minWidth: 200 }}>
                                <strong style={{ fontSize: 16 }}>{apDetail.ssid || "Hidden Network"}</strong>
                                <Divider style={{ margin: "8px 0" }} />
                                <p style={{ margin: "4px 0" }}>
                                  <strong>Signal:</strong>{" "}
                                  <Tag color={getSignalColor(point.signal)}>
                                    {point.signal} dBm
                                  </Tag>
                                </p>
                                <p style={{ margin: "4px 0" }}>
                                  <strong>Device:</strong> {getDeviceName(point.deviceId)}
                                </p>
                                <p style={{ margin: "4px 0" }}>
                                  <strong>Latitude:</strong> {point.lat.toFixed(6)}
                                </p>
                                <p style={{ margin: "4px 0" }}>
                                  <strong>Longitude:</strong> {point.lng.toFixed(6)}
                                </p>
                                <p style={{ margin: "4px 0", fontSize: 11, opacity: 0.65 }}>
                                  Measurement {index + 1} of {heatmapData.length}
                                </p>
                              </div>
                            </Popup>
                          </Marker>
                        ))}
                      </MapContainer>
                    </div>
                  ) : (
                    <ResponsiveContainer width="100%" height={400}>
                      <ScatterChart>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis type="number" dataKey="lng" name="Longitude" />
                        <YAxis type="number" dataKey="lat" name="Latitude" />
                        <ZAxis type="number" dataKey="size" range={[50, 400]} name="Signal" />
                        <Tooltip
                          cursor={{ strokeDasharray: "3 3" }}
                          content={({ active, payload }) => {
                            if (active && payload && payload.length) {
                              const data = payload[0].payload;
                              return (
                                <div style={{ backgroundColor: sc.token.colorBgElevated, color: sc.token.colorText, padding: 10, border: `1px solid ${sc.token.colorBorder}`, borderRadius: sc.token.borderRadiusSM }}>
                                  <p><strong>Signal:</strong> {data.signal} dBm</p>
                                  <p><strong>Device:</strong> {getDeviceName(data.deviceId)}</p>
                                  <p><strong>Lat:</strong> {data.lat}</p>
                                  <p><strong>Lng:</strong> {data.lng}</p>
                                </div>
                              );
                            }
                            return null;
                          }}
                        />
                        <Legend />
                        {signalDeviceIds.map((deviceId, i) => {
                          const deviceData = heatmapData.filter(p => p.deviceId === deviceId);
                          if (deviceData.length === 0) return null;
                          return (
                            <Scatter
                              key={deviceId}
                              name={getDeviceName(deviceId)}
                              data={deviceData}
                              fill={sc.series(i)}
                              fillOpacity={0.6}
                            />
                          );
                        })}
                      </ScatterChart>
                    </ResponsiveContainer>
                  )}
                </>
              ) : (
                <div style={{ height: 300, width: "100%", position: "relative", zIndex: 1 }}>
                  <MapContainer
                    center={[45.4642, 9.1900]}
                    zoom={3}
                    style={{ height: "100%", width: "100%", borderRadius: "8px" }}
                    scrollWheelZoom={false}
                    dragging={false}
                    zoomControl={false}
                  >
                    <TileLayer
                      attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                      url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                    />
                  </MapContainer>
                  <div style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    right: 0,
                    bottom: 0,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    zIndex: 1000,
                    pointerEvents: "none",
                  }}>
                    <div style={{
                      background: sc.token.colorBgElevated,
                      borderRadius: 8,
                      padding: "16px 32px",
                      textAlign: "center",
                      boxShadow: sc.token.boxShadowSecondary,
                    }}>
                      <EnvironmentOutlined style={{ fontSize: 32, color: sc.token.colorTextQuaternary, display: "block", marginBottom: 8 }} />
                      <Text type="secondary" style={{ fontSize: 14 }}>
                        No GPS data available for this access point.
                      </Text>
                      <br />
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        GPS coordinates are recorded when a capture device with location services is used.
                      </Text>
                    </div>
                  </div>
                </div>
              )}
            </Card>
          </>) },
          { key: "alerts", label: (
            <span>
              Rogue Alerts {relatedAlerts.length > 0 && (
                <Tag color="red" style={{ marginLeft: 4 }}>{relatedAlerts.length}</Tag>
              )}
            </span>
          ), children: (<>
            <Card
              title={`Rogue Alerts for ${apDetail.bssid}`}
              extra={
                <Button size="small" icon={<ReloadOutlined />} onClick={loadRelatedAlerts} loading={alertsLoading}>
                  Refresh
                </Button>
              }
            >
              <Table
                dataSource={relatedAlerts}
                rowKey="id"
                loading={alertsLoading}
                pagination={{ pageSize: 10 }}
                locale={{
                  emptyText: (
                    <Empty
                      image={Empty.PRESENTED_IMAGE_SIMPLE}
                      description="No rogue-detection alerts recorded for this AP"
                    />
                  ),
                }}
                onRow={(record) => ({
                  style: { cursor: "pointer" },
                  onClick: () => navigate(`/defense/alerts/${record.id}`),
                })}
                columns={[
                  {
                    title: "Severity",
                    dataIndex: "severity",
                    key: "severity",
                    width: 110,
                    render: (sev: Severity) => (
                      <Tag color={toneTagColor(severityTone(sev))} icon={<SeverityIcon severity={sev} />}>
                        {sev.toUpperCase()}
                      </Tag>
                    ),
                    sorter: (a: RogueAlert, b: RogueAlert) => a.severity.localeCompare(b.severity),
                  },
                  {
                    title: "Type",
                    dataIndex: "alert_type",
                    key: "alert_type",
                    render: (t: AlertType) => ALERT_TYPE_LABEL[t] || t,
                  },
                  {
                    title: "SSID",
                    dataIndex: "ssid",
                    key: "ssid",
                    render: (s: string) => s || <Text type="secondary">—</Text>,
                  },
                  {
                    title: "Details",
                    dataIndex: "details",
                    key: "details",
                    ellipsis: true,
                    render: (d: string) => <Text type="secondary" style={{ fontSize: 12 }}>{d}</Text>,
                  },
                  {
                    title: "When",
                    dataIndex: "timestamp",
                    key: "timestamp",
                    width: 140,
                    render: (t: string) => <RelativeTime value={t} />,
                    sorter: (a: RogueAlert, b: RogueAlert) =>
                      new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
                  },
                  {
                    title: "Status",
                    dataIndex: "dismissed",
                    key: "dismissed",
                    width: 110,
                    render: (d: boolean) =>
                      d ? <Tag color="default">Dismissed</Tag> : <Tag color="orange">Active</Tag>,
                  },
                ]}
              />
            </Card>
          </>) },
          // [W5] This AP's captured handshakes (shared cached list, filtered).
          { key: "handshakes", label: (
            <span>
              Handshakes {apHandshakes.length > 0 && <Tag color="green" style={{ marginLeft: 4 }}>{apHandshakes.length}</Tag>}
            </span>
          ), children: (
            <Card
              title={`Handshakes captured from ${apDetail.bssid}`}
              extra={<Button size="small" onClick={() => navigate(handshakesForApLink(apDetail.bssid))}>Open in Handshakes</Button>}
            >
              <Table
                dataSource={apHandshakes}
                rowKey="id"
                pagination={{ pageSize: 10 }}
                locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No handshake from this AP yet. Use ⋯ › Watch for handshakes on the Access Points list to listen on its channel." /> }}
                columns={[
                  { title: "Client", dataIndex: "client_mac", key: "client", render: (m: string) => <Text code>{m}</Text> },
                  { title: "Capture", dataIndex: "capture_type", key: "capture", render: (t: string) => <Tag color={t === "full" ? "green" : "orange"}>{t}</Tag> },
                  { title: "MIC", dataIndex: "mic", key: "mic" },
                  { title: "Device", key: "device", render: (_: unknown, h: Handshake) => <DevicesTag ids={h._device_id !== undefined ? [h._device_id] : []} /> },
                  { title: "Captured", dataIndex: "timestamp", key: "ts", render: (t: string) => <RelativeTime value={t} /> },
                ]}
              />
            </Card>
          ) },
          { key: "clients", label: "Connected Clients", children: (<>
            <Card title={`Connected Clients (${apDetail.connected_clients.length})`}>
              <Table
                dataSource={apDetail.connected_clients}
                columns={clientColumns}
                rowKey="mac_address"
                pagination={{
                  pageSize: 10,
                  showTotal: (total) => `Total ${total} clients`,
                }}
                locale={{
                  emptyText: (
                    <Empty
                      image={Empty.PRESENTED_IMAGE_SIMPLE}
                      description="No clients currently connected to this access point"
                    />
                  ),
                }}
              />
            </Card>
          </>) },
          { key: "capabilities", label: "Capabilities", children: (<>
            <Card title="Basic Capabilities">
              {apDetail.capabilities.length > 0 ? (
                <Space wrap>
                  {apDetail.capabilities.map((cap) => (
                    <Tag key={cap} color="blue">{cap}</Tag>
                  ))}
                </Space>
              ) : (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No basic capabilities reported by this AP" />
              )}
            </Card>

            <Card title="Extended Capabilities" style={{ marginTop: 16 }}>
              {apDetail.extended_capabilities.length > 0 ? (
                <Space wrap>
                  {apDetail.extended_capabilities.map((cap) => (
                    <Tag key={cap} color="cyan">{cap}</Tag>
                  ))}
                </Space>
              ) : (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No extended capabilities reported by this AP" />
              )}
            </Card>

            {apDetail.ht_capabilities && apDetail.ht_capabilities.length > 0 && (
              <Card title="HT (802.11n) Capabilities" style={{ marginTop: 16 }}>
                <Space wrap>
                  {apDetail.ht_capabilities.map((cap) => (
                    <Tag key={cap} color="green">{cap}</Tag>
                  ))}
                </Space>
              </Card>
            )}

            {apDetail.vht_capabilities && apDetail.vht_capabilities.length > 0 && (
              <Card title="VHT (802.11ac) Capabilities" style={{ marginTop: 16 }}>
                <Space wrap>
                  {apDetail.vht_capabilities.map((cap) => (
                    <Tag key={cap} color="purple">{cap}</Tag>
                  ))}
                </Space>
              </Card>
            )}

            {apDetail.he_capabilities && apDetail.he_capabilities.length > 0 && (
              <Card title="HE (802.11ax/WiFi 6) Capabilities" style={{ marginTop: 16 }}>
                <Space wrap>
                  {apDetail.he_capabilities.map((cap) => (
                    <Tag key={cap} color="magenta">{cap}</Tag>
                  ))}
                </Space>
              </Card>
            )}

            <Card title="Supported Rates" style={{ marginTop: 16 }}>
              {apDetail.supported_rates.length > 0 ? (
                <Space wrap>
                  {apDetail.supported_rates.map((rate) => (
                    <Tag key={rate}>{rate}</Tag>
                  ))}
                </Space>
              ) : (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No supported rates reported by this AP" />
              )}
            </Card>
          </>) },
        ]} />
    </PageContainer>
  );
};
