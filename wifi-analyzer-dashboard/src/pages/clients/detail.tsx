import { getErrorMessage, isFormValidationError } from "../../utils/errors";
import React, { useState, useEffect } from "react";
import { useGetIdentity } from "@refinedev/core";
import { useParams, useNavigate, useLocation } from "react-router-dom";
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
  Radio,
  Alert,
  Modal,
  Form,
  Select,
  Tooltip as AntTooltip,
} from "antd";
import {
  ReloadOutlined,
  UserOutlined,
  WifiOutlined,
  SignalFilled,
  EnvironmentOutlined,
  LockOutlined,
  EyeInvisibleOutlined,
  RadarChartOutlined,
  DisconnectOutlined,
} from "@ant-design/icons";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from "recharts";
import { MapContainer, TileLayer, Marker, Popup, Polyline, useMap } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import "../../utils/leaflet";
import dayjs from "dayjs";
import { fetchClientDetail, fetchDeviceInfoById } from "../../services/apiService";
import { startDeauthAttack } from "../../services/attackApi";
import { AuthUser } from "../../services/authProvider";
import { ClientDetail, ClientDetailResponse, AssociatedAP } from "../../types/probe";
import { getSignalColor, formatBytes, formatDuration } from "../../utils/formatters";
import { DeviceInfo } from "../../types/device";
import { useSemanticColors } from "../../theme/semantic";
import { PageContainer, PageHeader } from "../../components/layout/PageContainer";
import { DetailLoadError } from "../../components/DetailLoadError";
import { NO_DEVICES, useDevices } from "../../hooks/queries";

const { Text } = Typography;
const { Option } = Select;


const MapCenterControl: React.FC<{ center: [number, number] }> = ({ center }) => {
  const map = useMap();
  useEffect(() => {
    map.setView(center, map.getZoom());
  }, [center, map]);
  return null;
};

export const ClientDetailPage: React.FC = () => {
  const sc = useSemanticColors();
  const { clientMac } = useParams<{ clientMac: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const fromAp = (location.state as { fromAp?: { bssid?: string; ssid?: string } } | null)?.fromAp;
  const routeDeviceId: number | undefined = (location.state as any)?.deviceId;
  const { data: user } = useGetIdentity<AuthUser>();
  const [loading, setLoading] = useState(false);
  // [U2] Last load failure; shown as an error state when there's no data yet.
  const [loadError, setLoadError] = useState<unknown>(null);
  const [clientDetail, setClientDetail] = useState<ClientDetail | null>(null);
  const [bestDeviceId, setBestDeviceId] = useState<number | undefined>(undefined);
  // [F5] Shared device list.
  const { data: allDevices = NO_DEVICES } = useDevices();
  const [detectedBy, setDetectedBy] = useState<number[]>([]);
  const [mapViewMode, setMapViewMode] = useState<"path" | "chart">("path");
  const [deviceInfo, setDeviceInfo] = useState<DeviceInfo | null>(null);
  // The sensor that would run the deauth failed to answer its info request. [U2]
  const [deviceUnreachable, setDeviceUnreachable] = useState(false);
  const [deauthModalVisible, setDeauthModalVisible] = useState(false);
  const [deauthLoading, setDeauthLoading] = useState(false);
  const [deauthForm] = Form.useForm();

  const loadClientDetail = async () => {
    if (!user || !clientMac) {
      message.error("User not authenticated or client MAC missing");
      return;
    }

    setLoading(true);
    try {
      const response: ClientDetailResponse = await fetchClientDetail(clientMac, routeDeviceId);
      setClientDetail(response.client);
      setDetectedBy(response._detected_by ?? []);
      setLoadError(null);
      const devId = response._best_device_id;
      setBestDeviceId(devId);
      if (devId) {
        fetchDeviceInfoById(devId)
          .then(info => { setDeviceInfo(info); setDeviceUnreachable(false); })
          // Interface list isn't needed to view the client, but it is needed to deauth.
          .catch(() => setDeviceUnreachable(true));
      }
    } catch (error) {
      setLoadError(error);
      // A failed refresh keeps the data already on screen; say so in a toast.
      if (clientDetail) message.error(getErrorMessage(error) || "Failed to refresh client details");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadClientDetail();
  }, [user, clientMac]);

  const getDeviceName = (deviceId: number) => {
    const dev = allDevices.find(d => d.id === deviceId);
    return dev ? dev.name : `Device #${deviceId}`;
  };

  const getMonitorInterfaces = () => {
    if (!deviceInfo) return [];
    return deviceInfo.interfaces.filter(i => i.mode === 'monitor').map(i => i.name);
  };

  const handleDeauthClick = () => {
    if (!clientDetail?.associated_aps || clientDetail.associated_aps.length === 0) {
      message.warning('Client is not associated with any AP');
      return;
    }
    setDeauthModalVisible(true);
  };

  const handleDeauthAttack = async () => {
    if (!user || !clientDetail) return;

    try {
      await deauthForm.validateFields();
      const values = deauthForm.getFieldsValue();

      setDeauthLoading(true);

      const associatedBssid = clientDetail.associated_aps && clientDetail.associated_aps.length > 0
        ? clientDetail.associated_aps[0].bssid
        : '';

      const params = {
        interface: values.interface,
        bssid: associatedBssid,
        client_mac: clientDetail.client_mac,
        count: 0,
        reason: 7,
        device_id: bestDeviceId,
      };

      const response = await startDeauthAttack(params);

      if (response && response.success === false) {
        message.error(response.message || 'Failed to start deauthentication attack');
      } else {
        message.success('Deauthentication attack started');
        setDeauthModalVisible(false);
        deauthForm.resetFields();
      }
    } catch (error: unknown) {
      if (isFormValidationError(error)) {
        message.error('Please select an interface');
      } else {
        message.error(`Failed to start attack: ${getErrorMessage(error)}`);
      }
    } finally {
      setDeauthLoading(false);
    }
  };

  const apColumns = [
    {
      title: "Access Point",
      dataIndex: "ssid",
      key: "ssid",
      render: (text: string, record: AssociatedAP) => (
        <Space orientation="vertical" size="small">
          <Text strong><WifiOutlined /> {text}</Text>
          <Text code style={{ fontSize: 11 }}>{record.bssid}</Text>
        </Space>
      ),
    },
    {
      title: "Connections",
      dataIndex: "connection_count",
      key: "connection_count",
      sorter: (a: AssociatedAP, b: AssociatedAP) => b.connection_count - a.connection_count,
    },
    {
      title: "Total Time",
      dataIndex: "total_duration",
      key: "total_duration",
      render: (duration: number) => formatDuration(duration),
    },
    {
      title: "Avg Signal",
      dataIndex: "avg_signal_strength",
      key: "avg_signal_strength",
      render: (signal: number) => (
        <Tag color={getSignalColor(signal)}>{signal} dBm</Tag>
      ),
    },
    {
      title: "TX / RX",
      key: "data",
      render: (_: any, record: AssociatedAP) => (
        <Space orientation="vertical" size="small">
          <Text style={{ fontSize: 11 }}>↑ {formatBytes(record.data_transmitted)}</Text>
          <Text style={{ fontSize: 11 }}>↓ {formatBytes(record.data_received)}</Text>
        </Space>
      ),
    },
    {
      title: "Last Seen",
      dataIndex: "last_seen",
      key: "last_seen",
      render: (time: string) => dayjs(time).fromNow(),
    },
  ];

  if (!clientDetail) {
    if (loadError && !loading) {
      return (
        <DetailLoadError
          entity="client"
          id={clientMac ?? ""}
          icon={<UserOutlined />}
          error={loadError}
          onRetry={loadClientDetail}
          back={{ label: "Clients", onClick: () => navigate("/clients") }}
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
  const signalByDevice = new Map<number, typeof clientDetail.signal_history>();
  for (const m of clientDetail.signal_history) {
    const id = m._device_id ?? 0;
    if (!signalByDevice.has(id)) signalByDevice.set(id, []);
    signalByDevice.get(id)!.push(m);
  }
  const signalDeviceIds = [...signalByDevice.keys()];

  // Build unified time series keyed by timestamp so the X-axis shows real time.
  const chartDataMap = new Map<string, Record<string, any>>();
  for (const [deviceId, measurements] of signalByDevice) {
    for (const m of measurements) {
      const time = dayjs(m.timestamp).format("HH:mm:ss");
      if (!chartDataMap.has(time)) chartDataMap.set(time, { time });
      chartDataMap.get(time)![`signal_${deviceId}`] = m.signal_strength;
    }
  }
  const signalChartData = [...chartDataMap.values()].sort((a, b) => a.time.localeCompare(b.time));

  // Group location data by device for per-device path rendering
  const locationByDevice = new Map<number, typeof clientDetail.signal_history[0][]>();
  for (const m of clientDetail.signal_history) {
    if (!m.latitude || !m.longitude) continue;
    const id = m._device_id ?? 0;
    if (!locationByDevice.has(id)) locationByDevice.set(id, []);
    locationByDevice.get(id)!.push(m);
  }
  const locationDeviceIds = [...locationByDevice.keys()];
  const hasLocationData = locationByDevice.size > 0;
  const firstLocationPoint = hasLocationData ? [...locationByDevice.values()][0][0] : null;

  return (
    <PageContainer>
        <PageHeader
          // [W5] Came from an AP's client list: Access points › AP › client.
          breadcrumb={fromAp?.bssid
            ? [
                { title: "Access points", to: "/access-points" },
                { title: fromAp.ssid || fromAp.bssid, to: `/access-points/${encodeURIComponent(fromAp.bssid)}` },
                { title: clientDetail.client_mac },
              ]
            : [{ title: "Clients", to: "/clients" }, { title: clientDetail.client_mac }]}
          icon={<UserOutlined />}
          title="Client Device"
          subtitle={<>
            <Text code style={{ fontSize: 16 }}>{clientDetail.client_mac}</Text>
            {clientDetail.randomized_mac && (
              <Tag color="orange" icon={<EyeInvisibleOutlined />} style={{ marginLeft: 8 }}>Randomized MAC</Tag>
            )}
          </>}
          extra={
            <Button
              type="primary"
              icon={<ReloadOutlined />}
              onClick={loadClientDetail}
              loading={loading}
            >
              Refresh
            </Button>
          }
        />

        <Tabs defaultActiveKey="overview" items={[
          { key: "overview", label: "Overview", children: (<>
            <Row gutter={[16, 16]}>
              <Col xs={24} sm={12} md={6}>
                <Card>
                  <Statistic
                    title="Total Probes"
                    value={clientDetail.total_probes}
                    prefix={<RadarChartOutlined />}
                  />
                </Card>
              </Col>
              <Col xs={24} sm={12} md={6}>
                <Card>
                  <Statistic
                    title="Networks Searched"
                    value={clientDetail.unique_ssids}
                    prefix={<WifiOutlined />}
                  />
                </Card>
              </Col>
              <Col xs={24} sm={12} md={6}>
                <Card>
                  <Statistic
                    title="Avg Signal"
                    value={clientDetail.avg_signal_strength}
                    suffix="dBm"
                    prefix={<SignalFilled />}
                    styles={{ content: { color: sc.signal(clientDetail.avg_signal_strength) } }}
                  />
                </Card>
              </Col>
              <Col xs={24} sm={12} md={6}>
                <Card>
                  <Statistic
                    title="Roaming Events"
                    value={clientDetail.roaming_count}
                    prefix={<EnvironmentOutlined />}
                  />
                </Card>
              </Col>
            </Row>

            <Card
              title="Basic Information"
              style={{ marginTop: 16 }}
              extra={
                <AntTooltip
                  title={
                    deviceUnreachable
                      ? `${bestDeviceId !== undefined ? getDeviceName(bestDeviceId) : "Device"} is unreachable — check that the agent is running`
                      : !clientDetail.associated_aps || clientDetail.associated_aps.length === 0
                        ? "Client is not associated with any AP"
                        : ""
                  }
                >
                  <Button
                    type="primary"
                    danger
                    icon={<DisconnectOutlined />}
                    onClick={handleDeauthClick}
                    disabled={
                      deviceUnreachable ||
                      !clientDetail.associated_aps ||
                      clientDetail.associated_aps.length === 0
                    }
                    size="small"
                  >
                    Deauth Attack
                  </Button>
                </AntTooltip>
              }
            >
              <Descriptions bordered column={{ xs: 1, sm: 2, md: 3 }}>
                <Descriptions.Item label="MAC Address">
                  <Text code>{clientDetail.client_mac}</Text>
                </Descriptions.Item>
                <Descriptions.Item label="Manufacturer">
                  {clientDetail.device_fingerprint.manufacturer}
                </Descriptions.Item>
                <Descriptions.Item label="Randomized MAC">
                  <Tag color={clientDetail.randomized_mac ? "orange" : "green"}>
                    {clientDetail.randomized_mac ? "Yes" : "No"}
                  </Tag>
                </Descriptions.Item>
                <Descriptions.Item label="Power Save Mode">
                  <Tag color={clientDetail.power_save_mode ? "blue" : "default"}>
                    {clientDetail.power_save_mode ? "Enabled" : "Disabled"}
                  </Tag>
                </Descriptions.Item>
                <Descriptions.Item label="First Seen">
                  {dayjs(clientDetail.first_seen).format("YYYY-MM-DD HH:mm:ss")}
                </Descriptions.Item>
                <Descriptions.Item label="Last Seen">
                  {dayjs(clientDetail.last_seen).fromNow()}
                </Descriptions.Item>
                <Descriptions.Item label="Last Connected AP" span="filled">
                  {clientDetail.last_connected_ap || "N/A"}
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

            <Card title="Probe Request Statistics" style={{ marginTop: 16 }}>
              <Row gutter={[16, 16]}>
                <Col xs={24} sm={8}>
                  <Statistic title="Total Probes" value={clientDetail.total_probes} />
                </Col>
                <Col xs={24} sm={8}>
                  <Statistic title="Directed Probes" value={clientDetail.directed_probes} />
                </Col>
                <Col xs={24} sm={8}>
                  <Statistic title="Broadcast Probes" value={clientDetail.broadcast_probes} />
                </Col>
              </Row>
            </Card>

            <Card title="Traffic Statistics" style={{ marginTop: 16 }}>
              <Row gutter={[16, 16]}>
                <Col xs={24} sm={12} md={6}>
                  <Statistic
                    title="Packets Sent"
                    value={clientDetail.total_packets_sent.toLocaleString()}
                  />
                </Col>
                <Col xs={24} sm={12} md={6}>
                  <Statistic
                    title="Packets Received"
                    value={clientDetail.total_packets_received.toLocaleString()}
                  />
                </Col>
                <Col xs={24} sm={12} md={6}>
                  <Statistic
                    title="Data Transmitted"
                    value={formatBytes(clientDetail.total_data_transmitted)}
                  />
                </Col>
                <Col xs={24} sm={12} md={6}>
                  <Statistic
                    title="Data Received"
                    value={formatBytes(clientDetail.total_data_received)}
                  />
                </Col>
              </Row>
              {clientDetail.average_session_duration > 0 && (
                <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
                  <Col xs={24} sm={12} md={6}>
                    <Statistic
                      title="Avg Session Duration"
                      value={formatDuration(clientDetail.average_session_duration)}
                    />
                  </Col>
                </Row>
              )}
            </Card>
          </>) },
          { key: "activity", label: "Activity & Movement", children: (<>
            <Card title="Signal Strength Over Time">
              <ResponsiveContainer width="100%" height={300}>
                <LineChart data={signalChartData}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="time" />
                  <YAxis domain={[-100, -30]} unit=" dBm" />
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

            {hasLocationData && firstLocationPoint && (
              <Card
                title={
                  <Space style={{ width: "100%", justifyContent: "space-between" }}>
                    <span>
                      <EnvironmentOutlined /> Client Movement Tracking
                    </span>
                    <Radio.Group
                      value={mapViewMode}
                      onChange={(e) => setMapViewMode(e.target.value)}
                      size="small"
                    >
                      <Radio.Button value="path">Movement Path</Radio.Button>
                      <Radio.Button value="chart">Activity Chart</Radio.Button>
                    </Radio.Group>
                  </Space>
                }
                style={{ marginTop: 16 }}
              >
                {mapViewMode === "path" ? (
                  <>
                    <Alert
                      title="Client Movement Map"
                      description="Shows the physical movement path of the client device based on GPS coordinates. Each capture device is shown in a different color."
                      type="info"
                      showIcon
                      style={{ marginBottom: 16 }}
                    />
                    <div style={{ height: 500, width: "100%", position: "relative", zIndex: 1 }}>
                      <MapContainer
                        center={[firstLocationPoint.latitude!, firstLocationPoint.longitude!]}
                        zoom={16}
                        style={{ height: "100%", width: "100%", borderRadius: "8px" }}
                        scrollWheelZoom={true}
                      >
                        <MapCenterControl center={[firstLocationPoint.latitude!, firstLocationPoint.longitude!]} />
                        <TileLayer
                          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                        />

                        {[...locationByDevice.entries()].map(([deviceId, points], i) => {
                          const color = sc.series(i);
                          const coords: [number, number][] = points.map(p => [p.latitude!, p.longitude!]);
                          return (
                            <React.Fragment key={deviceId}>
                              <Polyline
                                positions={coords}
                                pathOptions={{ color, weight: 3, opacity: 0.7 }}
                              />
                              {points.map((point, j) => (
                                <Marker
                                  key={`${deviceId}-${j}`}
                                  position={[point.latitude!, point.longitude!]}
                                >
                                  <Popup>
                                    <div style={{ minWidth: 200 }}>
                                      <strong style={{ fontSize: 16 }}>
                                        {j === 0 ? "Start" : j === points.length - 1 ? "Latest" : `Point ${j + 1}`}
                                      </strong>
                                      <Divider style={{ margin: "8px 0" }} />
                                      <p style={{ margin: "4px 0" }}>
                                        <strong>Device:</strong>{" "}
                                        <span style={{ color }}>{getDeviceName(deviceId)}</span>
                                      </p>
                                      <p style={{ margin: "4px 0" }}>
                                        <strong>Time:</strong> {dayjs(point.timestamp).format("HH:mm:ss")}
                                      </p>
                                      <p style={{ margin: "4px 0" }}>
                                        <strong>Signal:</strong>{" "}
                                        <Tag color={getSignalColor(point.signal_strength)}>
                                          {point.signal_strength} dBm
                                        </Tag>
                                      </p>
                                      {point.ssid && (
                                        <p style={{ margin: "4px 0" }}>
                                          <strong>Near:</strong> {point.ssid}
                                        </p>
                                      )}
                                      <p style={{ margin: "4px 0" }}>
                                        <strong>Lat:</strong> {point.latitude?.toFixed(6)}
                                      </p>
                                      <p style={{ margin: "4px 0" }}>
                                        <strong>Lng:</strong> {point.longitude?.toFixed(6)}
                                      </p>
                                    </div>
                                  </Popup>
                                </Marker>
                              ))}
                            </React.Fragment>
                          );
                        })}
                      </MapContainer>
                    </div>

                    {locationDeviceIds.length > 1 && (
                      <Space wrap style={{ marginTop: 8 }}>
                        <Text type="secondary">Legend:</Text>
                        {locationDeviceIds.map((deviceId, i) => (
                          <Space key={deviceId} size={4}>
                            <span style={{
                              display: 'inline-block',
                              width: 12,
                              height: 12,
                              borderRadius: '50%',
                              backgroundColor: sc.series(i),
                            }} />
                            <Text>{getDeviceName(deviceId)}</Text>
                          </Space>
                        ))}
                      </Space>
                    )}
                  </>
                ) : (
                  <Alert
                    title="Activity Chart Not Available"
                    description="Activity chart data is not available for this client."
                    type="info"
                    showIcon
                  />
                )}
              </Card>
            )}
          </>) },
          { key: "aps", label: "Associated APs", children: (<>
            <Card title={`Connected Access Points (${clientDetail.associated_aps.length})`}>
              <Alert
                title="Connection History"
                description="This client has connected to the following access points. Data shows connection patterns, duration, and traffic statistics."
                type="info"
                showIcon
                style={{ marginBottom: 16 }}
              />
              <Table
                dataSource={clientDetail.associated_aps}
                columns={apColumns}
                rowKey="bssid"
                pagination={{
                  pageSize: 10,
                  showTotal: (total) => `Total ${total} access points`,
                }}
              />
            </Card>

            <Card title="Searched Networks (SSIDs)" style={{ marginTop: 16 }}>
              <Space wrap>
                {clientDetail.ssids_searched.map((ssid) => (
                  <Tag key={ssid} color="blue" style={{ marginBottom: 8 }}>
                    <WifiOutlined /> {ssid}
                  </Tag>
                ))}
              </Space>
            </Card>
          </>) },
          { key: "fingerprint", label: "Device Fingerprint", children: (<>
            <Card title="Device Information">
              <Descriptions bordered column={{ xs: 1, sm: 2 }}>
                <Descriptions.Item label="Manufacturer">
                  {clientDetail.device_fingerprint.manufacturer}
                </Descriptions.Item>
              </Descriptions>
            </Card>

            <Card title="Privacy Features" style={{ marginTop: 16 }}>
              <Space wrap>
                {clientDetail.privacy_features.map((feature) => (
                  <Tag key={feature} color="green">
                    <LockOutlined /> {feature}
                  </Tag>
                ))}
              </Space>
            </Card>

            <Card title="Capabilities" style={{ marginTop: 16 }}>
              <Space wrap>
                {clientDetail.capabilities.map((cap) => (
                  <Tag key={cap} color="blue">{cap}</Tag>
                ))}
              </Space>
            </Card>

            <Card title="Supported Rates" style={{ marginTop: 16 }}>
              <Space wrap>
                {clientDetail.supported_rates.map((rate) => (
                  <Tag key={rate}>{rate}</Tag>
                ))}
              </Space>
            </Card>
          </>) },
        ]} />

      {/* Deauth Attack Modal */}
      <Modal
        title="Launch Deauthentication Attack"
        open={deauthModalVisible}
        onOk={handleDeauthAttack}
        onCancel={() => {
          setDeauthModalVisible(false);
          deauthForm.resetFields();
        }}
        confirmLoading={deauthLoading}
        okText="Start Attack"
        okButtonProps={{ danger: true }}
      >
        <Alert
          title="Attack Configuration"
          description={
            <>
              <Text strong>Target AP:</Text> {clientDetail?.associated_aps?.[0]?.bssid || 'N/A'}<br />
              <Text strong>Target Client:</Text> {clientDetail?.client_mac}<br />
              <Text strong>Packet Count:</Text> 0 (Continuous)<br />
              <Text strong>Reason Code:</Text> 7
            </>
          }
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
        />
        <Form form={deauthForm} layout="vertical">
          <Form.Item
            name="interface"
            label="Monitor Interface"
            rules={[{ required: true, message: 'Please select a monitor interface' }]}
          >
            <Select placeholder="Select monitor interface">
              {getMonitorInterfaces().map(iface => (
                <Option key={iface} value={iface}>{iface}</Option>
              ))}
            </Select>
          </Form.Item>
        </Form>
      </Modal>
    </PageContainer>
  );
};
