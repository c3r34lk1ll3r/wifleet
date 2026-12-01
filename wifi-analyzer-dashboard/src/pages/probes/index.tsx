import React, { useState, useEffect, useMemo } from "react";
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
  Tooltip as AntdTooltip,
  Input,
} from "antd";
import {
  ReloadOutlined,
  RadarChartOutlined,
  UserOutlined,
  SearchOutlined
} from "@ant-design/icons";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
} from "recharts";
import { fetchProbes } from "../../services/apiService";
import { AuthUser } from "../../services/authProvider";
import { Probe, ProbesResponse } from "../../types/probe";
import dayjs from "dayjs";
import { getSignalColor } from "../../utils/formatters";
import { DeviceSelector, useSelectedDevice } from "../../components/DeviceSelector";

const { Title, Text } = Typography;

const COLORS = ['#0088FE', '#00C49F', '#FFBB28', '#FF8042', '#8884D8', '#82CA9D', '#FFC658', '#FF6B9D'];

export const ProbesPage: React.FC = () => {
  const { data: user } = useGetIdentity<AuthUser>();
  const [loading, setLoading] = useState(false);
  const [probes, setProbes] = useState<Probe[]>([]);
  const [searchText, setSearchText] = useState("");
  // [P2.4] Shared hook supersedes the local listDevices() call; deviceMap below
  // now sources from `devices` instead of a separate state slice.
  const { selectedDeviceId, setSelectedDeviceId, devices, loading: devicesLoading } =
    useSelectedDevice();
  const [ssidDistribution, setSsidDistribution] = useState<{ name: string; value: number }[]>([]);

  const loadProbes = async () => {
    if (!user) return;

    setLoading(true);
    try {
      const response: ProbesResponse = await fetchProbes(selectedDeviceId);
      const probeData = response.probes || [];
      setProbes(probeData);
      calculateStatistics(probeData);
    } catch (error) {
      message.error((error as Error).message || "Failed to load probes");
      setProbes([]);
      setSsidDistribution([]);
    } finally {
      setLoading(false);
    }
  };

  const calculateStatistics = (probeData: Probe[]) => {
    // Calculate SSID distribution
    const ssidMap = new Map<string, number>();
    probeData.forEach((probe) => {
      const ssid = probe.ssid || "(Broadcast)";
      ssidMap.set(ssid, (ssidMap.get(ssid) || 0) + 1);
    });

    const distribution = Array.from(ssidMap.entries())
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 8); // Top 8 SSIDs

    setSsidDistribution(distribution);
  };

  const deviceMap = useMemo(
    () => new Map(devices.map(d => [d.id, d])),
    [devices]
  );

  const filteredProbes = useMemo(() => {
    if (!searchText) return probes;
    const lower = searchText.toLowerCase();
    return probes.filter(
      (p) =>
        p.client_mac.toLowerCase().includes(lower) ||
        (p.ssid && p.ssid.toLowerCase().includes(lower))
    );
  }, [probes, searchText]);

  const ssidFilters = useMemo(
    () => [...new Set(probes.map(p => p.ssid || "(Broadcast)"))].map(ssid => ({
      text: ssid,
      value: ssid === "(Broadcast)" ? "" : ssid,
    })),
    [probes]
  );

  useEffect(() => {
    loadProbes();
    // [P2.4] Device list now arrives via useSelectedDevice(); reload triggers when
    // the selected device changes so the probe table reflects the active sensor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, selectedDeviceId]);

  const formatTimestamp = (timestamp: string) => {
    return dayjs(timestamp).format("HH:mm:ss");
  };

  const probeColumns = [
    {
      title: "Client MAC",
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
      title: "Target SSID",
      dataIndex: "ssid",
      key: "ssid",
      render: (text: string) => (
        <Space>
          <SearchOutlined />
          {text ? <strong>{text}</strong> : <Text type="secondary">(Broadcast)</Text>}
        </Space>
      ),
      filters: ssidFilters,
      onFilter: (value: any, record: Probe) => 
        value === "" ? !record.ssid : record.ssid === value,
    },
    {
      title: "Signal",
      dataIndex: "signal_strength",
      key: "signal_strength",
      render: (signal: number) => (
        <Tag color={getSignalColor(signal)}>{signal} dBm</Tag>
      ),
      sorter: (a: Probe, b: Probe) => b.signal_strength - a.signal_strength,
    },
    {
      title: "Frequency",
      dataIndex: "frequency",
      key: "frequency",
      render: (freq: number) => `${freq} MHz`,
      sorter: (a: Probe, b: Probe) => a.frequency - b.frequency,
    },
    {
      title: "WiFi Gen",
      key: "wifi_gen",
      render: (_: any, record: Probe) => {
        if (record.vht_capabilities) return <Tag color="purple">802.11ac</Tag>;
        if (record.ht_capabilities) return <Tag color="blue">802.11n</Tag>;
        return <Tag>802.11a/b/g</Tag>;
      },
      filters: [
        { text: "802.11ac (VHT)", value: "vht" },
        { text: "802.11n (HT)", value: "ht" },
        { text: "Legacy", value: "legacy" },
      ],
      onFilter: (value: any, record: Probe) => {
        if (value === "vht") return !!record.vht_capabilities;
        if (value === "ht") return !!record.ht_capabilities && !record.vht_capabilities;
        return !record.ht_capabilities && !record.vht_capabilities;
      },
    },
    {
      title: "Rates",
      key: "supported_rates",
      render: (_: any, record: Probe) => {
        const rates = record.supported_rates ?? [];
        if (rates.length === 0) return <Text type="secondary">—</Text>;
        const maxRate = Math.max(...rates);
        return <Text type="secondary">{maxRate} Mbps</Text>;
      },
    },
    {
      title: "Sequence",
      dataIndex: "sequence_number",
      key: "sequence_number",
      render: (seq: number) => <Text type="secondary">{seq}</Text>,
    },
    {
      title: "Time",
      dataIndex: "timestamp",
      key: "timestamp",
      render: (timestamp: string) => formatTimestamp(timestamp),
      sorter: (a: Probe, b: Probe) =>
        new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
    },
    {
      title: "Devices",
      key: "devices",
      render: (_: any, record: Probe) => {
        const ids = record._detected_by ?? [];
        if (ids.length === 0) return <Tag color="blue">1 device</Tag>;
        if (ids.length === 1) {
          const dev = deviceMap.get(ids[0]);
          return <Tag color="blue">{dev ? dev.name : `Device #${ids[0]}`}</Tag>;
        }
        return (
          <AntdTooltip title={
            <Space orientation="vertical" size={2}>
              {ids.map(id => {
                const dev = deviceMap.get(id);
                return <span key={id}>{dev ? dev.name : `Device #${id}`}</span>;
              })}
            </Space>
          }>
            <Space wrap>
              {ids.map(id => {
                const dev = deviceMap.get(id);
                return <Tag key={id} color="green">{dev ? dev.name : `Device #${id}`}</Tag>;
              })}
            </Space>
          </AntdTooltip>
        );
      },
    },
  ];

  const uniqueClients = new Set(probes.map(p => p.client_mac)).size;
  const broadcastProbes = probes.filter(p => !p.ssid).length;
  const avgSignal = probes.length > 0 
    ? Math.round(probes.reduce((sum, p) => sum + p.signal_strength, 0) / probes.length)
    : 0;

  return (
    <div style={{ padding: 24 }}>
      <Space orientation="vertical" size="large" style={{ width: "100%" }}>
        <Card>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
            <div style={{ minWidth: 0, flex: "1 1 240px" }}>
              <Title level={2} style={{ margin: 0 }}>
                <RadarChartOutlined /> Probe Requests Detected
              </Title>
              <Text type="secondary">
                Monitoring client device probe requests searching for networks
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
                onClick={loadProbes}
                loading={loading}
              >
                Refresh
              </Button>
            </Space>
          </div>

          <Row gutter={16} style={{ marginTop: 24 }}>
            <Col span={6}>
              <Card>
                <Statistic
                  title="Total Probes"
                  value={probes.length}
                  prefix={<RadarChartOutlined />}
                />
              </Card>
            </Col>
            <Col span={6}>
              <Card>
                <Statistic
                  title="Unique Clients"
                  value={uniqueClients}
                  prefix={<UserOutlined />}
                />
              </Card>
            </Col>
            <Col span={6}>
              <Card>
                <Statistic
                  title="Broadcast Probes"
                  value={broadcastProbes}
                  suffix={`/ ${probes.length}`}
                />
              </Card>
            </Col>
            <Col span={6}>
              <Card>
                <Statistic
                  title="Avg Signal"
                  value={avgSignal}
                  suffix="dBm"
                  styles={{ content: { color: avgSignal >= -60 ? '#3f8600' : '#cf1322' } }}
                />
              </Card>
            </Col>
          </Row>
        </Card>

        <Card title="All Probe Requests">
          <Input
            placeholder="Search by client MAC or SSID..."
            prefix={<SearchOutlined />}
            allowClear
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            style={{ maxWidth: 400, marginBottom: 16 }}
          />
          <Spin spinning={loading}>
            <Table
              dataSource={filteredProbes}
              columns={probeColumns}
              rowKey={(record) => `${record.client_mac}-${record.timestamp}-${record.sequence_number}`}
              pagination={{
                pageSize: 15,
                showSizeChanger: true,
                showTotal: (total) => `Total ${total} probes`,
              }}
              scroll={{ x: 1000 }}
            />
          </Spin>
        </Card>

        {ssidDistribution.length > 0 && (
          <Row gutter={16}>
            <Col span={12}>
              <Card title="Most Searched Networks (SSID Distribution)">
                <ResponsiveContainer width="100%" height={300}>
                  <BarChart data={ssidDistribution}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis 
                      dataKey="name" 
                      angle={-45}
                      textAnchor="end"
                      height={100}
                    />
                    <YAxis allowDecimals={false} />
                    <Tooltip />
                    <Legend />
                    <Bar 
                      dataKey="value" 
                      fill="#1890ff" 
                      name="Probe Requests"
                      radius={[8, 8, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </Card>
            </Col>
            <Col span={12}>
              <Card title="Network Search Distribution">
                <ResponsiveContainer width="100%" height={300}>
                  <PieChart>
                    <Pie
                      data={ssidDistribution}
                      cx="50%"
                      cy="50%"
                      labelLine={true}
                      label={({ name, percent }) => `${name}: ${((percent || 0) * 100).toFixed(0)}%`}
                      outerRadius={100}
                      fill="#8884d8"
                      dataKey="value"
                    >
                      {ssidDistribution.map((_entry, index) => (
                        <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip />
                  </PieChart>
                </ResponsiveContainer>
              </Card>
            </Col>
          </Row>
        )}
      </Space>
    </div>
  );
};
