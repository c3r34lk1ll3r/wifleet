// [U4] Live controls for one device (scan, interfaces, capture filter, channel
// and hopping), moved from Settings to the device page (/devices/:id).
import React, { useState, useEffect, useCallback } from "react";
import {
  Card,
  Button,
  Typography,
  message,
  Space,
  Table,
  Tag,
  Statistic,
  Row,
  Col,
  Select,
  Divider,
  Spin,
  Alert,
  Radio,
  Switch,
  InputNumber,
} from "antd";
import {
  ApiOutlined,
  WifiOutlined,
  SyncOutlined,
  PlayCircleOutlined,
  PauseCircleOutlined,
  ReloadOutlined,
  SettingOutlined,
} from "@ant-design/icons";
import {
  fetchDeviceInfoById,
  startHopping,
  stopHopping,
  getHoppingStatus,
  startChannelScan,
  stopChannelScan,
  setChannel,
  setInterfaceMode,
  getCaptureConfig,
  updateCaptureConfig,
  CaptureConfig,
} from "../../services/apiService";
import type { DevicePublic } from "../../services/deviceApi";
import { DeviceInfo, WifiInterface, HoppingStatus } from "../../types/device";
import { useSemanticColors } from "../../theme/semantic";

const { Title, Text } = Typography;
const { Option } = Select;

const channels24GHz = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
const channels5GHz = [36, 40, 44, 48, 52, 56, 60, 64, 100, 104, 108, 112, 116, 120, 124, 128, 132, 136, 140, 144, 149, 153, 157, 161, 165];

const getModeColor = (mode: string) => {
  switch (mode) {
    case "monitor": return "red";
    case "managed": return "green";
    case "master": return "blue";
    case "ad-hoc": return "orange";
    default: return "default";
  }
};

// ── Per-device control card ────────────────────────────────────────────────────

export const DeviceControlCard: React.FC<{ device: DevicePublic }> = ({ device }) => {
  const sc = useSemanticColors();
  const [deviceInfo, setDeviceInfo] = useState<DeviceInfo | null>(null);
  const [deviceLoading, setDeviceLoading] = useState(false);
  const [deviceError, setDeviceError] = useState<string | null>(null);
  const [scanBand, setScanBand] = useState<"2.4GHz" | "5GHz" | "all">("all");
  const [selectedChannel, setSelectedChannel] = useState<number>(1);
  const [channelBand, setChannelBand] = useState<"2.4GHz" | "5GHz">("2.4GHz");
  const [actionLoading, setActionLoading] = useState(false);
  const [selectedInterface, setSelectedInterface] = useState<string>("");
  const [dwellTime, setDwellTime] = useState<number>(0.5);
  const [hoppingStatus, setHoppingStatus] = useState<HoppingStatus | null>(null);
  const [isSniffing, setIsSniffing] = useState(false);
  const [captureConfig, setCaptureConfig] = useState<CaptureConfig | null>(null);
  const [captureLoading, setCaptureLoading] = useState<Partial<Record<keyof CaptureConfig, boolean>>>({});

  const loadDeviceInfo = useCallback(async () => {
    setDeviceLoading(true);
    setDeviceError(null);
    try {
      const info = await fetchDeviceInfoById(device.id);
      setDeviceInfo(info);
      setIsSniffing(info.scanning || false);
      if (info.current_channel) {
        setSelectedChannel(info.current_channel);
        setChannelBand(info.current_channel > 14 ? "5GHz" : "2.4GHz");
      }
      if (!selectedInterface && info.interfaces && info.interfaces.length > 0) {
        const monitorIface = info.interfaces.find((i) => i.mode === "monitor");
        setSelectedInterface(monitorIface?.name || info.interfaces[0].name);
      }
      try {
        const status = await getHoppingStatus(device.id);
        setHoppingStatus(status);
        if (status.dwell_time) setDwellTime(status.dwell_time / 1000);
        if (status.band) setScanBand(status.band);
      } catch {
        setHoppingStatus(null);
      }
      try {
        const cfg = await getCaptureConfig(device.id);
        setCaptureConfig(cfg);
      } catch {
        setCaptureConfig(null);
      }
    } catch (error) {
      setDeviceError((error as Error).message);
    } finally {
      setDeviceLoading(false);
    }
  }, [device.id, selectedInterface]);

  useEffect(() => {
    loadDeviceInfo();
  }, [device.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleCaptureToggle = async (key: keyof CaptureConfig, checked: boolean) => {
    setCaptureLoading((prev) => ({ ...prev, [key]: true }));
    try {
      const next = await updateCaptureConfig({ [key]: checked }, device.id);
      setCaptureConfig(next);
    } catch (error) {
      message.error(`Failed to update capture config: ${(error as Error).message}`);
    } finally {
      setCaptureLoading((prev) => ({ ...prev, [key]: false }));
    }
  };

  const handleStartHopping = async () => {
    if (!selectedInterface) { message.warning("Please select an interface first"); return; }
    setActionLoading(true);
    try {
      await startHopping({ interface: selectedInterface, band: scanBand, dwell_time: Math.round(dwellTime * 1000), device_id: device.id });
      message.success(`Channel hopping started on ${selectedInterface}`);
      loadDeviceInfo();
    } catch (error) { message.error("Failed to start hopping: " + (error as Error).message); }
    finally { setActionLoading(false); }
  };

  const handleStopHopping = async () => {
    if (!selectedInterface) { message.warning("Please select an interface first"); return; }
    setActionLoading(true);
    try {
      await stopHopping(selectedInterface, device.id);
      message.success(`Channel hopping stopped on ${selectedInterface}`);
      loadDeviceInfo();
    } catch (error) { message.error("Failed to stop hopping: " + (error as Error).message); }
    finally { setActionLoading(false); }
  };

  const handleStartSniffing = async () => {
    if (!selectedInterface) { message.warning("Please select an interface first"); return; }
    setActionLoading(true);
    try {
      await startChannelScan({ interface: selectedInterface, band: scanBand, device_id: device.id });
      message.success(`Sniffing started on ${selectedInterface}`);
      setIsSniffing(true);
      loadDeviceInfo();
    } catch (error) { message.error("Failed to start sniffing: " + (error as Error).message); }
    finally { setActionLoading(false); }
  };

  const handleStopSniffing = async () => {
    if (!selectedInterface) { message.warning("Please select an interface first"); return; }
    setActionLoading(true);
    try {
      await stopChannelScan(selectedInterface, device.id);
      message.success(`Sniffing stopped on ${selectedInterface}`);
      setIsSniffing(false);
      loadDeviceInfo();
    } catch (error) { message.error("Failed to stop sniffing: " + (error as Error).message); }
    finally { setActionLoading(false); }
  };

  const handleSetChannel = async () => {
    if (!selectedInterface) { message.warning("Please select an interface first"); return; }
    setActionLoading(true);
    try {
      await setChannel({ channel: selectedChannel, band: channelBand, interface: selectedInterface, device_id: device.id });
      message.success(`Channel set to ${selectedChannel}`);
      loadDeviceInfo();
    } catch (error) { message.error("Failed to set channel: " + (error as Error).message); }
    finally { setActionLoading(false); }
  };

  const handleSetInterfaceMode = async (interfaceName: string, mode: string) => {
    setActionLoading(true);
    try {
      await setInterfaceMode(interfaceName, mode, device.id);
      message.success(`Interface ${interfaceName} set to ${mode} mode`);
      loadDeviceInfo();
    } catch (error) { message.error("Failed to set interface mode: " + (error as Error).message); }
    finally { setActionLoading(false); }
  };

  const interfaceColumns = [
    {
      title: "Interface",
      dataIndex: "name",
      key: "name",
      render: (name: string) => <Text strong>{name}</Text>,
    },
    {
      title: "MAC Address",
      dataIndex: "mac_address",
      key: "mac_address",
      render: (mac: string) => <Text code>{mac}</Text>,
    },
    {
      title: "Mode",
      dataIndex: "mode",
      key: "mode",
      render: (mode: string) => <Tag color={getModeColor(mode)}>{mode.toUpperCase()}</Tag>,
    },
    {
      title: "Driver / Chipset",
      key: "driver",
      render: (_: any, record: WifiInterface) => (
        <span>
          {record.driver}
          {record.chipset && <Text type="secondary"> ({record.chipset})</Text>}
        </span>
      ),
    },
    {
      title: "TX Power",
      dataIndex: "tx_power",
      key: "tx_power",
      render: (power: number) => (power ? `${power} dBm` : "—"),
    },
    {
      title: "Mode Control",
      key: "actions",
      render: (_: any, record: WifiInterface) => (
        <Select
          value={record.mode}
          size="small"
          style={{ width: 120 }}
          onChange={(value) => handleSetInterfaceMode(record.name, value)}
          loading={actionLoading}
        >
          <Option value="monitor">Monitor</Option>
          <Option value="managed">Managed</Option>
        </Select>
      ),
    },
  ];

  if (deviceError) {
    return (
      <>
        <Alert title="Device Connection Error" description={deviceError} type="error" showIcon style={{ marginBottom: 16 }} />
        <Button icon={<ReloadOutlined />} onClick={loadDeviceInfo} loading={deviceLoading}>Retry</Button>
      </>
    );
  }

  if (deviceLoading && !deviceInfo) {
    return (
      <div style={{ textAlign: "center", padding: 40 }}>
        <Spin size="large" />
        <div style={{ marginTop: 16 }}>Loading device information…</div>
      </div>
    );
  }

  if (!deviceInfo) {
    return (
      <Alert
        title="No Device Information"
        description="Ensure this device is online to enable controls."
        type="info"
        showIcon
      />
    );
  }

  return (
    <>
      <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 16 }}>
        <Button icon={<ReloadOutlined spin={deviceLoading} />} onClick={loadDeviceInfo} loading={deviceLoading}>
          Refresh
        </Button>
      </div>

      <Row gutter={[16, 16]} style={{ marginBottom: 24 }}>
        <Col xs={12} sm={6}>
          <Card size="small">
            <Statistic title="IP Address" value={deviceInfo.ip_address} prefix={<ApiOutlined />} />
          </Card>
        </Col>
        <Col xs={12} sm={6}>
          <Card size="small">
            <Statistic title="Current Channel" value={deviceInfo.current_channel} prefix={<WifiOutlined />} />
          </Card>
        </Col>
        <Col xs={12} sm={6}>
          <Card size="small">
            <Statistic title="Frequency Band" value={deviceInfo.frequency_band} prefix={<SettingOutlined />} />
          </Card>
        </Col>
        <Col xs={12} sm={6}>
          <Card size="small">
            <Statistic
              title="Scan Status"
              value={deviceInfo.scanning ? "Scanning" : "Idle"}
              prefix={<SyncOutlined spin={deviceInfo.scanning} />}
              styles={{ content: { color: sc.tone(deviceInfo.scanning ? "good" : "neutral") } }}
            />
          </Card>
        </Col>
      </Row>

      {deviceInfo.hostname && (
        <div style={{ marginBottom: 16 }}>
          <Text type="secondary">Hostname: </Text>
          <Text strong>{deviceInfo.hostname}</Text>
          {deviceInfo.uptime && (
            <>
              <Text type="secondary" style={{ marginLeft: 16 }}>Uptime: </Text>
              <Text strong>{Math.floor(deviceInfo.uptime / 3600)}h {Math.floor((deviceInfo.uptime % 3600) / 60)}m</Text>
            </>
          )}
        </div>
      )}

      <Divider />
      <Title level={5}>Capture</Title>
      <Text type="secondary" style={{ display: "block", marginBottom: 12 }}>
        Toggle what this device records. Turning a feed off stops capture immediately; existing data is kept.
      </Text>
      {captureConfig ? (
        <Row gutter={[16, 12]} style={{ marginBottom: 24 }}>
          {([
            { key: "access_points" as const, label: "Access Points" },
            { key: "clients" as const, label: "Clients & Probes" },
            { key: "handshakes" as const, label: "Handshakes" },
          ]).map(({ key, label }) => (
            <Col xs={24} sm={8} key={key}>
              <Space>
                <Switch
                  checked={captureConfig[key]}
                  loading={!!captureLoading[key]}
                  onChange={(checked) => handleCaptureToggle(key, checked)}
                />
                <Text>{label}</Text>
              </Space>
            </Col>
          ))}
        </Row>
      ) : (
        <Alert
          title="Capture config unavailable for this device."
          type="warning"
          showIcon
          style={{ marginBottom: 24 }}
        />
      )}

      <Divider />
      <Title level={5}>WiFi Interfaces</Title>
      <Table
        dataSource={deviceInfo.interfaces}
        columns={interfaceColumns}
        rowKey="name"
        pagination={false}
        size="small"
        style={{ marginBottom: 24 }}
      />

      <Divider />
      <Title level={5}>Capture Control</Title>

      <div style={{ marginBottom: 16 }}>
        <Text type="secondary" style={{ display: "block", marginBottom: 8 }}>
          Select interface for capture operations:
        </Text>
        <Select
          value={selectedInterface}
          onChange={(value) => setSelectedInterface(value)}
          style={{ width: 250 }}
          placeholder="Select WiFi interface"
        >
          {deviceInfo.interfaces
            .filter((iface) => iface.mode === "monitor" || iface.supports_monitor)
            .map((iface) => (
              <Option key={iface.name} value={iface.name}>
                {iface.name} — <Tag color={getModeColor(iface.mode)}>{iface.mode}</Tag>
              </Option>
            ))}
        </Select>
      </div>

      <Card
        size="small"
        style={{ marginBottom: 16 }}
        title={
          <span>
            <WifiOutlined style={{ marginRight: 8 }} />
            Packet Sniffing
            {isSniffing && <Tag color="green" style={{ marginLeft: 8 }}>Active</Tag>}
          </span>
        }
      >
        <Space>
          <Button
            type="primary"
            icon={<PlayCircleOutlined />}
            onClick={handleStartSniffing}
            loading={actionLoading}
            disabled={!selectedInterface || isSniffing}
          >
            Start Sniffing
          </Button>
          <Button
            danger
            icon={<PauseCircleOutlined />}
            onClick={handleStopSniffing}
            loading={actionLoading}
            disabled={!selectedInterface || !isSniffing}
          >
            Stop Sniffing
          </Button>
        </Space>
      </Card>

      <Title level={5}>Channel Control</Title>
      <Row gutter={[16, 16]}>
        <Col xs={24} md={12}>
          <Card
            size="small"
            title={
              <span>
                <SyncOutlined spin={hoppingStatus?.is_hopping} style={{ marginRight: 8 }} />
                Channel Hopping
                {hoppingStatus?.is_hopping && <Tag color="green" style={{ marginLeft: 8 }}>Active</Tag>}
              </span>
            }
          >
            <Space orientation="vertical" style={{ width: "100%" }}>
              <Radio.Group
                value={scanBand}
                onChange={(e) => setScanBand(e.target.value)}
                optionType="button"
                buttonStyle="solid"
                disabled={!selectedInterface || hoppingStatus?.is_hopping}
              >
                <Radio.Button value="2.4GHz">2.4 GHz</Radio.Button>
                <Radio.Button value="5GHz">5 GHz</Radio.Button>
                <Radio.Button value="all">All Bands</Radio.Button>
              </Radio.Group>
              <Space align="center">
                <Text type="secondary">Dwell time:</Text>
                <InputNumber
                  value={dwellTime}
                  onChange={(value) => setDwellTime(value || 0.5)}
                  min={0.1}
                  max={10}
                  step={0.1}
                  style={{ width: 110 }}
                  disabled={!selectedInterface || hoppingStatus?.is_hopping}
                  suffix="sec"
                />
              </Space>
              {hoppingStatus?.is_hopping && (
                <Space size={4}>
                  <Text type="secondary">Channel:</Text>
                  <Text strong>{hoppingStatus.current_channel}</Text>
                  <Text type="secondary" style={{ marginLeft: 8 }}>Band:</Text>
                  <Text strong>{hoppingStatus.band}</Text>
                </Space>
              )}
              <Space>
                <Button
                  type="primary"
                  icon={<PlayCircleOutlined />}
                  onClick={handleStartHopping}
                  loading={actionLoading}
                  disabled={!selectedInterface || hoppingStatus?.is_hopping}
                >
                  Start Hopping
                </Button>
                <Button
                  danger
                  icon={<PauseCircleOutlined />}
                  onClick={handleStopHopping}
                  loading={actionLoading}
                  disabled={!selectedInterface || !hoppingStatus?.is_hopping}
                >
                  Stop Hopping
                </Button>
              </Space>
            </Space>
          </Card>
        </Col>

        <Col xs={24} md={12}>
          <Card size="small" title={<span><WifiOutlined style={{ marginRight: 8 }} />Fixed Channel</span>}>
            <Space orientation="vertical" style={{ width: "100%" }}>
              <Radio.Group
                value={channelBand}
                onChange={(e) => {
                  setChannelBand(e.target.value);
                  setSelectedChannel(e.target.value === "2.4GHz" ? 1 : 36);
                }}
                optionType="button"
                buttonStyle="solid"
                disabled={!selectedInterface}
              >
                <Radio.Button value="2.4GHz">2.4 GHz</Radio.Button>
                <Radio.Button value="5GHz">5 GHz</Radio.Button>
              </Radio.Group>
              <Select
                value={selectedChannel}
                onChange={(value) => setSelectedChannel(value)}
                style={{ width: 130 }}
                disabled={!selectedInterface}
              >
                {(channelBand === "2.4GHz" ? channels24GHz : channels5GHz).map((ch) => (
                  <Option key={ch} value={ch}>Channel {ch}</Option>
                ))}
              </Select>
              <Button
                type="primary"
                icon={<SettingOutlined />}
                onClick={handleSetChannel}
                loading={actionLoading}
                disabled={!selectedInterface}
              >
                Set Channel
              </Button>
            </Space>
          </Card>
        </Col>
      </Row>
    </>
  );
};

// ── Main settings page ─────────────────────────────────────────────────────────
