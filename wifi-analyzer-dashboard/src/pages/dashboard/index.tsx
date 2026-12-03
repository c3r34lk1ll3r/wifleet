import React, { useEffect, useState, useCallback, useMemo } from "react";
import { useGetIdentity } from "@refinedev/core";
import {
  Typography,
  Card,
  Button,
  Tooltip,
} from "antd";
import {
  SecurityScanOutlined,
  WarningOutlined,
  ReloadOutlined,
  CloseCircleOutlined,
  FileTextOutlined,
} from "@ant-design/icons";
import { useNavigate } from "react-router-dom";
import { AuthUser } from "../../services/authProvider";
import { getProfileApi } from "../../services/authApi";
import { RogueAlert } from "../../services/rogueDetectionApi";
import { GenerateReportModal } from "../reports/GenerateReportModal";
import { SetupCard } from "./SetupCard";
import { bandCounts, buildActivityFeed, channelDistribution, securityBreakdown, strongestAps } from "./dashboardData";
import { CaptureDevices, DashboardCharts, DeviceStatusCard, RogueAlertsCard, StatTiles, TopApsAndActivity } from "./DashboardPanels";
import {
  useSemanticColors,
} from "../../theme/semantic";
import { PageContainer, PageHeader } from "../../components/layout/PageContainer";
import { useDeviceScope } from "../../contexts/DeviceScopeContext";
import { useQueryClient } from "@tanstack/react-query";
import {
  NO_APS,
  NO_DEVICES,
  NO_HANDSHAKES,
  POLL,
  qk,
  useAccessPoints,
  useAlerts,
  useDeviceInfos,
  useDevices,
  useHandshakes,
  useStats,
} from "../../hooks/queries";

const NO_ALERTS: RogueAlert[] = [];

const { Text } = Typography;

// ── Constants ──────────────────────────────────────────────────────────────────

// ── Component ──────────────────────────────────────────────────────────────────

export const DashboardPage: React.FC = () => {
  const navigate = useNavigate();
  const sc = useSemanticColors();
  const { data: user } = useGetIdentity<AuthUser>();
  const [displayName, setDisplayName] = useState<string | null>(null);
  const [legalDismissed, setLegalDismissed] = useState<boolean>(
    () => localStorage.getItem("wifleet.legalNotice.dismissed") === "1"
  );

  useEffect(() => {
    if (!user?.id) return;
    getProfileApi()
      .then(p => setDisplayName(p.display_name ?? null))
      .catch(() => {});
  }, [user?.id]);

  const dismissLegalNotice = () => {
    localStorage.setItem("wifleet.legalNotice.dismissed", "1");
    setLegalDismissed(true);
  };

  // ── Report generation modal ──────────────────────────────────────────────
  const [reportModalOpen, setReportModalOpen] = useState(false);

  // ── Device list + per-device info ─────────────────────────────────────────
  // [F5] Shared queries: the device list and per-device info are the same
  // cache entries the header pills read (one fetch per device, 15 s poll).
  const queryClient = useQueryClient();
  const { data: allDevices = NO_DEVICES, isLoading: devicesLoading } = useDevices();

  // ── Device scope ([U1]) ─────────────────────────────────────────────────
  // Counts and charts follow the header's scope; the Device Status card shows
  // the scoped device (in "All" it asks which one).
  const { deviceId: scopeDeviceId, device: scopeDevice } = useDeviceScope();
  const selectedControlDeviceId = scopeDeviceId ?? null;


  // ── Stats ─────────────────────────────────────────────────────────────────
  // [F5] Counts come from GET /proxy/stats (no lists, every 10 s, plus live
  // events). Across devices APs / clients / probes are de-duplicated like the
  // merged lists. The AP, handshake and alert lists are still needed for the
  // charts, top-5 and activity feed: shared fan-out queries, polled every 30 s
  // and refreshed by live events. Everything pauses while the tab is hidden.
  const hasEnabledDevice = allDevices.some(d => d.enabled);
  const listOpts = { poll: POLL.lists, enabled: !devicesLoading && hasEnabledDevice };
  const statsQuery = useStats(scopeDeviceId, { enabled: listOpts.enabled });
  const apsQuery = useAccessPoints(scopeDeviceId, listOpts);
  const handshakesQuery = useHandshakes(scopeDeviceId, listOpts);
  const alertsQuery = useAlerts(scopeDeviceId, true, listOpts);
  const statQueries = [statsQuery, apsQuery, handshakesQuery, alertsQuery];

  const accessPoints = apsQuery.data ?? NO_APS;
  const handshakes = handshakesQuery.data ?? NO_HANDSHAKES;
  const rogueAlerts = alertsQuery.data?.alerts ?? NO_ALERTS;
  const counts = statsQuery.data;
  const stats = {
    apCount: counts?.access_points ?? accessPoints.length,
    clientCount: counts?.clients ?? 0,
    // Handshakes and active alerts from their merged lists, which the page
    // loads anyway (stats sums them across devices; the lists de-duplicate).
    handshakeCount: handshakes.length,
    probeCount: counts?.probes ?? 0,
    rogueAlertActive: alertsQuery.data?.active ?? 0,
  };
  const statsLoading = statsQuery.isLoading;

  // [U2] Offline is not zero: with no device answering the tiles show "—";
  // with some answering they keep the number and flag it as partial.
  const statDevices = statsQuery.data?.devices ?? [];
  const failedNames = statDevices.filter(d => !d.online).map(d => d.device_name);
  const countsUnavailable =
    statsQuery.isError || (statDevices.length > 0 && failedNames.length === statDevices.length);
  const countNote = countsUnavailable
    ? `No count: ${failedNames.join(", ") || "the devices"} didn't answer.`
    : failedNames.length > 0
      ? `Partial: ${failedNames.join(", ")} didn't answer, so this only counts the other devices.`
      : undefined;
  const statsFetching = statQueries.some(q => q.isFetching);

  // ── Data loaders ──────────────────────────────────────────────────────────

  // Refresh button: refetch the device list and every device-scoped query.
  const loadDevice = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: qk.devices });
    void queryClient.invalidateQueries({ queryKey: ["device"] });
  }, [queryClient]);

  const loadStats = () => {
    for (const q of statQueries) void q.refetch();
  };


  // ── Derived values ────────────────────────────────────────────────────────

  const enabledDevices = useMemo(() => allDevices.filter(d => d.enabled), [allDevices]);
  const enabledDeviceIds = useMemo(() => enabledDevices.map(d => d.id), [enabledDevices]);
  const { info: deviceInfos, loading: deviceInfoLoading } = useDeviceInfos(enabledDeviceIds);
  // Only after the first device load has finished, so the setup card doesn't flash.
  const noDevices = !devicesLoading && allDevices.length === 0;

  const selectedDeviceInfo = selectedControlDeviceId != null
    ? (deviceInfos[selectedControlDeviceId] ?? null)
    : null;

  const channelData = useMemo(() => channelDistribution(accessPoints), [accessPoints]);
  // [F2] Fixed strongest→weakest order; each row is labelled, so the status
  // colour only reinforces the risk reading (never carries it alone).
  const securityData = useMemo(() => securityBreakdown(accessPoints), [accessPoints]);
  const topAPs = useMemo(() => strongestAps(accessPoints), [accessPoints]);
  const activityFeed = useMemo(
    () => buildActivityFeed(accessPoints, handshakes, rogueAlerts),
    [accessPoints, handshakes, rogueAlerts],
  );
  const bands = useMemo(() => bandCounts(accessPoints), [accessPoints]);

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <PageContainer>
        <PageHeader
          icon={<SecurityScanOutlined />}
          title="WiFleet Dashboard"
          subtitle={
            <Text>
              Welcome back, <strong>{displayName || user?.email}</strong>. Monitor your capture devices,
              detected networks and defensive alerts from this overview.
            </Text>
          }
          extra={<>
              <Tooltip title={noDevices ? "Add a capture device first" : ""}>
                <Button
                  type="primary"
                  icon={<FileTextOutlined />}
                  onClick={() => setReportModalOpen(true)}
                  disabled={noDevices}
                >
                  Generate Report
                </Button>
              </Tooltip>
              <Button
                icon={<ReloadOutlined />}
                onClick={() => { loadDevice(); loadStats(); }}
                loading={devicesLoading || statsFetching}
              >
                Refresh
              </Button>
          </>}
        >
          {!legalDismissed && (
            <Card
              type="inner"
              style={{ backgroundColor: sc.toneBg("serious"), border: `1px solid ${sc.toneBorder("serious")}` }}
            >
              <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
                <WarningOutlined style={{ fontSize: 18, color: sc.tone("serious"), marginTop: 2 }} />
                <Text style={{ flex: 1 }}>
                  <Text strong>Legal Notice: </Text>
                  This tool is designed for authorized security testing only. Ensure you have
                  explicit permission to test target networks. Unauthorized access is illegal.
                </Text>
                <Button
                  size="small"
                  type="text"
                  icon={<CloseCircleOutlined />}
                  onClick={dismissLegalNotice}
                  aria-label="Dismiss legal notice"
                />
              </div>
            </Card>
          )}
        </PageHeader>

        {/* [U5] No devices yet → one setup card instead of empty tiles/cards. */}
        {noDevices ? (
          <SetupCard />
        ) : (
        <>
        {/* ── Network Statistics ───────────────────────────────────────────── */}
        {/* [U1] Counts follow the header's device scope: one device, or all of them
            de-duplicated across devices (GET /proxy/stats). */}
        <StatTiles
          scopeName={scopeDevice?.name}
          statsLoading={statsLoading}
          stats={stats}
          bands={bands}
          countsUnavailable={countsUnavailable}
          countNote={countNote}
        />

        {/* ── Charts ──────────────────────────────────────────────────────── */}
        {accessPoints.length > 0 && (
          <DashboardCharts channelData={channelData} securityData={securityData} currentChannel={selectedDeviceInfo?.current_channel} />
        )}

        {/* ── Top APs + Activity Feed ──────────────────────────────────────── */}
        {(topAPs.length > 0 || activityFeed.length > 0) && (
          <TopApsAndActivity topAPs={topAPs} activityFeed={activityFeed} />
        )}

        {/* ── Active Rogue Alerts inline ───────────────────────────────────── */}
        {rogueAlerts.length > 0 && (
          <RogueAlertsCard rogueAlerts={rogueAlerts} />
        )}

        {/* ── Capture Devices (one card per device) ───────────────────────── */}
        <CaptureDevices
          allDevices={allDevices}
          devicesLoading={devicesLoading}
          deviceInfos={deviceInfos}
          deviceInfoLoading={deviceInfoLoading}
        />

        {/* ── Device Status (read-only) ───────────────────────────────────── */}
        <DeviceStatusCard
          hasEnabledDevice={hasEnabledDevice}
          selectedControlDeviceId={selectedControlDeviceId}
          deviceName={scopeDevice?.name}
          selectedDeviceInfo={selectedDeviceInfo}
        />
        </>
        )}

      <GenerateReportModal
        open={reportModalOpen}
        onClose={() => setReportModalOpen(false)}
        onCreated={() => navigate(`/reports`)}
      />
    </PageContainer>
  );
};
