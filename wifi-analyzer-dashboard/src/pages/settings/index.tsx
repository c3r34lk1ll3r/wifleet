import { getErrorMessage, isFormValidationError } from "../../utils/errors";
import React, { useState, useEffect, useCallback } from "react";
import { useGetIdentity } from "@refinedev/core";
import {
  Card,
  Collapse,
  Form,
  Input,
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
  Tooltip,
  Switch,
  InputNumber,
  Modal,
  Badge,
  Popconfirm,
} from "antd";
import {
  ApiOutlined,
  KeyOutlined,
  WifiOutlined,
  SyncOutlined,
  PlayCircleOutlined,
  PauseCircleOutlined,
  ReloadOutlined,
  DesktopOutlined,
  SettingOutlined,
  UserOutlined,
  GlobalOutlined,
  PlusOutlined,
  EditOutlined,
  DeleteOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
} from "@ant-design/icons";
import { getProfileApi, saveProfileApi } from "../../services/authApi";
import { AuthUser } from "../../services/authProvider";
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
import {
  listDevices,
  createDevice,
  updateDevice,
  deleteDevice,
  pingDevice,
  DevicePublic,
} from "../../services/deviceApi";
import { DeviceInfo, WifiInterface, HoppingStatus } from "../../types/device";
import { useSemanticColors } from "../../theme/semantic";
import { PageContainer, PageHeader } from "../../components/layout/PageContainer";
import { useQueryClient } from "@tanstack/react-query";
import { qk } from "../../hooks/queries";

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

const DeviceControlCard: React.FC<{ device: DevicePublic }> = ({ device }) => {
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

export const SettingsPage: React.FC = () => {
  const { data: user } = useGetIdentity<AuthUser>();
  const [profileForm] = Form.useForm();
  const [deviceForm] = Form.useForm();
  const [loading, setLoading] = useState(false);

  // ── Device management state ────────────────────────────────────────────────
  const [devices, setDevices] = useState<DevicePublic[]>([]);
  const [devicesLoading, setDevicesLoading] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingDevice, setEditingDevice] = useState<DevicePublic | null>(null);
  const [savingDevice, setSavingDevice] = useState(false);
  const [pingStatus, setPingStatus] = useState<Record<number, { online: boolean; latency_ms: number; testing: boolean }>>({});

  // [F5] Device changes here must reach the shared cache (header, selectors,
  // WebSocket connections all read it): invalidate after every mutation.
  const queryClient = useQueryClient();
  const invalidateDevices = (deviceId?: number) => {
    void queryClient.invalidateQueries({ queryKey: qk.devices });
    if (deviceId !== undefined) void queryClient.invalidateQueries({ queryKey: qk.device(deviceId) });
  };

  // ── Load devices list ──────────────────────────────────────────────────────
  const loadDevices = useCallback(async () => {
    if (!user) return;
    setDevicesLoading(true);
    try {
      const list = await listDevices();
      setDevices(list);

      // Auto-ping all enabled devices in parallel
      const enabled = list.filter((d) => d.enabled);
      if (enabled.length > 0) {
        setPingStatus((prev) => {
          const next = { ...prev };
          for (const d of enabled) next[d.id] = { online: false, latency_ms: 0, testing: true };
          return next;
        });
        for (const d of enabled) {
          pingDevice(d.id)
            .then((result) => setPingStatus((prev) => ({ ...prev, [d.id]: { ...result, testing: false } })))
            .catch(() => setPingStatus((prev) => ({ ...prev, [d.id]: { online: false, latency_ms: 0, testing: false } })));
        }
      }
    } catch (err) {
      console.error("Failed to load devices:", err);
    } finally {
      setDevicesLoading(false);
    }
  }, [user?.id]);

  useEffect(() => {
    const loadProfile = async () => {
      if (user) {
        try {
          const profileData = await getProfileApi();
          profileForm.setFieldsValue({
            displayName: profileData.display_name || "",
          });
        } catch (error) {
          console.error("Failed to load profile:", error);
        }
        loadDevices();
      }
    };
    loadProfile();
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const onFinish = async (values: { displayName: string }) => {
    if (!user) { message.error("User not authenticated"); return; }
    setLoading(true);
    try {
      await saveProfileApi({
        display_name: values.displayName || null,
      });
      message.success("Profile saved successfully!");
    } catch (error: unknown) {
      message.error(getErrorMessage(error) || "Failed to save profile");
    } finally {
      setLoading(false);
    }
  };

  // ── Device CRUD handlers ───────────────────────────────────────────────────
  const openAddDevice = () => {
    setEditingDevice(null);
    deviceForm.resetFields();
    setModalOpen(true);
  };

  const openEditDevice = (device: DevicePublic) => {
    setEditingDevice(device);
    deviceForm.setFieldsValue({ name: device.name, api_url: device.api_url, api_key: "" });
    setModalOpen(true);
  };

  const handleSaveDevice = async () => {
    try {
      const values = await deviceForm.validateFields();
      setSavingDevice(true);
      if (editingDevice) {
        const updated = await updateDevice(editingDevice.id, {
          name: values.name,
          api_url: values.api_url,
          // Leave api_key undefined (= keep existing) when the field is blank
          ...(values.api_key ? { api_key: values.api_key } : {}),
        });
        setDevices((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
        invalidateDevices(updated.id);
        message.success("Device updated");
      } else {
        const created = await createDevice(values.name, values.api_url, values.api_key || undefined);
        setDevices((prev) => [...prev, created]);
        invalidateDevices();
        message.success("Device added");
      }
      setModalOpen(false);
      deviceForm.resetFields();
    } catch (err: unknown) {
      if (isFormValidationError(err)) return; // form validation error
      message.error(getErrorMessage(err) || "Failed to save device");
    } finally {
      setSavingDevice(false);
    }
  };

  const handleDeleteDevice = async (id: number) => {
    try {
      await deleteDevice(id);
      setDevices((prev) => prev.filter((d) => d.id !== id));
      queryClient.removeQueries({ queryKey: qk.device(id) });
      invalidateDevices();
      message.success("Device removed");
    } catch (err: unknown) {
      message.error(getErrorMessage(err) || "Failed to delete device");
    }
  };

  const handleToggleEnabled = async (device: DevicePublic, enabled: boolean) => {
    try {
      const updated = await updateDevice(device.id, { enabled });
      setDevices((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
      invalidateDevices(updated.id);
    } catch (err: unknown) {
      message.error(getErrorMessage(err) || "Failed to update device");
    }
  };

  const handlePing = async (device: DevicePublic) => {
    setPingStatus((prev) => ({ ...prev, [device.id]: { online: false, latency_ms: 0, testing: true } }));
    try {
      const result = await pingDevice(device.id);
      setPingStatus((prev) => ({ ...prev, [device.id]: { ...result, testing: false } }));
    } catch (err: unknown) {
      setPingStatus((prev) => ({ ...prev, [device.id]: { online: false, latency_ms: 0, testing: false } }));
      message.error(getErrorMessage(err) || "Ping failed");
    }
  };

  const deviceTableColumns = [
    {
      title: "Name",
      dataIndex: "name",
      key: "name",
      render: (name: string) => <Text strong>{name}</Text>,
    },
    {
      title: "Enabled",
      dataIndex: "enabled",
      key: "enabled",
      render: (enabled: boolean, record: DevicePublic) => (
        <Switch
          checked={enabled}
          size="small"
          onChange={(val) => handleToggleEnabled(record, val)}
        />
      ),
    },
    {
      title: "Status",
      key: "status",
      render: (_: any, record: DevicePublic) => {
        if (!record.enabled) return <Text type="secondary">Disabled</Text>;
        const ps = pingStatus[record.id];
        if (!ps) return <Text type="secondary">—</Text>;
        if (ps.testing) return <Spin size="small" />;
        return ps.online ? (
          <Space size={4}>
            <Badge status="success" />
            <Text type="success">Online ({ps.latency_ms} ms)</Text>
          </Space>
        ) : (
          <Space size={4}>
            <Badge status="error" />
            <Text type="danger">Offline</Text>
          </Space>
        );
      },
    },
    {
      title: "Actions",
      key: "actions",
      render: (_: any, record: DevicePublic) => (
        <Space>
          <Tooltip title={record.enabled ? "Test connection" : "Enable device to test connection"}>
            <Button
              size="small"
              icon={pingStatus[record.id]?.testing ? <SyncOutlined spin /> : (pingStatus[record.id]?.online ? <CheckCircleOutlined /> : <CloseCircleOutlined />)}
              onClick={() => handlePing(record)}
              loading={pingStatus[record.id]?.testing}
              disabled={!record.enabled}
            >
              Ping
            </Button>
          </Tooltip>
          <Button size="small" icon={<EditOutlined />} onClick={() => openEditDevice(record)}>
            Edit
          </Button>
          <Popconfirm
            title="Remove this device?"
            description="This action cannot be undone."
            onConfirm={() => handleDeleteDevice(record.id)}
            okText="Remove"
            okButtonProps={{ danger: true }}
          >
            <Tooltip title="Remove device">
              <Button size="small" danger icon={<DeleteOutlined />} aria-label={`Remove device ${record.name}`} />
            </Tooltip>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <PageContainer>
      <PageHeader
        icon={<SettingOutlined />}
        title="Settings"
        subtitle="Manage your profile, capture devices, and device controls"
      />

      {/* ── User Profile ─────────────────────────────────────────────────── */}
      <Card>
        <Title level={3} style={{ marginTop: 0 }}>
          <UserOutlined style={{ marginRight: 8 }} />
          User Profile
        </Title>
        {user?.email && (
          <div style={{ marginTop: 8, marginBottom: 16 }}>
            <Text type="secondary">Email</Text>
            <div><Text strong>{user.email}</Text></div>
          </div>
        )}
        <Form
          form={profileForm}
          layout="vertical"
          onFinish={onFinish}
        >
          <Form.Item name="displayName" label="Display Name" style={{ maxWidth: 400 }}>
            <Input prefix={<UserOutlined />} placeholder="Operator Name" />
          </Form.Item>
          <Button type="primary" htmlType="submit" loading={loading}>
            Save Profile
          </Button>
        </Form>
      </Card>

      {/* ── Managed Devices ───────────────────────────────────────────────── */}
      <Card>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
          <div>
            <Title level={3} style={{ margin: 0 }}>
              <GlobalOutlined style={{ marginRight: 8 }} />
              Capture Devices
            </Title>
            <Text type="secondary">Manage the WiFi capture devices this account connects to</Text>
          </div>
          <Button type="primary" icon={<PlusOutlined />} onClick={openAddDevice}>
            Add Device
          </Button>
        </div>

        <Table
          dataSource={devices}
          columns={deviceTableColumns}
          rowKey="id"
          loading={devicesLoading}
          pagination={false}
          locale={{ emptyText: "No devices configured. Add a device to get started." }}
        />
      </Card>

      {/* ── Device Control (one collapsible panel per device) ─────────────── */}
      <Card>
        <Title level={3} style={{ marginBottom: 4 }}>
          <DesktopOutlined style={{ marginRight: 8 }} />
          Device Control
        </Title>
        <Text type="secondary" style={{ display: "block", marginBottom: 16 }}>
          Monitor and control your WiFi capture devices
        </Text>

        {devices.length === 0 ? (
          <Alert
            title="No Devices Configured"
            description="Add a capture device above to enable device controls."
            type="info"
            showIcon
          />
        ) : (
          <Collapse
            items={devices.map((device) => ({
              key: String(device.id),
              label: (
                <span>
                  <DesktopOutlined style={{ marginRight: 8 }} />
                  {device.name}
                </span>
              ),
              children: <DeviceControlCard device={device} />,
            }))}
          />
        )}
      </Card>

      {/* ── Add / Edit Device Modal ────────────────────────────────────────── */}
      <Modal
        title={editingDevice ? "Edit Device" : "Add Capture Device"}
        open={modalOpen}
        onOk={handleSaveDevice}
        onCancel={() => { setModalOpen(false); deviceForm.resetFields(); }}
        confirmLoading={savingDevice}
        okText={editingDevice ? "Save" : "Add"}
      >
        <Form form={deviceForm} layout="vertical" style={{ marginTop: 16 }}>
          <Form.Item
            name="name"
            label="Device Name"
            rules={[{ required: true, message: "Name is required" }]}
          >
            <Input placeholder="e.g. Alfa Card – Living Room" />
          </Form.Item>
          <Form.Item
            name="api_url"
            label="API URL"
            rules={[
              { required: true, message: "API URL is required" },
              { type: "url", message: "Must be a valid URL (e.g. http://192.168.1.100:8080/api)" },
            ]}
          >
            <Input prefix={<ApiOutlined />} placeholder="http://192.168.1.100:8080/api" />
          </Form.Item>
          <Form.Item
            name="api_key"
            label="API Key (optional)"
            extra={editingDevice?.has_api_key ? "A key is already set — leave blank to keep it, or enter a new value to replace it." : undefined}
          >
            <Input.Password
              prefix={<KeyOutlined />}
              placeholder={editingDevice?.has_api_key ? "Leave blank to keep existing key" : "Leave empty if not required"}
            />
          </Form.Item>
        </Form>
      </Modal>
    </PageContainer>
  );
};
