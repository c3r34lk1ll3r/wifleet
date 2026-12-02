import React, { useState, useEffect } from "react";
import { useGetIdentity } from "@refinedev/core";
import {
  Card,
  Table,
  Typography,
  message,
  Button,
  Space,
  Tag,
  Spin,
  Statistic,
  Row,
  Col,
  Badge,
  Tooltip,
  Popconfirm,
} from "antd";
import {
  ReloadOutlined,
  SafetyOutlined,
  LockOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  CloseCircleOutlined,
  DownloadOutlined,
  DeleteOutlined,
  WifiOutlined,
  UserOutlined
} from "@ant-design/icons";
import { fetchHandshakes, downloadHandshake, deleteHandshake } from "../../services/apiService";
import { AuthUser } from "../../services/authProvider";
import { Handshake, HandshakesResponse, HandshakeStats } from "../../types/handshake";
import { RelativeTime } from "../../components/RelativeTime";
import { DeviceSelector, useSelectedDevice } from "../../components/DeviceSelector";
import { useSemanticColors } from "../../theme/semantic";

const { Title, Text } = Typography;

export const HandshakesPage: React.FC = () => {
  const sc = useSemanticColors();
  const { data: user } = useGetIdentity<AuthUser>();
  const [loading, setLoading] = useState(false);
  const [handshakes, setHandshakes] = useState<Handshake[]>([]);
  const [stats, setStats] = useState<HandshakeStats>({
    total: 0,
    full_captures: 0,
    partial_captures: 0,
    valid_mic: 0,
    pmkid_count: 0,
    networks_captured: 0,
    unique_clients: 0,
  });
  // [P2.4] Shared device-selection hook.
  const { selectedDeviceId, setSelectedDeviceId, devices, loading: devicesLoading } =
    useSelectedDevice();

  const loadHandshakes = async () => {
    if (!user) return;

    setLoading(true);
    try {
      const response: HandshakesResponse = await fetchHandshakes(selectedDeviceId);
      const handshakeData = response.handshakes || [];
      setHandshakes(handshakeData);
      calculateStatistics(handshakeData);
    } catch (error) {
      message.error((error as Error).message || "Failed to load handshakes");
      setHandshakes([]);
      setStats({
        total: 0,
        full_captures: 0,
        partial_captures: 0,
        valid_mic: 0,
        pmkid_count: 0,
        networks_captured: 0,
        unique_clients: 0,
      });
    } finally {
      setLoading(false);
    }
  };

  const calculateStatistics = (data: Handshake[]) => {
    const fullCaptures = data.filter(h => h.capture_type === "full").length;
    const partialCaptures = data.filter(h => h.capture_type === "partial").length;
    const validMic = data.filter(h => h.mic === "valid").length;
    const pmkidCount = data.filter(h => h.pmkid).length;
    const uniqueNetworks = new Set(data.map(h => h.ssid)).size;
    const uniqueClients = new Set(data.map(h => h.client_mac)).size;

    setStats({
      total: data.length,
      full_captures: fullCaptures,
      partial_captures: partialCaptures,
      valid_mic: validMic,
      pmkid_count: pmkidCount,
      networks_captured: uniqueNetworks,
      unique_clients: uniqueClients,
    });
  };

  useEffect(() => {
    loadHandshakes();

    // Listen for WebSocket notifications.
    // [P3.7] Only refresh when the captured handshake belongs to the active device.
    const handleWsNotification = (event: any) => {
      const notification = event.detail;
      if (notification.type !== 'new_handshake') return;
      if (selectedDeviceId !== undefined && notification._device_id !== selectedDeviceId) return;
      loadHandshakes();
    };

    window.addEventListener('ws-notification', handleWsNotification);
    return () => {
      window.removeEventListener('ws-notification', handleWsNotification);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, selectedDeviceId]);

  const getCaptureTypeColor = (type: string) => {
    return type === "full" ? "green" : "orange";
  };

  const getMicStatusIcon = (mic: string) => {
    if (mic === "valid") return <CheckCircleOutlined style={{ color: sc.tone("good") }} />;
    if (mic === "invalid") return <CloseCircleOutlined style={{ color: sc.tone("critical") }} />;
    return <ClockCircleOutlined style={{ color: sc.tone("warning") }} />;
  };

  const handleDelete = async (handshakeId: string, deviceId?: number) => {
    try {
      await deleteHandshake(handshakeId, deviceId);
      message.success("Handshake deleted");
      loadHandshakes();
    } catch (error) {
      message.error((error as Error).message || "Failed to delete handshake");
    }
  };

  const handleDownload = async (handshakeId: string, deviceId?: number) => {
    if (!user) {
      message.error("User not authenticated");
      return;
    }

    try {
      const result = await downloadHandshake(handshakeId, deviceId);
      message.success(`Downloaded ${result.filename}`);
    } catch (error) {
      message.error((error as Error).message || "Failed to download handshake");
    }
  };

  const columns = [
    {
      title: "ID",
      dataIndex: "id",
      key: "id",
      render: (text: string) => <Text strong code>{text}</Text>,
      width: 100,
    },
    {
      title: "Network (SSID)",
      dataIndex: "ssid",
      key: "ssid",
      render: (text: string, record: Handshake) => (
        <Space orientation="vertical" size="small">
          <Space>
            <WifiOutlined />
            <Text strong>{text}</Text>
          </Space>
          <Text type="secondary" code style={{ fontSize: "12px" }}>
            AP: {record.ap_mac}
          </Text>
        </Space>
      ),
      sorter: (a: Handshake, b: Handshake) => a.ssid.localeCompare(b.ssid),
    },
    {
      title: "Client",
      dataIndex: "client_mac",
      key: "client_mac",
      render: (text: string) => (
        <Space>
          <UserOutlined />
          <Text code>{text}</Text>
        </Space>
      ),
    },
    {
      title: "Capture Status",
      key: "status",
      render: (_: any, record: Handshake) => (
        <Space orientation="vertical" size="small">
          <Tag color={getCaptureTypeColor(record.capture_type)}>
            {record.capture_type === "full" ? "FULL" : "PARTIAL"}
          </Tag>
          <Text type="secondary" style={{ fontSize: "12px" }}>
            {record.message_pair}
          </Text>
          {record.pmkid && (
            <Tag color="cyan">PMKID</Tag>
          )}
        </Space>
      ),
      filters: [
        { text: "Full", value: "full" },
        { text: "Partial", value: "partial" },
      ],
      onFilter: (value: any, record: Handshake) => record.capture_type === value,
    },
    {
      title: "MIC Status",
      dataIndex: "mic",
      key: "mic",
      render: (mic: string) => (
        <Space>
          {getMicStatusIcon(mic)}
          <Text>{mic.toUpperCase()}</Text>
        </Space>
      ),
      filters: [
        { text: "Valid", value: "valid" },
        { text: "Pending", value: "pending" },
        { text: "Invalid", value: "invalid" },
      ],
      onFilter: (value: any, record: Handshake) => record.mic === value,
    },
    {
      title: "Channel",
      dataIndex: "channel",
      key: "channel",
      render: (channel: number) => <Tag color="blue">{channel}</Tag>,
      sorter: (a: Handshake, b: Handshake) => a.channel - b.channel,
    },
    {
      title: "Encryption",
      dataIndex: "encryption",
      key: "encryption",
      render: (enc: string) => (
        <Space>
          <LockOutlined />
          {enc}
        </Space>
      ),
    },
    {
      title: "Captured",
      dataIndex: "timestamp",
      key: "timestamp",
      render: (timestamp: string) => <RelativeTime value={timestamp} muted />,
      sorter: (a: Handshake, b: Handshake) =>
        new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
    },
    {
      title: "Actions",
      key: "actions",
      render: (_: any, record: Handshake) => (
        <Space>
          <Tooltip title="Download capture file">
            <Button
              icon={<DownloadOutlined />}
              size="small"
              onClick={() => handleDownload(record.id, record._device_id)}
            >
              Download
            </Button>
          </Tooltip>
          <Popconfirm title="Delete this handshake and its capture file?" onConfirm={() => handleDelete(record.id, record._device_id)}>
            <Tooltip title="Delete">
              <Button icon={<DeleteOutlined />} size="small" danger aria-label="Delete handshake" />
            </Tooltip>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const encryptionData = handshakes.reduce((acc: any[], hs) => {
    const existing = acc.find(item => item.name === hs.encryption);
    if (existing) {
      existing.count += 1;
    } else {
      acc.push({ name: hs.encryption, count: 1 });
    }
    return acc;
  }, []);

  return (
    <div style={{ padding: 24 }}>
      <Space orientation="vertical" size="large" style={{ width: "100%" }}>
        <Card>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
            <div style={{ minWidth: 0, flex: "1 1 240px" }}>
              <Title level={2} style={{ margin: 0 }}>
                <SafetyOutlined /> WPA/WPA2 Handshake Captures
              </Title>
              <Text type="secondary">
                Monitor and analyze captured WiFi authentication handshakes
              </Text>
            </div>
            <Space wrap>
              {/* [P2.4] Device picker. */}
              <DeviceSelector
                value={selectedDeviceId}
                onChange={setSelectedDeviceId}
                devices={devices}
                loading={devicesLoading}
              />
              <Button
                type="primary"
                icon={<ReloadOutlined />}
                onClick={loadHandshakes}
                loading={loading}
              >
                Refresh
              </Button>
            </Space>
          </div>

          <Row gutter={16} style={{ marginTop: 24 }}>
            <Col span={4}>
              <Card>
                <Statistic
                  title="Total Captures"
                  value={stats.total}
                  prefix={<SafetyOutlined />}
                />
              </Card>
            </Col>
            <Col span={4}>
              <Card>
                <Statistic
                  title="Valid MIC"
                  value={stats.valid_mic}
                  prefix={<CheckCircleOutlined />}
                  styles={{ content: { color: sc.tone(stats.valid_mic > 0 ? "good" : "neutral") } }}
                />
              </Card>
            </Col>
            <Col span={4}>
              <Card>
                <Statistic
                  title="PMKIDs"
                  value={stats.pmkid_count}
                  styles={{ content: { color: stats.pmkid_count > 0 ? sc.accent("cyan") : sc.tone("neutral") } }}
                />
              </Card>
            </Col>
            <Col span={4}>
              <Card>
                <Statistic
                  title="Networks"
                  value={stats.networks_captured}
                  prefix={<WifiOutlined />}
                />
              </Card>
            </Col>
            <Col span={4}>
              <Card>
                <Statistic
                  title="Unique Clients"
                  value={stats.unique_clients}
                  prefix={<UserOutlined />}
                />
              </Card>
            </Col>
          </Row>
        </Card>

        <Card 
          title={
            <Space>
              <Badge count={stats.total} showZero>
                <SafetyOutlined style={{ fontSize: 20 }} />
              </Badge>
              <span>Captured Handshakes</span>
            </Space>
          }
        >
          <Spin spinning={loading}>
            <Table
              dataSource={handshakes}
              columns={columns}
              rowKey="id"
              pagination={{
                pageSize: 10,
                showSizeChanger: true,
                showTotal: (total) => `Total ${total} handshakes`,
              }}
              scroll={{ x: 1400 }}
            />
          </Spin>
        </Card>

        {encryptionData.length > 0 && (
          <Card size="small" title="Encryption Types">
            <Space size={[16, 8]} wrap>
              {encryptionData.map((item) => (
                <Tag
                  key={item.name}
                  color="purple"
                  style={{ padding: "4px 12px", fontSize: 13, borderRadius: 6 }}
                >
                  <strong>{item.name}</strong>
                  <span style={{ marginLeft: 8, opacity: 0.85 }}>· {item.count}</span>
                </Tag>
              ))}
            </Space>
          </Card>
        )}
      </Space>
    </div>
  );
};
