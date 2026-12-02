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
  Checkbox,
  Tooltip,
} from "antd";
import {
  ReloadOutlined,
  UserOutlined,
  EyeOutlined,
  DeleteOutlined,
  SearchOutlined,
  ClearOutlined,
} from "@ant-design/icons";
import { deleteClient, deleteAllClients, bulkDeleteClients } from "../../services/apiService";
import { Client } from "../../types/client";
import { NO_CLIENTS, useClients, useQueryErrorToast } from "../../hooks/queries";
import { signalColumn } from "../../utils/tableColumns";
import { lookupVendor } from "../../utils/oui";
import { RelativeTime } from "../../components/RelativeTime";
import { useDeviceScope } from "../../contexts/DeviceScopeContext";
import { DevicesTag, groupByDevice, rowDevices, runOnDevices, useScopeTargets } from "../../components/DeviceScope";
import { PageContainer, PageHeader } from "../../components/layout/PageContainer";
import { offlineEmptyText, useScopeHealth } from "../../components/DeviceHealth";

const { Text } = Typography;

export const ClientsPage: React.FC = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchText, setSearchText] = useState("");
  const [onlyAssociated, setOnlyAssociated] = useState(false);
  const [selectedRowKeys, setSelectedRowKeys] = useState<React.Key[]>([]);
  // [U1] Global device scope (header): one device, or all of them merged.
  const { deviceId: selectedDeviceId, loading: devicesLoading } = useDeviceScope();
  // [T4] Deletes name their target devices; in "All" they reach every device.
  const targets = useScopeTargets();

  // [F5] Shared query: refreshed by new_access_point events from this device
  // (WebSocketContext invalidates it), by Refresh, and after deletes.
  const clientsQuery = useClients(selectedDeviceId, { enabled: !devicesLoading });
  const clients = clientsQuery.data ?? NO_CLIENTS;
  useQueryErrorToast(clientsQuery, "Failed to load client data");
  const loadClientData = () => void queryClient.invalidateQueries({ queryKey: ["clients"] });

  const filteredClients = useMemo(() => {
    let result = clients;
    if (onlyAssociated) {
      result = result.filter((c) => (c.associated_aps?.length ?? 0) > 0);
    }
    if (searchText) {
      const lower = searchText.toLowerCase();
      result = result.filter(
        (c) =>
          c.client_mac.toLowerCase().includes(lower) ||
          (c.vendor && c.vendor.toLowerCase().includes(lower))
      );
    }
    return result;
  }, [clients, searchText, onlyAssociated]);

  // Report per-device failures by name instead of a blanket success.
  const report = (failed: number[], ok: string, fail: string) => {
    if (failed.length === 0) message.success(ok);
    else message.warning(`${fail} on: ${failed.map(targets.deviceName).join(", ")}`);
  };

  const handleDeleteClient = async (record: Client) => {
    const failed = await runOnDevices(targets.rowTargets(record), (id) => deleteClient(record.client_mac, id));
    report(failed, "Client deleted", "Client not deleted");
    loadClientData();
  };

  const handleDeleteAll = async () => {
    const failed = await runOnDevices(targets.targetIds, (id) => deleteAllClients(id));
    report(failed, "All clients deleted", "Clients not deleted");
    setSelectedRowKeys([]);
    loadClientData();
  };

  const handleBulkDelete = async () => {
    const selected = new Set(selectedRowKeys);
    const byDevice = groupByDevice(clients.filter((c) => selected.has(c.client_mac)), targets.rowTargets);
    const failed = await runOnDevices([...byDevice.keys()], (id) =>
      bulkDeleteClients(byDevice.get(id)!.map((c) => c.client_mac), id),
    );
    report(failed, `Deleted ${selectedRowKeys.length} clients`, "Selected clients not deleted");
    setSelectedRowKeys([]);
    loadClientData();
  };

  const rowSelection = {
    selectedRowKeys,
    onChange: (keys: React.Key[]) => setSelectedRowKeys(keys),
  };

  const clientColumns = [
    {
      title: "Actions",
      key: "actions",
      render: (_: any, record: Client) => (
        <div onClick={(e) => e.stopPropagation()}>
          <Space>
            <Tooltip title="View details">
              <Button
                type="link"
                icon={<EyeOutlined />}
                aria-label={`View details for ${record.client_mac}`}
                onClick={() => navigate(`/clients/${encodeURIComponent(record.client_mac)}`, { state: { deviceId: record._detected_by?.[0] } })}
              />
            </Tooltip>
            <Popconfirm
              title="Delete this client?"
              description={`From ${targets.rowTargets(record).map(targets.deviceName).join(", ") || "no device"}.`}
              onConfirm={() => handleDeleteClient(record)}
            >
              <Tooltip title="Delete">
                <Button icon={<DeleteOutlined />} size="small" danger aria-label={`Delete client ${record.client_mac}`} />
              </Tooltip>
            </Popconfirm>
          </Space>
        </div>
      ),
    },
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
      title: "Vendor",
      key: "vendor",
      render: (_: any, record: Client) => {
        const v = record.vendor || lookupVendor(record.client_mac);
        return v ? <Tag color="geekblue">{v}</Tag> : <Text type="secondary">—</Text>;
      },
    },
    {
      title: "Associated APs",
      dataIndex: "associated_aps",
      key: "associated_aps",
      render: (aps: string[]) => (
        <Tag color={aps.length > 0 ? "green" : "default"}>
          {aps.length} AP{aps.length !== 1 ? 's' : ''}
        </Tag>
      ),
    },
    signalColumn<Client>("Signal"),
    {
      title: "Randomized MAC",
      dataIndex: "randomized_mac",
      key: "randomized_mac",
      render: (randomized: boolean) => (
        <Tag color={randomized ? "orange" : "green"}>
          {randomized ? "Yes" : "No"}
        </Tag>
      ),
    },
    {
      title: "First Seen",
      dataIndex: "first_seen",
      key: "first_seen",
      render: (timestamp: string) => <RelativeTime value={timestamp} />,
    },
    {
      title: "Last Seen",
      dataIndex: "last_seen",
      key: "last_seen",
      render: (timestamp: string) => <RelativeTime value={timestamp} />,
    },
    // [U1] Which sensors saw the client — only meaningful when merging devices.
    ...(targets.all
      ? [{
          title: "Devices",
          key: "devices",
          render: (_: unknown, record: Client) => <DevicesTag ids={rowDevices(record)} />,
        }]
      : []),
  ];

  // [U2] Say why the table is empty: offline device(s), a filter, or nothing yet.
  const health = useScopeHealth();
  const emptyText =
    offlineEmptyText(health, "clients") ??
    (clients.length > 0 ? "No clients match the filters." : "No clients seen yet. Clients appear as devices send probes or join access points.");

  return (
    <PageContainer>
      <PageHeader
        icon={<UserOutlined />}
        title="Client Activity"
        subtitle="Active WiFi clients detected"
        extra={<>
            <Popconfirm
              title={`Delete all clients on ${targets.label}?`}
              description={targets.all
                ? "Removes every client each device has recorded. This cannot be undone."
                : `Removes every client ${targets.label} has recorded. Other devices are not affected. This cannot be undone.`}
              onConfirm={handleDeleteAll}
              okText="Delete All"
              okButtonProps={{ danger: true }}
            >
              <Button
                icon={<ClearOutlined />}
                danger
                disabled={clients.length === 0 || targets.targetIds.length === 0}
              >
                Delete All
              </Button>
            </Popconfirm>
            <Button type="primary" icon={<ReloadOutlined />} onClick={() => void clientsQuery.refetch()} loading={clientsQuery.isFetching}>
              Refresh
            </Button>
        </>}
      >
        <div style={{ display: "flex", gap: 12, alignItems: "center", marginBottom: 16, flexWrap: "wrap" }}>
          <Input
            placeholder="Search by MAC address or vendor..."
            prefix={<SearchOutlined />}
            allowClear
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            style={{ maxWidth: 400 }}
          />
          <Checkbox
            checked={onlyAssociated}
            onChange={(e) => setOnlyAssociated(e.target.checked)}
          >
            Only clients associated with an AP
          </Checkbox>
          {selectedRowKeys.length > 0 && (
            <Popconfirm
              title={`Delete ${selectedRowKeys.length} selected clients from ${targets.all ? "every device that saw them" : targets.label}?`}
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

        {/* Skeleton only for a scope's first load; refreshes update rows in place. */}
        {clientsQuery.isLoading ? (
            <Skeleton active paragraph={{ rows: 8 }} />
          ) : (
          <Table
            locale={{ emptyText }}
            dataSource={filteredClients}
            columns={clientColumns}
            rowKey="client_mac"
            rowSelection={rowSelection}
            onRow={(record) => ({
              onClick: () => navigate(`/clients/${encodeURIComponent(record.client_mac)}`),
              style: { cursor: "pointer" },
            })}
            pagination={{
              pageSize: 10,
              showSizeChanger: true,
              showTotal: (total) => `Total ${total} clients`,
            }}
            scroll={{ x: 900 }}
          />
          )}
      </PageHeader>
    </PageContainer>
  );
};
