import React, { useState, useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import {
  Table,
  Typography,
  message,
  Button,
  Space,
  Tag,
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
import { deleteAccessPoint, deleteAllAccessPoints, bulkDeleteAccessPoints } from "../../services/apiService";
import { AccessPoint } from "../../types/accessPoint";
import { NO_APS, useAccessPoints, useQueryErrorToast } from "../../hooks/queries";
import { signalColumn } from "../../utils/tableColumns";
import { RelativeTime } from "../../components/RelativeTime";
import { useDeviceScope } from "../../contexts/DeviceScopeContext";
import { DevicesTag, groupByDevice, rowDevices, runOnDevices, useScopeTargets } from "../../components/DeviceScope";
import { useSemanticColors } from "../../theme/semantic";
import { PageContainer, PageHeader } from "../../components/layout/PageContainer";
import { offlineEmptyText, useScopeHealth } from "../../components/DeviceHealth";

const { Text } = Typography;

export const AccessPointsPage: React.FC = () => {
  const sc = useSemanticColors();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchText, setSearchText] = useState("");
  const [selectedRowKeys, setSelectedRowKeys] = useState<React.Key[]>([]);
  // [U1] Global device scope (header): one device, or all of them merged.
  const { deviceId: selectedDeviceId, loading: devicesLoading } = useDeviceScope();
  // [T4] Deletes name their target devices; in "All" they reach every device.
  const targets = useScopeTargets();

  // [F5] Shared query: refreshed by new_access_point events from this device
  // (WebSocketContext invalidates it), by Refresh, and after deletes.
  const apsQuery = useAccessPoints(selectedDeviceId, { enabled: !devicesLoading });
  const accessPoints = apsQuery.data ?? NO_APS;
  useQueryErrorToast(apsQuery, "Failed to load access points");
  // Deletes change the 'all' scope (and the dashboard) too: invalidate every scope.
  const loadAccessPoints = () => void queryClient.invalidateQueries({ queryKey: ["aps"] });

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

  // Report per-device failures by name instead of a blanket success.
  const report = (failed: number[], ok: string, fail: string) => {
    if (failed.length === 0) message.success(ok);
    else message.warning(`${fail} on: ${failed.map(targets.deviceName).join(", ")}`);
  };

  const handleDeleteAp = async (record: AccessPoint) => {
    const failed = await runOnDevices(targets.rowTargets(record), (id) => deleteAccessPoint(record.bssid, id));
    report(failed, "Access point deleted", "Access point not deleted");
    loadAccessPoints();
  };

  const handleDeleteAll = async () => {
    const failed = await runOnDevices(targets.targetIds, (id) => deleteAllAccessPoints(id));
    report(failed, "All access points deleted", "Access points not deleted");
    setSelectedRowKeys([]);
    loadAccessPoints();
  };

  const handleBulkDelete = async () => {
    const selected = new Set(selectedRowKeys);
    const byDevice = groupByDevice(accessPoints.filter((ap) => selected.has(ap.bssid)), targets.rowTargets);
    const failed = await runOnDevices([...byDevice.keys()], (id) =>
      bulkDeleteAccessPoints(byDevice.get(id)!.map((ap) => ap.bssid), id),
    );
    report(failed, `Deleted ${selectedRowKeys.length} access points`, "Selected access points not deleted");
    setSelectedRowKeys([]);
    loadAccessPoints();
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
            <Popconfirm
              title="Delete this access point?"
              description={`From ${targets.rowTargets(record).map(targets.deviceName).join(", ") || "no device"}.`}
              onConfirm={() => handleDeleteAp(record)}
            >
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
    // [U1] Which sensors saw the AP — only meaningful when merging devices.
    ...(targets.all
      ? [{
          title: "Devices",
          key: "devices",
          render: (_: unknown, record: AccessPoint) => <DevicesTag ids={rowDevices(record)} />,
        }]
      : []),
  ];

  const rowSelection = {
    selectedRowKeys,
    onChange: (keys: React.Key[]) => setSelectedRowKeys(keys),
  };

  // [U2] Say why the table is empty: offline device(s), a filter, or nothing yet.
  const health = useScopeHealth();
  const emptyText =
    offlineEmptyText(health, "access points") ??
    (accessPoints.length > 0 ? "No access points match the search." : "No access points captured yet. Start a scan on a device to discover networks.");

  return (
    <PageContainer>
      <PageHeader
        icon={<WifiOutlined />}
        title="Access Points Detected"
        subtitle={`${accessPoints.length} access point${accessPoints.length !== 1 ? "s" : ""} found`}
        extra={<>
              <Popconfirm
                title={`Delete all access points on ${targets.label}?`}
                description={targets.all
                  ? "Removes every access point each device has recorded. This cannot be undone."
                  : `Removes every access point ${targets.label} has recorded. Other devices are not affected. This cannot be undone.`}
                onConfirm={handleDeleteAll}
                okText="Delete All"
                okButtonProps={{ danger: true }}
              >
                <Button
                  icon={<ClearOutlined />}
                  danger
                  disabled={accessPoints.length === 0 || targets.targetIds.length === 0}
                >
                  Delete All
                </Button>
              </Popconfirm>
              <Button
                type="primary"
                icon={<ReloadOutlined />}
                onClick={() => void apsQuery.refetch()}
                loading={apsQuery.isFetching}
              >
                Refresh
              </Button>
        </>}
      >
        <Space orientation="vertical" size="large" style={{ width: "100%" }}>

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
                title={`Delete ${selectedRowKeys.length} selected access points from ${targets.all ? "every device that saw them" : targets.label}?`}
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

          {/* Skeleton only for the first load of a scope; background refreshes
              (live events) update the rows in place. */}
            {apsQuery.isLoading ? (
              <Skeleton active paragraph={{ rows: 8 }} />
            ) : (
            <Table
              locale={{ emptyText }}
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

        </Space>
      </PageHeader>
    </PageContainer>
  );
};
