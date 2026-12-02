import React, { useState, useEffect, useMemo } from "react";
import { useGetIdentity } from "@refinedev/core";
import { useNavigate } from "react-router-dom";
import {
  Card,
  Table,
  Typography,
  message,
  Button,
  Space,
  Tag,
  Spin,
  Skeleton,
  Popconfirm,
  Input,
  Tooltip,
} from "antd";
import {
  ReloadOutlined,
  WifiOutlined,
  LockOutlined,
  UnlockOutlined,
  EyeOutlined,
  EyeInvisibleOutlined,
  DeleteOutlined,
  SearchOutlined,
  ClearOutlined
} from "@ant-design/icons";
import { fetchAccessPoints, deleteAccessPoint, deleteAllAccessPoints, bulkDeleteAccessPoints } from "../../services/apiService";
import { AuthUser } from "../../services/authProvider";
import { AccessPoint, AccessPointsResponse } from "../../types/accessPoint";
import { signalColumn } from "../../utils/tableColumns";
import { RelativeTime } from "../../components/RelativeTime";
import { DeviceSelector, useSelectedDevice } from "../../components/DeviceSelector";
import { useSemanticColors } from "../../theme/semantic";

const { Title, Text } = Typography;

export const AccessPointsPage: React.FC = () => {
  const sc = useSemanticColors();
  const navigate = useNavigate();
  const { data: user } = useGetIdentity<AuthUser>();
  const [loading, setLoading] = useState(false);
  const [accessPoints, setAccessPoints] = useState<AccessPoint[]>([]);
  const [searchText, setSearchText] = useState("");
  const [selectedRowKeys, setSelectedRowKeys] = useState<React.Key[]>([]);
  // [P2.4] Shared device-selection hook (persisted to localStorage).
  const { selectedDeviceId, setSelectedDeviceId, devices, loading: devicesLoading } =
    useSelectedDevice();
  // [T4] Name the device in destructive confirmations — deletes are per-device.
  const selectedDeviceName = devices.find((d) => d.id === selectedDeviceId)?.name;

  const loadAccessPoints = async () => {
    if (!user) return;

    setLoading(true);
    try {
      const response: AccessPointsResponse = await fetchAccessPoints(selectedDeviceId);
      setAccessPoints(response.access_points || []);
    } catch (error) {
      message.error((error as Error).message || "Failed to load access points");
      setAccessPoints([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAccessPoints();

    // Listen for WebSocket notifications.
    // [P3.7] The WS context tags every notification with `_device_id`. Refresh only
    // when the notification originates from the currently-selected device — avoids
    // refetching the same view when other sensors fire events.
    const handleWsNotification = (event: any) => {
      const notification = event.detail;
      if (notification.type !== 'new_access_point') return;
      if (selectedDeviceId !== undefined && notification._device_id !== selectedDeviceId) return;
      loadAccessPoints();
    };

    window.addEventListener('ws-notification', handleWsNotification);
    return () => {
      window.removeEventListener('ws-notification', handleWsNotification);
    };
    // Re-fetch when the selected device changes so the table reflects the new sensor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, selectedDeviceId]);

  const filteredAccessPoints = useMemo(() => {
    if (!searchText) return accessPoints;
    const lower = searchText.toLowerCase();
    return accessPoints.filter(
      (ap) =>
        ap.ssid.toLowerCase().includes(lower) ||
        ap.bssid.toLowerCase().includes(lower) ||
        (ap.ssid_hidden && "hidden network".includes(lower))
    );
  }, [accessPoints, searchText]);

  const handleDeleteAp = async (record: AccessPoint) => {
    try {
      await deleteAccessPoint(record.bssid, (record as any)._best_device_id);
      message.success("Access point deleted");
      loadAccessPoints();
    } catch (error) {
      message.error((error as Error).message || "Failed to delete access point");
    }
  };

  const handleDeleteAll = async () => {
    try {
      // [P2.5] Route the bulk delete to the currently-selected device. Previously
      // this was unscoped and always hit the proxy's default (devices[0]).
      await deleteAllAccessPoints(selectedDeviceId);
      message.success("All access points deleted");
      setSelectedRowKeys([]);
      loadAccessPoints();
    } catch (error) {
      message.error((error as Error).message || "Failed to delete all access points");
    }
  };

  const handleBulkDelete = async () => {
    try {
      // [P2.5] Same device-scoping fix for the selected-rows bulk delete.
      await bulkDeleteAccessPoints(selectedRowKeys as string[], selectedDeviceId);
      message.success(`Deleted ${selectedRowKeys.length} access points`);
      setSelectedRowKeys([]);
      loadAccessPoints();
    } catch (error) {
      message.error((error as Error).message || "Failed to delete selected access points");
    }
  };

  const getSecurityIcon = (security: string) => {
    const lowerSec = security.toLowerCase();
    if (lowerSec.includes("open") || lowerSec.includes("none")) {
      return <UnlockOutlined style={{ color: sc.tone("critical") }} />;
    }
    return <LockOutlined style={{ color: sc.tone("good") }} />;
  };

  const columns = [
    {
      title: "Actions",
      key: "actions",
      render: (_: any, record: AccessPoint) => (
        <div onClick={(e) => e.stopPropagation()}>
          <Space>
            <Tooltip title="View details">
              <Button
                type="link"
                icon={<EyeOutlined />}
                aria-label={`View details for ${record.ssid || record.bssid}`}
                onClick={() => navigate(`/access-points/${encodeURIComponent(record.bssid)}`)}
              />
            </Tooltip>
            <Popconfirm title="Delete this access point?" onConfirm={() => handleDeleteAp(record)}>
              <Tooltip title="Delete">
                <Button icon={<DeleteOutlined />} size="small" danger aria-label={`Delete ${record.ssid || record.bssid}`} />
              </Tooltip>
            </Popconfirm>
          </Space>
        </div>
      ),
    },
    {
      title: "SSID",
      dataIndex: "ssid",
      key: "ssid",
      render: (text: string, record: AccessPoint) => (
        <Space>
          <WifiOutlined />
          {text ? (
            <strong>{text}</strong>
          ) : (
            <Text type="secondary" italic>Hidden Network</Text>
          )}
          {record.ssid_hidden && (
            <Tag color="orange" icon={<EyeInvisibleOutlined />}>Hidden</Tag>
          )}
          {record.ssid_discovered_via && (
            <Tag color="cyan" style={{ fontSize: 10 }}>via {record.ssid_discovered_via}</Tag>
          )}
        </Space>
      ),
      sorter: (a: AccessPoint, b: AccessPoint) => a.ssid.localeCompare(b.ssid),
    },
    {
      title: "BSSID",
      dataIndex: "bssid",
      key: "bssid",
      render: (text: string) => <Text code>{text}</Text>,
    },
    {
      title: "Frequency",
      dataIndex: "frequency",
      key: "frequency",
      render: (freq: number) => `${freq} MHz`,
      sorter: (a: AccessPoint, b: AccessPoint) => a.frequency - b.frequency,
    },
    {
      title: "Channel",
      dataIndex: "channel",
      key: "channel",
      render: (channel: number) => <Tag color="blue">{channel}</Tag>,
      sorter: (a: AccessPoint, b: AccessPoint) => a.channel - b.channel,
    },
    signalColumn<AccessPoint>("Signal Strength"),
    {
      title: "Security",
      dataIndex: "security",
      key: "security",
      render: (security: string) => (
        <Space>
          {getSecurityIcon(security)}
          {security}
        </Space>
      ),
    },
    {
      title: "Bandwidth",
      dataIndex: "bandwidth",
      key: "bandwidth",
    },
    {
      title: "Last Time",
      dataIndex: "last_seen",
      key: "last_seen",
      render: (lastSeen: string) => <RelativeTime value={lastSeen} />,
      sorter: (a: AccessPoint, b: AccessPoint) => {
        if (!a.last_seen) return 1;
        if (!b.last_seen) return -1;
        return new Date(a.last_seen).getTime() - new Date(b.last_seen).getTime();
      },
    },
  ];

  const rowSelection = {
    selectedRowKeys,
    onChange: (keys: React.Key[]) => setSelectedRowKeys(keys),
  };

  return (
    <div style={{ padding: 24 }}>
      <Card>
        <Space orientation="vertical" size="large" style={{ width: "100%" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
            <div style={{ minWidth: 0, flex: "1 1 240px" }}>
              <Title level={2} style={{ margin: 0 }}>
                <WifiOutlined /> Access Points Detected
              </Title>
              <Text type="secondary">
                {accessPoints.length} access point{accessPoints.length !== 1 ? "s" : ""} found
              </Text>
            </div>
            <Space wrap>
              {/* [P2.4] Device picker — re-fetches the AP list when changed. */}
              <DeviceSelector
                value={selectedDeviceId}
                onChange={setSelectedDeviceId}
                devices={devices}
                loading={devicesLoading}
              />
              <Popconfirm
                title={`Delete all access points on ${selectedDeviceName ?? "this device"}?`}
                description={`Removes every access point ${selectedDeviceName ?? "the device"} has recorded. Other devices are not affected. This cannot be undone.`}
                onConfirm={handleDeleteAll}
                okText="Delete All"
                okButtonProps={{ danger: true }}
              >
                <Button
                  icon={<ClearOutlined />}
                  danger
                  disabled={accessPoints.length === 0 || selectedDeviceId === undefined}
                >
                  Delete All
                </Button>
              </Popconfirm>
              <Button
                type="primary"
                icon={<ReloadOutlined />}
                onClick={loadAccessPoints}
                loading={loading}
              >
                Refresh
              </Button>
            </Space>
          </div>

          <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
            <Input
              placeholder="Search by SSID or BSSID..."
              prefix={<SearchOutlined />}
              allowClear
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              style={{ maxWidth: 400 }}
            />
            {selectedRowKeys.length > 0 && (
              <Popconfirm
                title={`Delete ${selectedRowKeys.length} selected access points from ${selectedDeviceName ?? "this device"}?`}
                onConfirm={handleBulkDelete}
                okText="Delete"
                okButtonProps={{ danger: true }}
              >
                <Button icon={<DeleteOutlined />} danger>
                  Delete Selected ({selectedRowKeys.length})
                </Button>
              </Popconfirm>
            )}
          </div>

          <Spin spinning={loading && accessPoints.length > 0}>
            {loading && accessPoints.length === 0 ? (
              <Skeleton active paragraph={{ rows: 8 }} />
            ) : (
            <Table
              dataSource={filteredAccessPoints}
              columns={columns}
              rowKey="bssid"
              rowSelection={rowSelection}
              onRow={(record) => ({
                onClick: () => navigate(`/access-points/${encodeURIComponent(record.bssid)}`),
                style: { cursor: "pointer" },
              })}
              pagination={{
                pageSize: 10,
                showSizeChanger: true,
                showTotal: (total) => `Total ${total} access points`,
              }}
              scroll={{ x: 1000 }}
            />
            )}
          </Spin>

        </Space>
      </Card>
    </div>
  );
};
