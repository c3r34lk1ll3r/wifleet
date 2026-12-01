// [F1] In-house app shell on antd 6, replacing @refinedev/antd's ThemedLayout.
// That package pinned antd 5 + @ant-design/pro-layout, so the shell and the
// pages rendered with two different antd versions (no shared theme tokens,
// React-19 compat warnings). Behaviour mirrors ThemedLayout: a collapsible
// sider fed by Refine's useMenu() on desktop, a drawer on < lg screens, and
// a padded content area.

import React, { createContext, useCallback, useContext, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Button, Drawer, Grid, Layout, Menu, Typography, theme, type MenuProps } from "antd";
import {
  LeftOutlined,
  LogoutOutlined,
  RightOutlined,
  UnorderedListOutlined,
  WifiOutlined,
} from "@ant-design/icons";
import { useLogout, useMenu, useWarnAboutChange, type TreeMenuItem } from "@refinedev/core";

const SIDER_WIDTH = 200;
const SIDER_COLLAPSED_WIDTH = 80;
const SIDER_COLLAPSED_KEY = "wifleet.sider.collapsed";

// ── Layout context (sider state, shared with the header's mobile menu button) ──

interface LayoutState {
  siderCollapsed: boolean;
  setSiderCollapsed: (collapsed: boolean) => void;
  mobileSiderOpen: boolean;
  setMobileSiderOpen: (open: boolean) => void;
  /** True below the `lg` breakpoint, where the sider becomes a drawer. */
  isMobile: boolean;
}

const LayoutContext = createContext<LayoutState>({
  siderCollapsed: false,
  setSiderCollapsed: () => undefined,
  mobileSiderOpen: false,
  setMobileSiderOpen: () => undefined,
  isMobile: false,
});

export const useAppLayout = () => useContext(LayoutContext);

// ── Title ─────────────────────────────────────────────────────────────────────

export const AppTitle: React.FC<{ collapsed: boolean }> = ({ collapsed }) => {
  const { token } = theme.useToken();
  return (
    <Link
      to="/"
      aria-label="WiFleet home"
      style={{ display: "flex", alignItems: "center", gap: 8, textDecoration: "none" }}
    >
      <WifiOutlined style={{ fontSize: 20, color: token.colorPrimary }} />
      {!collapsed && (
        <Typography.Text strong style={{ fontSize: 14 }}>
          WiFleet
        </Typography.Text>
      )}
    </Link>
  );
};

// ── Sider menu ────────────────────────────────────────────────────────────────

type MenuItem = Required<MenuProps>["items"][number];

const toMenuItems = (tree: TreeMenuItem[]): MenuItem[] =>
  tree.map((item) => {
    const label = item.label ?? item.meta?.label ?? item.name;
    const icon = item.meta?.icon ?? <UnorderedListOutlined />;
    if (item.children.length > 0) {
      return { key: item.key, icon, label, children: toMenuItems(item.children) };
    }
    const route = item.route ?? (typeof item.list === "string" ? item.list : undefined);
    return {
      key: item.key,
      icon,
      label: route ? <Link to={route}>{label}</Link> : label,
    };
  });

const LOGOUT_KEY = "__logout";

const SiderMenu: React.FC<{ onNavigate?: () => void }> = ({ onNavigate }) => {
  const { menuItems, selectedKey, defaultOpenKeys } = useMenu();
  const { mutate: logout } = useLogout();
  const { warnWhen, setWarnWhen } = useWarnAboutChange();

  const items = useMemo<MenuItem[]>(
    () => [
      ...toMenuItems(menuItems),
      { key: LOGOUT_KEY, icon: <LogoutOutlined />, label: "Logout" },
    ],
    [menuItems],
  );

  const handleClick: MenuProps["onClick"] = ({ key }) => {
    if (key === LOGOUT_KEY) {
      // Same guard as Refine's sider: respect the unsaved-changes notifier.
      if (warnWhen && !window.confirm("Are you sure you want to leave? You have unsaved changes.")) {
        return;
      }
      setWarnWhen(false);
      logout();
      return;
    }
    onNavigate?.();
  };

  return (
    <Menu
      mode="inline"
      items={items}
      selectedKeys={selectedKey ? [selectedKey] : []}
      defaultOpenKeys={defaultOpenKeys}
      onClick={handleClick}
      style={{ paddingTop: 8, border: "none", overflow: "auto", height: "calc(100% - 64px)" }}
    />
  );
};

const SiderTitleBar: React.FC<{ collapsed: boolean }> = ({ collapsed }) => {
  const { token } = theme.useToken();
  return (
    <div
      style={{
        height: 64,
        display: "flex",
        alignItems: "center",
        justifyContent: collapsed ? "center" : "flex-start",
        padding: collapsed ? 0 : "0 16px",
        backgroundColor: token.colorBgElevated,
      }}
    >
      <AppTitle collapsed={collapsed} />
    </div>
  );
};

const AppSider: React.FC = () => {
  const { token } = theme.useToken();
  const { siderCollapsed, setSiderCollapsed, mobileSiderOpen, setMobileSiderOpen, isMobile } =
    useAppLayout();

  if (isMobile) {
    return (
      <Drawer
        open={mobileSiderOpen}
        onClose={() => setMobileSiderOpen(false)}
        placement="left"
        closable={false}
        size={SIDER_WIDTH}
        styles={{ body: { padding: 0 } }}
      >
        <SiderTitleBar collapsed={false} />
        <SiderMenu onNavigate={() => setMobileSiderOpen(false)} />
      </Drawer>
    );
  }

  return (
    <Layout.Sider
      collapsible
      collapsed={siderCollapsed}
      onCollapse={(collapsed, type) => {
        if (type === "clickTrigger") setSiderCollapsed(collapsed);
      }}
      width={SIDER_WIDTH}
      collapsedWidth={SIDER_COLLAPSED_WIDTH}
      style={{
        backgroundColor: token.colorBgContainer,
        borderRight: `1px solid ${token.colorBorderSecondary}`,
      }}
      trigger={
        <Button
          type="text"
          aria-label={siderCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          style={{ borderRadius: 0, width: "100%", height: "100%", backgroundColor: token.colorBgElevated }}
          icon={
            siderCollapsed ? (
              <RightOutlined style={{ color: token.colorPrimary }} />
            ) : (
              <LeftOutlined style={{ color: token.colorPrimary }} />
            )
          }
        />
      }
    >
      <SiderTitleBar collapsed={siderCollapsed} />
      <SiderMenu />
    </Layout.Sider>
  );
};

// ── Shell ─────────────────────────────────────────────────────────────────────

export const AppLayout: React.FC<{ Header?: React.FC; children: React.ReactNode }> = ({
  Header,
  children,
}) => {
  const breakpoint = Grid.useBreakpoint();
  // useBreakpoint() is empty on the first render; treat that as desktop to
  // avoid flashing the drawer layout.
  const isMobile = breakpoint.lg === undefined ? false : !breakpoint.lg;

  const [siderCollapsed, setSiderCollapsedState] = useState<boolean>(
    () => localStorage.getItem(SIDER_COLLAPSED_KEY) === "1",
  );
  const [mobileSiderOpen, setMobileSiderOpen] = useState(false);

  const setSiderCollapsed = useCallback((collapsed: boolean) => {
    setSiderCollapsedState(collapsed);
    localStorage.setItem(SIDER_COLLAPSED_KEY, collapsed ? "1" : "0");
  }, []);

  const value = useMemo<LayoutState>(
    () => ({ siderCollapsed, setSiderCollapsed, mobileSiderOpen, setMobileSiderOpen, isMobile }),
    [siderCollapsed, setSiderCollapsed, mobileSiderOpen, isMobile],
  );

  return (
    <LayoutContext.Provider value={value}>
      <Layout style={{ minHeight: "100vh" }} hasSider={!isMobile}>
        <AppSider />
        <Layout>
          {Header && <Header />}
          <Layout.Content>
            <div className="app-content">{children}</div>
          </Layout.Content>
        </Layout>
      </Layout>
    </LayoutContext.Provider>
  );
};
