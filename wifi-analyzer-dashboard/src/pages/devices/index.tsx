// [U4] /devices — the capture devices of this account: add, edit, enable,
// remove, and their live status. Each name opens /devices/:id (controls).
// Moved out of Settings, which keeps profile and preferences.

import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Badge, Button, Popconfirm, Space, Switch, Table, Tooltip, Typography, message } from "antd";
import { DeleteOutlined, DesktopOutlined, EditOutlined, PlusOutlined, SyncOutlined } from "@ant-design/icons";
import { useQueryClient } from "@tanstack/react-query";
import { deleteDevice, updateDevice, type DevicePublic } from "../../services/deviceApi";
import { NO_DEVICES, qk, useDevices, useDevicesHealth } from "../../hooks/queries";
import { getErrorMessage } from "../../utils/errors";
import { PageContainer, PageHeader } from "../../components/layout/PageContainer";
import { RelativeTime } from "../../components/RelativeTime";
import { DeviceFormModal } from "./DeviceFormModal";

const { Text } = Typography;

export const DevicesPage: React.FC = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: devices = NO_DEVICES, isLoading } = useDevices();
  // Status from the shared ping / info polls (the header reads the same).
  const enabledIds = devices.filter((d) => d.enabled).map((d) => d.id);
  const health = useDevicesHealth(enabledIds);
  const healthById = new Map(health.map((h) => [h.id, h]));
  const [modal, setModal] = useState<{ open: boolean; device: DevicePublic | null }>({ open: false, device: null });
  const [rechecking, setRechecking] = useState<number | null>(null);

  const refreshDevices = (id?: number) => {
    void queryClient.invalidateQueries({ queryKey: qk.devices });
    if (id !== undefined) void queryClient.invalidateQueries({ queryKey: qk.device(id) });
  };

  const toggleEnabled = async (device: DevicePublic, enabled: boolean) => {
    try {
      await updateDevice(device.id, { enabled });
      refreshDevices(device.id);
    } catch (err) {
      message.error(getErrorMessage(err) || "Failed to update device");
    }
  };

  const remove = async (device: DevicePublic) => {
    try {
      await deleteDevice(device.id);
      queryClient.removeQueries({ queryKey: qk.device(device.id) });
      refreshDevices();
      message.success(`${device.name} removed`);
    } catch (err) {
      message.error(getErrorMessage(err) || "Failed to remove device");
    }
  };

  const recheck = async (device: DevicePublic) => {
    setRechecking(device.id);
    try {
      await queryClient.refetchQueries({ queryKey: qk.device(device.id) });
    } finally {
      setRechecking(null);
    }
  };

  const columns = [
    {
      title: "Name",
      key: "name",
      render: (_: unknown, d: DevicePublic) => (
        <Space orientation="vertical" size={0}>
          <Link to={`/devices/${d.id}`}>
            <Text strong>{d.name}</Text>
          </Link>
          <Text type="secondary" code style={{ fontSize: 12 }}>
            {d.api_url}
          </Text>
        </Space>
      ),
    },
    {
      title: "Enabled",
      key: "enabled",
      render: (_: unknown, d: DevicePublic) => (
        <Switch
          checked={d.enabled}
          size="small"
          aria-label={`${d.enabled ? "Disable" : "Enable"} ${d.name}`}
          onChange={(v) => toggleEnabled(d, v)}
        />
      ),
    },
    {
      title: "Status",
      key: "status",
      render: (_: unknown, d: DevicePublic) => {
        if (!d.enabled) return <Text type="secondary">Disabled</Text>;
        const h = healthById.get(d.id);
        if (!h || h.online === undefined) return <Text type="secondary">Checking…</Text>;
        if (h.online) {
          return <Badge status="success" text={`Online${h.latencyMs !== undefined ? ` · ${h.latencyMs} ms` : ""}`} />;
        }
        return (
          <Tooltip title={h.hint}>
            <Space orientation="vertical" size={0}>
              <Badge status="error" text={h.error ?? "Offline"} />
              <Text type="secondary" style={{ fontSize: 12 }}>
                {h.lastSeen ? <>last seen <RelativeTime value={h.lastSeen} /></> : "not reached this session"}
              </Text>
            </Space>
          </Tooltip>
        );
      },
    },
    {
      title: "Actions",
      key: "actions",
      render: (_: unknown, d: DevicePublic) => (
        <Space wrap>
          <Button size="small" icon={<DesktopOutlined />} onClick={() => navigate(`/devices/${d.id}`)}>
            Controls
          </Button>
          <Tooltip title={d.enabled ? "Check the connection now" : "Enable the device to check it"}>
            <Button
              size="small"
              icon={<SyncOutlined spin={rechecking === d.id} />}
              disabled={!d.enabled}
              onClick={() => recheck(d)}
              aria-label={`Check ${d.name} now`}
            />
          </Tooltip>
          <Tooltip title="Edit">
            <Button
              size="small"
              icon={<EditOutlined />}
              onClick={() => setModal({ open: true, device: d })}
              aria-label={`Edit ${d.name}`}
            />
          </Tooltip>
          <Popconfirm
            title={`Remove ${d.name}?`}
            description="The dashboard forgets this device; the agent and its data are untouched."
            onConfirm={() => remove(d)}
            okText="Remove"
            okButtonProps={{ danger: true }}
          >
            <Tooltip title="Remove">
              <Button size="small" danger icon={<DeleteOutlined />} aria-label={`Remove ${d.name}`} />
            </Tooltip>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <PageContainer health={false}>
      <PageHeader
        icon={<DesktopOutlined />}
        title="Capture devices"
        subtitle="The agents this account connects to. Open a device for its live controls."
        extra={
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setModal({ open: true, device: null })}>
            Add device
          </Button>
        }
      />
      <Table
        dataSource={devices}
        columns={columns}
        rowKey="id"
        loading={isLoading}
        pagination={false}
        scroll={{ x: 720 }}
        locale={{ emptyText: "No devices yet. Add the agent's address (ending in /api) to get started." }}
      />
      <DeviceFormModal
        open={modal.open}
        device={modal.device}
        onClose={() => setModal({ open: false, device: null })}
      />
    </PageContainer>
  );
};
