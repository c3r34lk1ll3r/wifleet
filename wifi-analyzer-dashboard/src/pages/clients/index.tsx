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
import { fetchClients, deleteClient, deleteAllClients, bulkDeleteClients } from "../../services/apiService";
import { AuthUser } from "../../services/authProvider";
import { Client, ClientsResponse } from "../../types/client";
import { signalColumn } from "../../utils/tableColumns";
import { lookupVendor } from "../../utils/oui";
import { RelativeTime } from "../../components/RelativeTime";
import { DeviceSelector, useSelectedDevice } from "../../components/DeviceSelector";

const { Title, Text } = Typography;

export const ClientsPage: React.FC = () => {
  const navigate = useNavigate();
  const { data: user } = useGetIdentity<AuthUser>();
  const [loading, setLoading] = useState(false);
  const [clients, setClients] = useState<Client[]>([]);
  const [searchText, setSearchText] = useState("");
  const [onlyAssociated, setOnlyAssociated] = useState(false);
  const [selectedRowKeys, setSelectedRowKeys] = useState<React.Key[]>([]);
  // [P2.4] Shared device-selection hook.
  const { selectedDeviceId, setSelectedDeviceId, devices, loading: devicesLoading } =
    useSelectedDevice();
  // [T4] Name the device in destructive confirmations — deletes are per-device.
  const selectedDeviceName = devices.find((d) => d.id === selectedDeviceId)?.name;

  const loadClientData = async () => {
    if (!user) return;

    setLoading(true);
    try {
      const response: ClientsResponse = await fetchClients(selectedDeviceId);
      setClients(response.clients || []);
    } catch (error) {
      message.error((error as Error).message || "Failed to load client data");
      setClients([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadClientData();

    // [P3.7] Only refresh when the notification belongs to the active device.
    const handleWsNotification = (event: any) => {
      const n = event.detail;
      if (selectedDeviceId !== undefined && n?._device_id !== undefined && n._device_id !== selectedDeviceId) return;
      loadClientData();
    };
    window.addEventListener('ws-notification', handleWsNotification);
    return () => window.removeEventListener('ws-notification', handleWsNotification);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, selectedDeviceId]);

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

  const handleDeleteClient = async (record: Client) => {
    try {
      await deleteClient(record.client_mac, (record as any)._best_device_id);
      message.success("Client deleted");
      loadClientData();
    } catch (error) {
      message.error((error as Error).message || "Failed to delete client");
    }
  };

  const handleDeleteAll = async () => {
    try {
      // [P2.5] Scope bulk delete to the selected device.
      await deleteAllClients(selectedDeviceId);
      message.success("All clients deleted");
      setSelectedRowKeys([]);
      loadClientData();
    } catch (error) {
      message.error((error as Error).message || "Failed to delete all clients");
    }
  };

  const handleBulkDelete = async () => {
    try {
      // [P2.5] Scope selected-rows bulk delete to the selected device.
      await bulkDeleteClients(selectedRowKeys as string[], selectedDeviceId);
      message.success(`Deleted ${selectedRowKeys.length} clients`);
      setSelectedRowKeys([]);
      loadClientData();
    } catch (error) {
      message.error((error as Error).message || "Failed to delete selected clients");
    }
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
            <Popconfirm title="Delete this client?" onConfirm={() => handleDeleteClient(record)}>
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
  ];

  return (
    <div style={{ padding: 24 }}>
      <Card>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, flexWrap: 'wrap', gap: 12 }}>
          <div style={{ minWidth: 0, flex: '1 1 240px' }}>
            <Title level={2} style={{ margin: 0 }}>
              <UserOutlined style={{ marginRight: 8 }} />
              Client Activity
            </Title>
            <Text type="secondary">Active WiFi clients detected</Text>
          </div>
          <Space wrap>
            {/* [P2.4] Device picker. */}
            <DeviceSelector
              value={selectedDeviceId}
              onChange={setSelectedDeviceId}
              devices={devices}
              loading={devicesLoading}
            />
            <Popconfirm
              title={`Delete all clients on ${selectedDeviceName ?? "this device"}?`}
              description={`Removes every client ${selectedDeviceName ?? "the device"} has recorded. Other devices are not affected. This cannot be undone.`}
              onConfirm={handleDeleteAll}
              okText="Delete All"
              okButtonProps={{ danger: true }}
            >
              <Button
                icon={<ClearOutlined />}
                danger
                disabled={clients.length === 0 || selectedDeviceId === undefined}
              >
                Delete All
              </Button>
            </Popconfirm>
            <Button type="primary" icon={<ReloadOutlined />} onClick={loadClientData} loading={loading}>
              Refresh
            </Button>
          </Space>
        </div>

        <div style={{ display: "flex", gap: 12, alignItems: "center", marginBottom: 16 }}>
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
              title={`Delete ${selectedRowKeys.length} selected clients from ${selectedDeviceName ?? "this device"}?`}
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

        <Spin spinning={loading && clients.length > 0}>
          {loading && clients.length === 0 ? (
            <Skeleton active paragraph={{ rows: 8 }} />
          ) : (
          <Table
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
        </Spin>
      </Card>
    </div>
  );
};
