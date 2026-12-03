import React, { useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  Card,
  Typography,
  message,
  Button,
  Space,
  Tag,
  Statistic,
  Row,
  Col,
  Badge,
  Dropdown,
  Modal,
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
  UserOutlined,
  MoreOutlined,
} from "@ant-design/icons";
import { downloadHandshake, deleteHandshake } from "../../services/apiService";
import { Handshake, HandshakeStats } from "../../types/handshake";
import { NO_HANDSHAKES, useHandshakes, useQueryErrorToast } from "../../hooks/queries";
import { RelativeTime } from "../../components/RelativeTime";
import { useDeviceScope } from "../../contexts/DeviceScopeContext";
import { DevicesTag } from "../../components/DeviceScope";
import { DataTable, type ChipFilter } from "../../components/DataTable";
import { MacCell } from "../../components/cells";
import { useSemanticColors } from "../../theme/semantic";
import { PageContainer, PageHeader } from "../../components/layout/PageContainer";
import { offlineEmptyText, useScopeHealth } from "../../components/DeviceHealth";

const { Text } = Typography;

export const HandshakesPage: React.FC = () => {
  const sc = useSemanticColors();
  const queryClient = useQueryClient();
  // [U1] Global device scope (header). Each handshake lives on one device
  // (`_device_id`), so download / delete always go to that device.
  const { deviceId: selectedDeviceId, scope, loading: devicesLoading, deviceName } = useDeviceScope();

  // [F5] Shared query: refreshed by new_handshake events from this device
  // (WebSocketContext invalidates it), by Refresh, and after deletes.
  const handshakesQuery = useHandshakes(selectedDeviceId, { enabled: !devicesLoading });
  const handshakes = handshakesQuery.data ?? NO_HANDSHAKES;
  useQueryErrorToast(handshakesQuery, "Failed to load handshakes");
  const loadHandshakes = () => void queryClient.invalidateQueries({ queryKey: ["handshakes"] });

  const stats = useMemo<HandshakeStats>(() => ({
    total: handshakes.length,
    full_captures: handshakes.filter((h) => h.capture_type === "full").length,
    partial_captures: handshakes.filter((h) => h.capture_type === "partial").length,
    valid_mic: handshakes.filter((h) => h.mic === "valid").length,
    pmkid_count: handshakes.filter((h) => h.pmkid).length,
    networks_captured: new Set(handshakes.map((h) => h.ssid)).size,
    unique_clients: new Set(handshakes.map((h) => h.client_mac)).size,
  }), [handshakes]);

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
    try {
      const result = await downloadHandshake(handshakeId, deviceId);
      message.success(`Downloaded ${result.filename}`);
    } catch (error) {
      message.error((error as Error).message || "Failed to download handshake");
    }
  };

  // [T3] Row ⋯ menu (table column and phone card): download the capture, delete it.
  const handshakeMenu = (record: Handshake) => (
    <Dropdown
      trigger={["click"]}
      placement="bottomRight"
      menu={{
        items: [
          { key: "download", icon: <DownloadOutlined />, label: "Download capture (.pcap)" },
          { type: "divider" },
          { key: "delete", icon: <DeleteOutlined />, label: "Delete…", danger: true },
        ],
        onClick: ({ key }) => {
          if (key === "download") void handleDownload(record.id, record._device_id);
          else
            Modal.confirm({
              title: "Delete this handshake and its capture file?",
              content: record._device_id !== undefined ? `From ${deviceName(record._device_id)}.` : undefined,
              okText: "Delete",
              okButtonProps: { danger: true },
              onOk: () => handleDelete(record.id, record._device_id),
            });
        },
      }}
    >
      <Button type="text" size="small" icon={<MoreOutlined />} aria-label={`Actions for handshake ${record.id}`} />
    </Dropdown>
  );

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
          <MacCell mac={record.ap_mac} />
        </Space>
      ),
      sorter: (a: Handshake, b: Handshake) => a.ssid.localeCompare(b.ssid),
    },
    {
      title: "Client",
      dataIndex: "client_mac",
      key: "client_mac",
      render: (mac: string) => <MacCell mac={mac} />,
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
    ...(scope === "all"
      ? [{
          title: "Device",
          key: "device",
          render: (_: unknown, record: Handshake) => (
            <DevicesTag ids={record._device_id !== undefined ? [record._device_id] : []} />
          ),
        }]
      : []),
    // [T3] Actions last, in a ⋯ menu (download the capture, delete it).
    {
      title: <span className="sr-only">Actions</span>,
      key: "actions",
      width: 48,
      fixed: "right" as const,
      render: (_: unknown, record: Handshake) => handshakeMenu(record),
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

  // [U2] Say why the table is empty: offline device(s), a filter, or nothing yet.
  const health = useScopeHealth();
  // [W1] ?bssid= (from "Watch for handshakes"): only that AP's captures.
  const [searchParams, setSearchParams] = useSearchParams();
  const apFilter = searchParams.get("bssid")?.toLowerCase() ?? null;
  const shownHandshakes = useMemo(
    () => (apFilter ? handshakes.filter((h) => h.ap_mac?.toLowerCase() === apFilter) : handshakes),
    [handshakes, apFilter],
  );
  const clearApFilter = () => {
    const next = new URLSearchParams(searchParams);
    next.delete("bssid");
    setSearchParams(next, { replace: true });
  };

  // [T1] Filter chips (synced to the URL by DataTable, alongside ?bssid=).
  const handshakeFilters = useMemo<ChipFilter<Handshake>[]>(() => [
    {
      key: "capture",
      label: "Capture",
      options: [{ value: "full", label: "Full (4-way)" }, { value: "partial", label: "Partial" }],
      match: (h, v) => h.capture_type === v,
    },
    {
      key: "mic",
      label: "MIC",
      options: [{ value: "valid", label: "Valid" }, { value: "invalid", label: "Invalid" }, { value: "pending", label: "Pending" }],
      match: (h, v) => h.mic === v,
    },
    { key: "pmkid", label: "PMKID", options: [{ value: "yes", label: "Has PMKID" }], match: (h) => !!h.pmkid },
  ], []);

  const emptyText =
    offlineEmptyText(health, "handshakes") ??
    (apFilter
      ? `No handshake from ${apFilter.toUpperCase()} yet. It appears when a client (re)connects to that AP while the device listens on its channel.`
      : "No handshakes captured yet. They appear when a client joins a WPA network the device can hear.");

  return (
    <PageContainer>
        <PageHeader
          icon={<SafetyOutlined />}
          title="WPA/WPA2 Handshake Captures"
          subtitle="Monitor and analyze captured WiFi authentication handshakes"
          extra={<>
              <Button
                type="primary"
                icon={<ReloadOutlined />}
                onClick={() => void handshakesQuery.refetch()}
                loading={handshakesQuery.isFetching}
              >
                Refresh
              </Button>
          </>}
        >
          <Row gutter={16}>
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
        </PageHeader>

        <Card 
          title={
            <Space>
              <Badge count={stats.total} showZero>
                <SafetyOutlined style={{ fontSize: 20 }} />
              </Badge>
              <span>Captured Handshakes</span>
            </Space>
          }
          extra={
            apFilter && (
              <Tag closable onClose={clearApFilter} color="blue">
                AP {apFilter.toUpperCase()}
              </Tag>
            )
          }
        >
          <DataTable<Handshake>
            id="handshakes"
            noun="handshakes"
            rows={shownHandshakes}
            rowKey="id"
            columns={columns}
            loading={handshakesQuery.isLoading}
            emptyText={emptyText}
            search={{ placeholder: "Search SSID, AP or client MAC", text: (h) => `${h.ssid} ${h.ap_mac} ${h.client_mac}` }}
            filters={handshakeFilters}
            exportRow={(h) => ({
              id: h.id,
              ssid: h.ssid,
              ap_mac: h.ap_mac,
              client_mac: h.client_mac,
              capture: h.capture_type,
              messages: h.message_pair,
              mic: h.mic,
              pmkid: !!h.pmkid,
              channel: h.channel,
              encryption: h.encryption,
              captured: h.timestamp,
              device: h._device_id !== undefined ? deviceName(h._device_id) : "",
              file: h.file_path,
            })}
            scrollX={1400}
            mobileRow={(h) => ({
              title: h.ssid || <Text type="secondary">Hidden network</Text>,
              subtitle: <Text code style={{ fontSize: 12 }}>{h.client_mac} → {h.ap_mac}</Text>,
              tags: <>
                <Tag color={getCaptureTypeColor(h.capture_type)} style={{ margin: 0 }}>{h.capture_type}</Tag>
                <Tag style={{ margin: 0 }}>MIC {h.mic}</Tag>
                {h.pmkid && <Tag color="cyan" style={{ margin: 0 }}>PMKID</Tag>}
                <Tag style={{ margin: 0 }}><RelativeTime value={h.timestamp} /></Tag>
                {scope === "all" && h._device_id !== undefined && <DevicesTag ids={[h._device_id]} />}
              </>,
              actions: handshakeMenu(h),
            })}
          />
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
    </PageContainer>
  );
};
