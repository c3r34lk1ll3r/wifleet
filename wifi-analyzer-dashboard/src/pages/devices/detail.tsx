// [U4] /devices/:id — one device's live controls (scan, interfaces, capture
// filter, channel and hopping), formerly a collapsed panel in Settings.

import React, { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Alert, Badge, Button, Result, Space, Tooltip } from "antd";
import { AimOutlined, DesktopOutlined, EditOutlined } from "@ant-design/icons";
import { NO_DEVICES, useDevices, useDevicesHealth } from "../../hooks/queries";
import { useDeviceScope } from "../../contexts/DeviceScopeContext";
import { PageContainer, PageHeader } from "../../components/layout/PageContainer";
import { RelativeTime } from "../../components/RelativeTime";
import { DeviceControlCard } from "./DeviceControls";
import { DeviceFormModal } from "./DeviceFormModal";

export const DeviceDetailPage: React.FC = () => {
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const deviceId = Number(id);
  const { data: devices = NO_DEVICES, isLoading } = useDevices();
  const device = devices.find((d) => d.id === deviceId);
  const [health] = useDevicesHealth(device?.enabled ? [deviceId] : []);
  const { scope, setScope, isMulti } = useDeviceScope();
  const [editing, setEditing] = useState(false);
  const back = { label: "Devices", onClick: () => navigate("/devices") };

  if (!device) {
    return (
      <PageContainer health={false}>
        <PageHeader back={back} icon={<DesktopOutlined />} title="Device" />
        {!isLoading && (
          <Result
            status="404"
            title="Device not found"
            subTitle="It may have been removed, or it belongs to another account."
            extra={<Button onClick={back.onClick}>Back to devices</Button>}
          />
        )}
      </PageContainer>
    );
  }

  const status = !device.enabled ? (
    <Badge status="default" text="Disabled" />
  ) : health?.online === undefined ? (
    <Badge status="processing" text="Checking…" />
  ) : health.online ? (
    <Badge status="success" text={`Online${health.latencyMs !== undefined ? ` · ${health.latencyMs} ms` : ""}`} />
  ) : (
    <Tooltip title={health.hint}>
      <Badge status="error" text={health.error ?? "Offline"} />
    </Tooltip>
  );

  return (
    <PageContainer health={false}>
      <PageHeader
        breadcrumb={[{ title: "Devices", to: "/devices" }, { title: device.name }]}
        icon={<DesktopOutlined />}
        title={device.name}
        subtitle={<Space size={12} wrap>{status}<span>{device.api_url}</span></Space>}
        extra={
          <>
            {isMulti && device.enabled && (
              <Tooltip title="Pages show only this device (the header's scope)">
                <Button
                  icon={<AimOutlined />}
                  type={scope === device.id ? "primary" : "default"}
                  onClick={() => setScope(scope === device.id ? "all" : device.id)}
                >
                  {scope === device.id ? "Showing only this device" : "Show only this device"}
                </Button>
              </Tooltip>
            )}
            <Button icon={<EditOutlined />} onClick={() => setEditing(true)}>
              Edit
            </Button>
          </>
        }
      />

      {!device.enabled ? (
        <Alert
          type="info"
          showIcon
          title="This device is disabled"
          description="Enable it on the Devices page to use its controls."
          action={<Button size="small" onClick={back.onClick}>Devices</Button>}
        />
      ) : (
        <>
          {health?.online === false && (
            <Alert
              type="error"
              showIcon
              title={`${device.name} is unreachable${health.error ? `: ${health.error}` : ""}`}
              description={
                <>
                  {health.hint}{" "}
                  {health.lastSeen && <>Last seen <RelativeTime value={health.lastSeen} />.</>}
                </>
              }
            />
          )}
          <DeviceControlCard key={device.id} device={device} />
        </>
      )}

      <DeviceFormModal open={editing} device={device} onClose={() => setEditing(false)} />
    </PageContainer>
  );
};
