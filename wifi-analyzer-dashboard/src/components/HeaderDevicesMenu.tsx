// [U3] One "Devices 1/2 online" button in the header instead of a scrolling
// row of pills. The popover lists every enabled device with status, channel,
// hopping and latency; each row can narrow the page scope to that device
// (U1) or open its device page (/devices/:id).
//
// The button's count reads the shared ping / info polls (useDevicesHealth);
// a row's channel / hopping details are only fetched while the list is open.

import React, { useState } from "react";
import { Badge, Button, Divider, Empty, Popover, Space, Tooltip, Typography, theme } from "antd";
import { AimOutlined, SettingOutlined, SignalFilled } from "@ant-design/icons";
import { useNavigate } from "react-router-dom";
import type { DevicePublic } from "../services/deviceApi";
import { useDeviceInfo, useDevicesHealth, useHoppingStatus, usePing } from "../hooks/queries";
import { useDeviceScope } from "../contexts/DeviceScopeContext";
import { useSemanticColors } from "../theme/semantic";

const { Text } = Typography;

const Dot: React.FC<{ color: string }> = ({ color }) => (
  <span
    aria-hidden
    style={{ width: 8, height: 8, borderRadius: "50%", background: color, flexShrink: 0, display: "inline-block" }}
  />
);

const DeviceRow: React.FC<{ device: DevicePublic; onDone: () => void }> = ({ device, onDone }) => {
  const sc = useSemanticColors();
  const { token } = theme.useToken();
  const navigate = useNavigate();
  const { scope, setScope, isMulti } = useDeviceScope();
  const { data: info = null } = useDeviceInfo(device.id);
  const { data: hopping = null } = useHoppingStatus(device.id);
  const { data: ping = null } = usePing(device.id);

  const online = ping?.online ?? !!info;
  const checking = !ping && !info;
  const chan = info?.current_channel ?? null;
  const isHopping = hopping?.is_hopping ?? false;
  const latency = ping?.latency_ms ?? null;
  const status = checking ? "checking…" : online ? "online" : "offline";
  const inScope = scope === device.id;

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 10,
        padding: "8px 4px",
        borderRadius: token.borderRadius,
        background: inScope ? token.colorPrimaryBg : undefined,
      }}
    >
      <Dot color={sc.tone(checking ? "neutral" : !online ? "critical" : isHopping ? "good" : "info")} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <Text strong ellipsis>{device.name}</Text>
        <div>
          <Text type="secondary" style={{ fontSize: 12 }}>
            {status}
            {online && chan !== null && <> · ch {chan}</>}
            {online && isHopping && (
              <> · <SignalFilled style={{ fontSize: 11 }} /> hopping</>
            )}
            {online && latency !== null && <> · {latency.toFixed(0)} ms</>}
          </Text>
        </div>
      </div>
      {isMulti && (
        <Tooltip title={inScope ? "Pages already show only this device" : "Show only this device on every page"}>
          <Button
            size="small"
            type={inScope ? "primary" : "text"}
            icon={<AimOutlined />}
            aria-label={`Show only ${device.name}`}
            aria-pressed={inScope}
            onClick={() => {
              setScope(inScope ? "all" : device.id);
              onDone();
            }}
          />
        </Tooltip>
      )}
      <Tooltip title="Device page: controls and settings">
        <Button
          size="small"
          type="text"
          icon={<SettingOutlined />}
          aria-label={`Open ${device.name}`}
          onClick={() => {
            navigate(`/devices/${device.id}`);
            onDone();
          }}
        />
      </Tooltip>
    </div>
  );
};

export const HeaderDevicesMenu: React.FC<{ compact?: boolean }> = ({ compact }) => {
  const sc = useSemanticColors();
  const { token } = theme.useToken();
  const navigate = useNavigate();
  const { devices, loading } = useDeviceScope();
  const health = useDevicesHealth(devices.map((d) => d.id));
  const [open, setOpen] = useState(false);

  const known = health.filter((h) => h.online !== undefined);
  const onlineCount = health.filter((h) => h.online).length;
  const tone =
    devices.length === 0 || known.length === 0
      ? "neutral"
      : onlineCount === devices.length
        ? "good"
        : onlineCount === 0
          ? "critical"
          : "warning";

  const content = (
    <div style={{ width: 300, maxWidth: "80vw" }}>
      {devices.length === 0 ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No enabled device" />
      ) : (
        devices.map((d) => <DeviceRow key={d.id} device={d} onDone={() => setOpen(false)} />)
      )}
      <Divider style={{ margin: "8px 0" }} />
      <Button
        block
        type="text"
        icon={<SettingOutlined />}
        onClick={() => {
          setOpen(false);
          navigate("/devices");
        }}
      >
        Manage devices
      </Button>
    </div>
  );

  const label =
    devices.length === 0 ? (loading ? "Devices…" : "No devices") : compact ? `${onlineCount}/${devices.length}` : `Devices ${onlineCount}/${devices.length} online`;

  return (
    <Popover trigger="click" placement="bottomLeft" open={open} onOpenChange={setOpen} content={content} arrow={false}>
      <Button
        size="small"
        aria-label={`Devices: ${onlineCount} of ${devices.length} online. Show device list`}
        aria-expanded={open}
        style={{ flexShrink: 0, borderColor: tone === "critical" || tone === "warning" ? sc.tone(tone) : token.colorBorder }}
      >
        <Space size={6}>
          <Badge color={sc.tone(tone)} />
          {label}
        </Space>
      </Button>
    </Popover>
  );
};
