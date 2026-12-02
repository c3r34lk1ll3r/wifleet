// App header ([U3] layout):
//   [☰ mobile] [device scope (U1)] [Devices n/m online ▾]      [Search ⌘K] [⚡ attacks] [🔔] [avatar ▾]
// - Devices: one dropdown instead of a scrolling row of pills (HeaderDevicesMenu).
// - The attack badge opens the Active Operations drawer (stop things in place).
// - The avatar menu holds Profile, Theme and Logout (Logout left the sidebar).
// - Search shows the command palette shortcut and opens it on click.

import React, { useState } from "react";
import { useGetIdentity, useLogout, useWarnAboutChange } from "@refinedev/core";
import { useKBar } from "@refinedev/kbar";
import { useNavigate } from "react-router-dom";
import { Avatar, Badge, Button, Dropdown, Layout, Popover, Space, Tag, Tooltip, Typography, theme, type MenuProps } from "antd";
import {
  BellOutlined,
  CheckOutlined,
  DesktopOutlined,
  DownOutlined,
  LogoutOutlined,
  MenuOutlined,
  MoonOutlined,
  SearchOutlined,
  SettingOutlined,
  SunOutlined,
  ThunderboltOutlined,
  UserOutlined,
} from "@ant-design/icons";
import { AuthUser } from "../services/authProvider";
import { useActiveAttacks } from "../hooks/queries";
import { useWebSocket } from "../contexts/WebSocketContext";
import { NotificationCenter } from "./NotificationCenter";
import { useAppLayout } from "./layout/AppLayout";
import { useThemeMode, type ThemeMode } from "../theme/ThemeModeProvider";
import { DeviceScopeSelect } from "./DeviceScope";
import { HeaderDevicesMenu } from "./HeaderDevicesMenu";
import { ActiveOperationsDrawer } from "./ActiveOperationsDrawer";

const { Text } = Typography;

// Strip native <button> chrome so header controls stay focusable and
// keyboard-operable without looking like buttons. [R3]
const headerButtonReset: React.CSSProperties = {
  background: "none",
  border: "none",
  padding: 0,
  font: "inherit",
  color: "inherit",
  cursor: "pointer",
};

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** Opens the command palette (Refine kbar); shows its shortcut. */
const SearchHint: React.FC<{ compact?: boolean }> = ({ compact }) => {
  const { query } = useKBar();
  const { token } = theme.useToken();
  const shortcut = isMac ? "⌘K" : "Ctrl K";
  if (compact) {
    return (
      <button
        type="button"
        aria-label={`Search (${shortcut})`}
        onClick={() => query.toggle()}
        style={{ ...headerButtonReset, fontSize: 16, display: "flex" }}
      >
        <SearchOutlined />
      </button>
    );
  }
  return (
    <Button size="small" icon={<SearchOutlined />} onClick={() => query.toggle()} aria-label={`Search (${shortcut})`}>
      <span style={{ color: token.colorTextSecondary }}>Search</span>
      <kbd
        style={{
          display: "inline-block",
          height: 18,
          lineHeight: "16px",
          alignSelf: "center",
          fontFamily: "inherit",
          fontSize: 11,
          padding: "0 4px",
          marginLeft: 4,
          border: `1px solid ${token.colorBorder}`,
          borderRadius: 4,
          color: token.colorTextSecondary,
        }}
      >
        {shortcut}
      </kbd>
    </Button>
  );
};

const THEME_OPTIONS: { key: ThemeMode; label: string; icon: React.ReactNode }[] = [
  { key: "light", label: "Light", icon: <SunOutlined /> },
  { key: "dark", label: "Dark", icon: <MoonOutlined /> },
  { key: "system", label: "System", icon: <DesktopOutlined /> },
];

/** Avatar menu: who's signed in, Profile & settings, Theme, Logout. */
const UserMenu: React.FC<{ email?: string; compact?: boolean }> = ({ email, compact }) => {
  const navigate = useNavigate();
  const { mode, resolved, setMode } = useThemeMode();
  const { mutate: logout } = useLogout();
  const { warnWhen, setWarnWhen } = useWarnAboutChange();
  const current = THEME_OPTIONS.find((o) => o.key === mode)!;

  const items: MenuProps["items"] = [
    { key: "who", type: "group", label: email ? `Signed in as ${email}` : "Signed in" },
    { key: "profile", icon: <SettingOutlined />, label: "Profile & settings" },
    {
      key: "theme",
      icon: current.icon,
      label: `Theme: ${current.label}${mode === "system" ? ` (${resolved})` : ""}`,
      children: THEME_OPTIONS.map((o) => ({
        key: `theme:${o.key}`,
        icon: o.icon,
        label: (
          <Space>
            {o.label}
            {o.key === mode && <CheckOutlined aria-label="current" />}
          </Space>
        ),
      })),
    },
    { type: "divider" },
    { key: "logout", icon: <LogoutOutlined />, label: "Logout", danger: true },
  ];

  const onClick: MenuProps["onClick"] = ({ key }) => {
    if (key === "profile") navigate("/settings");
    else if (key.startsWith("theme:")) setMode(key.slice("theme:".length) as ThemeMode);
    else if (key === "logout") {
      // Respect the unsaved-changes notifier (as the sidebar's Logout did).
      if (warnWhen && !window.confirm("Are you sure you want to leave? You have unsaved changes.")) return;
      setWarnWhen(false);
      logout();
    }
  };

  return (
    <Dropdown trigger={["click"]} placement="bottomRight" menu={{ items, onClick }}>
      <button
        type="button"
        aria-label={`Account menu${email ? ` for ${email}` : ""}`}
        style={{ ...headerButtonReset, display: "flex", alignItems: "center", gap: 6 }}
      >
        <Avatar size="small" icon={<UserOutlined />} />
        {!compact && email && <Text style={{ maxWidth: 200 }} ellipsis>{email}</Text>}
        {!compact && <DownOutlined style={{ fontSize: 10 }} />}
      </button>
    </Dropdown>
  );
};

export const AppHeader: React.FC = () => {
  const { token } = theme.useToken();
  const { data: user } = useGetIdentity<AuthUser>();
  const { unreadCount, markAllNotificationsRead } = useWebSocket();
  const { isMobile, setMobileSiderOpen } = useAppLayout();
  const [bellOpen, setBellOpen] = useState(false);
  const [opsOpen, setOpsOpen] = useState(false);
  // [F5] Shared query (polling pauses while the tab is hidden).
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
        padding: isMobile ? "0 12px" : "0 16px",
        height: 56,
        borderBottom: `1px solid ${token.colorBorderSecondary}`,
        gap: 12,
        // [F6] Never wrap: a wrapped second row is clipped by the fixed 56px header.
        flexWrap: "nowrap",
      }}
    >
      {/* Left: navigation (mobile), device scope, device status */}
      <div style={{ display: "flex", alignItems: "center", gap: isMobile ? 8 : 12, minWidth: 0 }}>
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
        <DeviceScopeSelect compact={isMobile} />
        <HeaderDevicesMenu compact={isMobile} />
      </div>

      {/* Right: search · active operations · notifications · account */}
      <Space size={isMobile ? 12 : 16} align="center" style={{ flexShrink: 0 }}>
        <SearchHint compact={isMobile} />

        <Tooltip title="Active operations">
          <button
            type="button"
            onClick={() => setOpsOpen(true)}
            aria-label={`${activeAttacks.length} active operation${activeAttacks.length === 1 ? "" : "s"}. Open the list`}
            aria-haspopup="dialog"
            style={{ ...headerButtonReset, display: "flex", alignItems: "center", gap: 6 }}
          >
            <Badge count={activeAttacks.length} offset={[5, 0]}>
              <ThunderboltOutlined style={{ fontSize: 16 }} />
            </Badge>
            {!isMobile && (
              <Tag color={activeAttacks.length > 0 ? "error" : "default"} style={{ margin: 0 }}>
                {activeAttacks.length} running
              </Tag>
            )}
          </button>
        </Tooltip>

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

        <UserMenu email={user?.email} compact={isMobile} />
      </Space>

      <ActiveOperationsDrawer open={opsOpen} onClose={() => setOpsOpen(false)} />
    </Layout.Header>
  );
};
