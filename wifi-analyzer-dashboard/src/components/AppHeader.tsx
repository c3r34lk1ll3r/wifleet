import React, { useState } from "react";
import { useGetIdentity } from "@refinedev/core";
import { useNavigate } from "react-router-dom";
import { Layout, Space, Tag, Badge, Tooltip, Popover, Dropdown, theme, Typography, type MenuProps } from "antd";
import {
  ThunderboltOutlined,
  WifiOutlined,
  BellOutlined,
  SignalFilled,
  LoadingOutlined,
  MenuOutlined,
  SunOutlined,
  MoonOutlined,
  DesktopOutlined,
  UserOutlined,
} from "@ant-design/icons";
import { AuthUser } from "../services/authProvider";
import type { DevicePublic } from "../services/deviceApi";
import { useActiveAttacks, useDeviceInfo, useEnabledDevices, useHoppingStatus, usePing } from "../hooks/queries";
import { useWebSocket } from "../contexts/WebSocketContext";
import { NotificationCenter } from "./NotificationCenter";
import { useAppLayout } from "./layout/AppLayout";
import { useSemanticColors } from "../theme/semantic";
import { useThemeMode, type ThemeMode } from "../theme/ThemeModeProvider";
import { DeviceScopeSelect } from "./DeviceScope";
import { useDeviceScope } from "../contexts/DeviceScopeContext";

const { Text } = Typography;

// Strip native <button> chrome so header controls look like before but are
// focusable and keyboard-operable. [R3]
const headerButtonReset: React.CSSProperties = {
  background: "none",
  border: "none",
  padding: 0,
  font: "inherit",
  color: "inherit",
  cursor: "pointer",
};

// [F5] Each pill reads the shared device queries (info / hopping / ping), so
// the header, dashboard and Offensive Tools share one poll per device.
// [U1] `inScope` false = the page scope is another device: the pill is dimmed.
const DevicePill: React.FC<{ device: DevicePublic; onClick: () => void; inScope: boolean }> = ({ device, onClick, inScope }) => {
  const { token } = theme.useToken();
  const sc = useSemanticColors();
  const { data: info = null } = useDeviceInfo(device.id);
  const { data: hopping = null } = useHoppingStatus(device.id);
  const { data: ping = null } = usePing(device.id);
  const online = ping?.online ?? !!info;
  const latencyMs = ping?.latency_ms ?? null;
  const chan = info?.current_channel ?? null;
  const isHopping = hopping?.is_hopping ?? false;
  // Offline = critical; hopping = good (actively scanning); fixed channel = info.
  const dotColor = sc.tone(!online ? "critical" : isHopping ? "good" : "info");
  const latencyLabel =
    latencyMs !== null && online ? `${latencyMs.toFixed(0)}ms` : online ? "—" : "offline";

  const tooltip = (
    <div>
      <div><strong>{device.name}</strong></div>
      <div>{device.api_url}</div>
      <div>Status: {online ? "online" : "offline"}</div>
      {online && info && (
        <>
          <div>Channel: {chan ?? "n/a"}{isHopping ? " (hopping)" : ""}</div>
          <div>Scanning: {info.scanning ? "on" : "off"}</div>
          {latencyMs !== null && <div>Latency: {latencyMs.toFixed(0)} ms</div>}
        </>
      )}
    </div>
  );

  return (
    <Tooltip title={tooltip}>
      <button
        type="button"
        onClick={onClick}
        aria-label={`${device.name}: ${online ? "online" : "offline"}${online && chan !== null ? `, channel ${chan}` : ""}. Open device settings`}
        style={{
          cursor: "pointer",
          font: "inherit",
          display: "inline-flex",
          alignItems: "center",
          gap: 6,
          background: token.colorFillTertiary,
          border: `1px solid ${token.colorBorder}`,
          borderRadius: 16,
          padding: "2px 10px",
          color: token.colorText,
          fontSize: 12,
          lineHeight: 1.6,
          whiteSpace: "nowrap",
          opacity: inScope ? 1 : 0.5,
        }}
      >
        <span
          style={{
            width: 8,
            height: 8,
            borderRadius: "50%",
            background: dotColor,
            flexShrink: 0,
          }}
        />
        <strong>{device.name}</strong>
        {online && chan !== null && <span>ch{chan}</span>}
        {online && isHopping && <SignalFilled style={{ fontSize: 11 }} />}
        <span style={{ opacity: 0.75 }}>{latencyLabel}</span>
      </button>
    </Tooltip>
  );
};

// [F3] Light / Dark / System switcher.
const THEME_OPTIONS: { key: ThemeMode; label: string; icon: React.ReactNode }[] = [
  { key: "light", label: "Light", icon: <SunOutlined /> },
  { key: "dark", label: "Dark", icon: <MoonOutlined /> },
  { key: "system", label: "System", icon: <DesktopOutlined /> },
];

const ThemeSwitcher: React.FC = () => {
  const { mode, resolved, setMode } = useThemeMode();
  const current = THEME_OPTIONS.find((o) => o.key === mode)!;
  const items: MenuProps["items"] = THEME_OPTIONS.map((o) => ({ key: o.key, label: o.label, icon: o.icon }));
  return (
    <Dropdown
      trigger={["click"]}
      placement="bottomRight"
      menu={{ items, selectable: true, selectedKeys: [mode], onClick: ({ key }) => setMode(key as ThemeMode) }}
    >
      <Tooltip title={`Theme: ${current.label}${mode === "system" ? ` (${resolved})` : ""}`}>
        <button
          type="button"
          aria-label={`Theme: ${current.label}. Change theme`}
          style={{ ...headerButtonReset, fontSize: 16, display: "flex" }}
        >
          {current.icon}
        </button>
      </Tooltip>
    </Dropdown>
  );
};

export const AppHeader: React.FC = () => {
  const { token } = theme.useToken();
  const { data: user } = useGetIdentity<AuthUser>();
  const navigate = useNavigate();
  const { unreadCount, markAllNotificationsRead } = useWebSocket();
  const { isMobile, setMobileSiderOpen } = useAppLayout();
  const [bellOpen, setBellOpen] = useState(false);
  // [F5] Shared queries (polling pauses while the tab is hidden).
  const { enabled: devices, isLoading: devicesLoading } = useEnabledDevices();
  const { scope } = useDeviceScope();
  const { data: activeAttacks = [] } = useActiveAttacks();

  const onBellOpenChange = (open: boolean) => {
    setBellOpen(open);
    if (open && unreadCount > 0) markAllNotificationsRead();
  };

  return (
    <Layout.Header
      style={{
        backgroundColor: token.colorBgContainer,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        padding: "0 16px",
        height: 56,
        borderBottom: `1px solid ${token.colorBorderSecondary}`,
        gap: 12,
        // [F6] Never wrap: a wrapped second row is clipped by the fixed
        // 56px header (that hid the bell/account on phones). The device
        // pills shrink and scroll instead; the right group compacts on mobile.
        flexWrap: "nowrap",
      }}
    >
      {/* Mobile: open the navigation drawer (the sider is hidden below lg). */}
      {isMobile && (
        <button
          type="button"
          aria-label="Open navigation menu"
          onClick={() => setMobileSiderOpen(true)}
          style={{ ...headerButtonReset, fontSize: 18, display: "flex" }}
        >
          <MenuOutlined />
        </button>
      )}

      {/* Left: device scope (2+ devices) and per-device pills */}
      <DeviceScopeSelect compact={isMobile} />
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          flex: 1,
          minWidth: 0,
          overflowX: "auto",
        }}
      >
        {devices.length === 0 && !devicesLoading ? (
          <Tag color="default">No devices configured</Tag>
        ) : (
          devices.map((d) => (
            <DevicePill
              key={d.id}
              device={d}
              inScope={scope === "all" || scope === d.id}
              onClick={() => navigate("/settings")}
            />
          ))
        )}
        {devicesLoading && <LoadingOutlined />}
      </div>

      {/* Right: active attacks · bell · user */}
      <Space size={isMobile ? 12 : 16} align="center" style={{ flexShrink: 0 }}>
        <Tooltip title="Click to go to Offensive Tools">
          <button
            type="button"
            onClick={() => navigate("/offensive-tools")}
            aria-label={`${activeAttacks.length} active attack${activeAttacks.length === 1 ? "" : "s"}. Open Offensive Tools`}
            style={{ ...headerButtonReset, display: "flex", alignItems: "center", gap: 6 }}
          >
            <Badge count={activeAttacks.length} offset={[5, 0]}>
              <ThunderboltOutlined style={{ fontSize: 16 }} />
            </Badge>
            {!isMobile && (
              <Tag color={activeAttacks.length > 0 ? "error" : "default"} style={{ margin: 0 }}>
                {activeAttacks.length} attack{activeAttacks.length === 1 ? "" : "s"}
              </Tag>
            )}
          </button>
        </Tooltip>

        <ThemeSwitcher />

        <Popover
          trigger="click"
          placement="bottomRight"
          open={bellOpen}
          onOpenChange={onBellOpenChange}
          content={<NotificationCenter onNavigate={() => setBellOpen(false)} />}
        >
          <button
            type="button"
            aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : "Notifications"}
            style={headerButtonReset}
          >
            <Badge count={unreadCount} offset={[5, 0]} overflowCount={99}>
              <BellOutlined style={{ fontSize: 18 }} />
            </Badge>
          </button>
        </Popover>

        {user?.email && (
          isMobile ? (
            <Tooltip title={user.email}>
              <UserOutlined aria-label={`Signed in as ${user.email}`} style={{ fontSize: 16 }} />
            </Tooltip>
          ) : (
            <Text>
              <WifiOutlined style={{ marginRight: 6, color: token.colorPrimary }} />
              {user.email}
            </Text>
          )
        )}
      </Space>
    </Layout.Header>
  );
};
