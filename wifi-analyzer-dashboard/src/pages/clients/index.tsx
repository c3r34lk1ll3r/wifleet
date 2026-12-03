import React, { useState, useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import {
  Typography,
  message,
  Button,
  Space,
  Tag,
  Popconfirm,
} from "antd";
import {
  ReloadOutlined,
  UserOutlined,
  DeleteOutlined,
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
import { ClientActionsMenu } from "../../components/EntityActions";
import { DataTable, type ChipFilter } from "../../components/DataTable";
import { offlineEmptyText, useScopeHealth } from "../../components/DeviceHealth";

const { Text } = Typography;

export const ClientsPage: React.FC = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [selectedRowKeys, setSelectedRowKeys] = useState<React.Key[]>([]);
  // [U1] Global device scope (header): one device, or all of them merged.
  const { deviceId: selectedDeviceId, loading: devicesLoading } = useDeviceScope();
  // [T4] Deletes name their target devices; in "All" they reach every device.
  const targets = useScopeTargets();

  // [F5] Shared query: refreshed by new_access_point events from this device
  // (WebSocketContext invalidates it), by Refresh, and after deletes.
  const clientsQuery = useClients(selectedDeviceId, { enabled: !devicesLoading });
  // [T2] A new scope or a Refresh click shows every current row (no "+N new").
  const [refreshNonce, setRefreshNonce] = useState(0);
  const scopeKey = selectedDeviceId ?? "all";
  const clients = clientsQuery.data ?? NO_CLIENTS;
  useQueryErrorToast(clientsQuery, "Failed to load client data");
  const loadClientData = () => void queryClient.invalidateQueries({ queryKey: ["clients"] });

  // [T1] Filter chips (synced to the URL by DataTable).
  const filters = useMemo<ChipFilter<Client>[]>(() => [
    {
      key: "assoc",
      label: "Association",
      options: [{ value: "yes", label: "Associated with an AP" }, { value: "no", label: "Not associated" }],
      match: (c, v) => ((c.associated_aps?.length ?? 0) > 0) === (v === "yes"),
    },
    {
      key: "mac",
      label: "MAC",
      options: [{ value: "random", label: "Randomized" }, { value: "real", label: "Vendor (real)" }],
      match: (c, v) => c.randomized_mac === (v === "random"),
    },
  ], []);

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
    // [W1] Row actions at the end, in a ⋯ menu: details, deauth this client,
    // copy MAC, delete (on the scoped / best device).
    {
      title: <span className="sr-only">Actions</span>,
      key: "actions",
      width: 48,
      fixed: "right" as const,
      render: (_: unknown, record: Client) => (
        <ClientActionsMenu
          client={record}
          deleteTargets={targets.rowTargets(record).map(targets.deviceName).join(", ")}
          onDelete={() => handleDeleteClient(record)}
        />
      ),
    },
  ];

  // [U2] Say why the table is empty: offline device(s), a filter, or nothing yet.
  const health = useScopeHealth();
  const emptyText =
    offlineEmptyText(health, "clients") ??
    "No clients seen yet. Clients appear as devices send probes or join access points.";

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
            <Button type="primary" icon={<ReloadOutlined />} onClick={() => { setRefreshNonce((n) => n + 1); void clientsQuery.refetch(); }} loading={clientsQuery.isFetching}>
              Refresh
            </Button>
        </>}
      >
        <DataTable<Client>
          id="clients"
          noun="clients"
          rows={clients}
          rowKey="client_mac"
          columns={clientColumns}
          loading={clientsQuery.isPending}
          live
          liveResetKey={`${scopeKey}:${refreshNonce}`}
          emptyText={emptyText}
          search={{ placeholder: "Search MAC or vendor", text: (c) => `${c.client_mac} ${c.vendor ?? ""}` }}
          filters={filters}
          exportRow={(c) => ({
            mac: c.client_mac,
            vendor: c.vendor,
            randomized_mac: c.randomized_mac,
            signal_dbm: c.signal_strength,
            associated_aps: c.associated_aps,
            first_seen: c.first_seen,
            last_seen: c.last_seen,
            devices: rowDevices(c).map(targets.deviceName),
          })}
          rowSelection={rowSelection}
          onRow={(record) => ({
            onClick: () => navigate(`/clients/${encodeURIComponent(record.client_mac)}`),
            style: { cursor: "pointer" },
          })}
          scrollX={1000}
          toolbar={selectedRowKeys.length > 0 && (
            <Popconfirm
              title={`Delete ${selectedRowKeys.length} selected clients from ${targets.all ? "every device that saw them" : targets.label}?`}
              onConfirm={handleBulkDelete}
              okText="Delete"
              okButtonProps={{ danger: true }}
            >
              <Button icon={<DeleteOutlined />} danger>
                Delete selected ({selectedRowKeys.length})
              </Button>
            </Popconfirm>
          )}
        />
      </PageHeader>
    </PageContainer>
  );
};
