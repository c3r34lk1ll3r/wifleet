import React, { useState, useEffect, useMemo, useCallback } from "react";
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
import { fetchDeviceInfoById, getHoppingStatus } from "../services/apiService";
import { getActiveAttacks } from "../services/attackApi";
import { listDevices, pingDevice, DevicePublic } from "../services/deviceApi";
import { DeviceInfo, HoppingStatus } from "../types/device";
import { ActiveAttack } from "../types/attack";
import { useWebSocket } from "../contexts/WebSocketContext";
import { NotificationCenter } from "./NotificationCenter";
import { useAppLayout } from "./layout/AppLayout";
import { useSemanticColors } from "../theme/semantic";
import { useThemeMode, type ThemeMode } from "../theme/ThemeModeProvider";

const { Text } = Typography;

interface DeviceStatus {
  device: DevicePublic;
  info: DeviceInfo | null;
  hopping: HoppingStatus | null;
  online: boolean;
  latencyMs: number | null;
  loading: boolean;
}

const loadOneDeviceStatus = async (device: DevicePublic): Promise<DeviceStatus> => {
  const [infoRes, hopRes, pingRes] = await Promise.allSettled([
    fetchDeviceInfoById(device.id),
    getHoppingStatus(device.id),
    pingDevice(device.id),
  ]);
  const info = infoRes.status === "fulfilled" ? infoRes.value : null;
  const hopping = hopRes.status === "fulfilled" ? hopRes.value : null;
  const ping = pingRes.status === "fulfilled" ? pingRes.value : null;
  return {
    device,
    info,
    hopping,
    online: ping?.online ?? !!info,
    latencyMs: ping?.latency_ms ?? null,
    loading: false,
  };
};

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

const DevicePill: React.FC<{ status: DeviceStatus; onClick: () => void }> = ({ status, onClick }) => {
  const { token } = theme.useToken();
  const sc = useSemanticColors();
  const { device, info, hopping, online, latencyMs } = status;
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
  const [devices, setDevices] = useState<DevicePublic[]>([]);
  const [statusById, setStatusById] = useState<Record<number, DeviceStatus>>({});
  const [activeAttacks, setActiveAttacks] = useState<ActiveAttack[]>([]);
  const [bellOpen, setBellOpen] = useState(false);

  const refresh = useCallback(async () => {
    if (document.hidden) return;
    try {
      const list = await listDevices();
      const enabled = list.filter((d) => d.enabled);
      setDevices(enabled);
      const results = await Promise.all(enabled.map(loadOneDeviceStatus));
      const map: Record<number, DeviceStatus> = {};
      for (const r of results) map[r.device.id] = r;
      setStatusById(map);
    } catch {
      // ignore
    }
    try {
      const res = await getActiveAttacks();
      if (res?.success) setActiveAttacks(res.attacks || []);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (!user?.id) return;
    refresh();
    const id = setInterval(refresh, 15000);
    return () => clearInterval(id);
  }, [user?.id, refresh]);

  const orderedStatuses = useMemo(
    () => devices.map((d) => statusById[d.id]).filter(Boolean) as DeviceStatus[],
    [devices, statusById],
  );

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

      {/* Left: per-device pills */}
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
        {orderedStatuses.length === 0 ? (
          <Tag color="default">No devices configured</Tag>
        ) : (
          orderedStatuses.map((s) => (
            <DevicePill key={s.device.id} status={s} onClick={() => navigate("/settings")} />
          ))
        )}
        {orderedStatuses.some((s) => s.loading) && (
          <LoadingOutlined />
        )}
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
