import { lazy, Suspense } from "react";
import { Refine, Authenticated } from "@refinedev/core";
import { RefineKbar, RefineKbarProvider } from "@refinedev/kbar";
import {
  useNotificationProvider,
  ThemedLayout,
  ThemedTitle,
  ErrorComponent,
} from "@refinedev/antd";
import routerBindings, {
  CatchAllNavigate,
  NavigateToResource,
  UnsavedChangesNotifier,
  DocumentTitleHandler,
} from "@refinedev/react-router";
import { BrowserRouter, Routes, Route, Outlet } from "react-router-dom";
import { App as AntdApp, ConfigProvider, Spin } from "antd";
// [C11] Semantic icons: KeyOutlined for handshakes, CompassOutlined for rogue AP
import { DashboardOutlined, SettingOutlined, WifiOutlined, RadarChartOutlined, ThunderboltOutlined, UserOutlined, ApiOutlined, WarningOutlined, EyeOutlined, SafetyCertificateOutlined, KeyOutlined, CompassOutlined, BarChartOutlined, FileTextOutlined } from "@ant-design/icons";

import "@refinedev/antd/dist/reset.css";

import { authProvider } from "./services/authProvider";
import { WebSocketProvider } from "./contexts/WebSocketContext";
import { KbarActions } from "./components/KbarActions";
import { AppHeader } from "./components/AppHeader";

// Route-level code splitting — each page becomes its own chunk fetched on
// navigation. Trims the main bundle from ~3 MB down to a small core.
const LoginPage = lazy(() => import("./pages/login").then(m => ({ default: m.LoginPage })));
const SignupPage = lazy(() => import("./pages/signup").then(m => ({ default: m.SignupPage })));
const DashboardPage = lazy(() => import("./pages/dashboard").then(m => ({ default: m.DashboardPage })));
const SettingsPage = lazy(() => import("./pages/settings").then(m => ({ default: m.SettingsPage })));
const AccessPointsPage = lazy(() => import("./pages/access-points").then(m => ({ default: m.AccessPointsPage })));
const AccessPointDetailPage = lazy(() => import("./pages/access-points/detail").then(m => ({ default: m.AccessPointDetailPage })));
const ProbesPage = lazy(() => import("./pages/probes").then(m => ({ default: m.ProbesPage })));
const ClientsPage = lazy(() => import("./pages/clients").then(m => ({ default: m.ClientsPage })));
const ClientDetailPage = lazy(() => import("./pages/clients/detail").then(m => ({ default: m.ClientDetailPage })));
const HandshakesPage = lazy(() => import("./pages/handshakes").then(m => ({ default: m.HandshakesPage })));
const OffensiveToolsPage = lazy(() => import("./pages/offensive-tools").then(m => ({ default: m.OffensiveToolsPage })));
const RogueAPPage = lazy(() => import("./pages/rogue-ap").then(m => ({ default: m.RogueAPPage })));
const SpectrumAnalysisPage = lazy(() => import("./pages/spectrum-analysis").then(m => ({ default: m.SpectrumAnalysisPage })));
const DefenseThreatsPage = lazy(() => import("./pages/defense/threats").then(m => ({ default: m.DefenseThreatsPage })));
const AlertDetailPage = lazy(() => import("./pages/defense/alertDetail").then(m => ({ default: m.AlertDetailPage })));
const DefenseConfigPage = lazy(() => import("./pages/defense/config").then(m => ({ default: m.DefenseConfigPage })));
const SiemConnectorsPage = lazy(() => import("./pages/defense/siem").then(m => ({ default: m.SiemConnectorsPage })));
const ReportsPage = lazy(() => import("./pages/reports").then(m => ({ default: m.ReportsPage })));

const PageFallback = () => (
  <div style={{ display: "flex", justifyContent: "center", alignItems: "center", padding: 64 }}>
    <Spin size="large" />
  </div>
);

function App() {
  return (
    <BrowserRouter>
      <ConfigProvider>
        <AntdApp notification={{ placement: "topRight", top: 60 }}>
          <RefineKbarProvider>
            <Refine
              authProvider={authProvider}
              routerProvider={routerBindings}
              notificationProvider={useNotificationProvider}
              options={{
                syncWithLocation: true,
              warnWhenUnsavedChanges: true,
            }}
            resources={[
                // ── Standalone ─────────────────────────────────────────────
                {
                  name: "dashboard",
                  list: "/",
                  meta: { label: "Dashboard", icon: <DashboardOutlined /> },
                },

                // ── Monitoring ─────────────────────────────────────────────
                {
                  name: "monitoring",
                  meta: { label: "Monitoring", icon: <EyeOutlined /> },
                },
                {
                  name: "access-points",
                  list: "/access-points",
                  meta: {
                    label: "Access Points",
                    icon: <WifiOutlined />,
                    parent: "monitoring",
                  },
                },
                {
                  name: "clients",
                  list: "/clients",
                  meta: {
                    label: "Clients",
                    icon: <UserOutlined />,
                    parent: "monitoring",
                  },
                },
                {
                  name: "probes",
                  list: "/probes",
                  meta: {
                    label: "Probe Requests",
                    icon: <RadarChartOutlined />,
                    parent: "monitoring",
                  },
                },
                // [D29] Spectrum analysis — per-channel occupancy & congestion
                {
                  name: "spectrum-analysis",
                  list: "/spectrum-analysis",
                  meta: {
                    label: "Spectrum",
                    icon: <BarChartOutlined />,
                    parent: "monitoring",
                  },
                },

                // ── Defense ────────────────────────────────────────────────
                {
                  name: "defense",
                  meta: { label: "Defense", icon: <SafetyCertificateOutlined /> },
                },
                {
                  name: "defense-threats",
                  list: "/defense/threats",
                  meta: {
                    label: "Detected Threats",
                    icon: <WarningOutlined />,
                    parent: "defense",
                  },
                },
                {
                  name: "defense-config",
                  list: "/defense/config",
                  meta: {
                    label: "Configuration",
                    icon: <SettingOutlined />,
                    parent: "defense",
                  },
                },
                {
                  name: "siem",
                  list: "/defense/siem",
                  meta: {
                    label: "SIEM Connectors",
                    icon: <ApiOutlined />,
                    parent: "defense",
                  },
                },

                // ── Offensive ──────────────────────────────────────────────
                {
                  name: "offensive",
                  meta: { label: "Offensive", icon: <ThunderboltOutlined /> },
                },
                {
                  name: "offensive-tools",
                  list: "/offensive-tools",
                  meta: {
                    label: "Offensive Tools",
                    icon: <ThunderboltOutlined />,
                    parent: "offensive",
                  },
                },
                {
                  name: "handshakes",
                  list: "/handshakes",
                  meta: {
                    label: "Handshakes",
                    // [C11] KeyOutlined — handshake files are cracking material for keys
                    icon: <KeyOutlined />,
                    parent: "offensive",
                  },
                },
                {
                  name: "rogue-ap",
                  list: "/rogue-ap",
                  meta: {
                    label: "Rogue AP",
                    // [C11] CompassOutlined — an evil-twin AP points clients the wrong way
                    icon: <CompassOutlined />,
                    parent: "offensive",
                  },
                },

                // ── Standalone ─────────────────────────────────────────────
                {
                  name: "reports",
                  list: "/reports",
                  meta: { label: "Reports", icon: <FileTextOutlined /> },
                },
                {
                  name: "settings",
                  list: "/settings",
                  meta: { label: "Settings", icon: <SettingOutlined /> },
                },
              ]}
            >
              <Suspense fallback={<PageFallback />}>
              <Routes>
                <Route
                  element={
                    <Authenticated
                      key="authenticated-routes"
                      fallback={<CatchAllNavigate to="/login" />}
                    >
                      <WebSocketProvider>
                        <KbarActions />
                        <ThemedLayout
                          Header={AppHeader}
                          Title={({ collapsed }) => (
                            <ThemedTitle
                              collapsed={collapsed}
                              text="AirGrid Security"
                              icon={<WifiOutlined style={{ color: "#1890ff" }} />}
                            />
                          )}
                        >
                          <Suspense fallback={<PageFallback />}>
                            <Outlet />
                          </Suspense>
                        </ThemedLayout>
                      </WebSocketProvider>
                    </Authenticated>
                  }
                >
                  <Route index element={<DashboardPage />} />
                  <Route path="/access-points" element={<AccessPointsPage />} />
                  <Route path="/access-points/:bssid" element={<AccessPointDetailPage />} />
                  <Route path="/clients" element={<ClientsPage />} />
                  <Route path="/clients/:clientMac" element={<ClientDetailPage />} />
                  <Route path="/probes" element={<ProbesPage />} />
                  <Route path="/spectrum-analysis" element={<SpectrumAnalysisPage />} />
                  <Route path="/handshakes" element={<HandshakesPage />} />
                  <Route path="/defense/threats" element={<DefenseThreatsPage />} />
                  <Route path="/defense/alerts/:alertId" element={<AlertDetailPage />} />
                  <Route path="/defense/config" element={<DefenseConfigPage />} />
                  <Route path="/defense/siem" element={<SiemConnectorsPage />} />
                  <Route path="/offensive-tools" element={<OffensiveToolsPage />} />
                  <Route path="/rogue-ap" element={<RogueAPPage />} />
                  <Route path="/reports" element={<ReportsPage />} />
                  <Route path="/settings" element={<SettingsPage />} />
                </Route>

                <Route
                  element={
                    <Authenticated key="auth-pages" fallback={<Outlet />}>
                      <NavigateToResource resource="dashboard" />
                    </Authenticated>
                  }
                >
                  <Route path="/login" element={<LoginPage />} />
                  <Route path="/signup" element={<SignupPage />} />
                </Route>

                <Route
                  element={
                    <Authenticated key="catch-all">
                      <ThemedLayout
                        Title={({ collapsed }) => (
                          <ThemedTitle
                            collapsed={collapsed}
                            text="AirGrid Security"
                            icon={<WifiOutlined style={{ color: "#1890ff" }} />}
                          />
                        )}
                      >
                        <Outlet />
                      </ThemedLayout>
                    </Authenticated>
                  }
                >
                  <Route path="*" element={<ErrorComponent />} />
                </Route>
              </Routes>
              </Suspense>
              <RefineKbar />
              <UnsavedChangesNotifier />
              <DocumentTitleHandler handler={({ resource, action }) => {
                const pageName = resource?.meta?.label ?? resource?.name;
                if (pageName) return `${pageName} | AirGrid Security`;
                if (action) return `${action} | AirGrid Security`;
                return "AirGrid Security";
              }} />
            </Refine>
          </RefineKbarProvider>
        </AntdApp>
      </ConfigProvider>
    </BrowserRouter>
  );
}

export default App;
