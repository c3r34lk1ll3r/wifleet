import React, { useState, useEffect, useCallback } from "react";
import { useGetIdentity } from "@refinedev/core";
import { useSearchParams } from "react-router-dom";
import {
  Card,
  Typography,
  message,
  Button,
  Space,
  Tag,
  Row,
  Col,
  Form,
  type FormInstance,
  Descriptions,
  Modal,
  Alert,
  Statistic,
  Tooltip,
} from "antd";
import {
  ThunderboltOutlined,
  StopOutlined,
  PlayCircleOutlined,
  WarningOutlined,
  WifiOutlined,
  DisconnectOutlined,
  RadarChartOutlined,
  KeyOutlined,
  ReloadOutlined,
  ClusterOutlined,
} from "@ant-design/icons";
import { AuthUser } from "../../services/authProvider";
import {
  startDeauthAttack,
  startBeaconFloodAttack,
  startAuthFloodAttack,
  startJamAttack,
  startWpsAttack,
} from "../../services/attackApi";
import { AttackInfo, AttackType, ActiveAttack } from "../../types/attack";
import {
  AttackHistoryEntry,
  appendAttackHistory,
  clearAttackHistory,
  generateId,
  markStoppedById,
  pruneAttackHistoryByTypes,
  updateAttackHistory,
} from "../../utils/attackHistory";
import { useSemanticColors } from "../../theme/semantic";
import { PageContainer, PageHeader } from "../../components/layout/PageContainer";
import { useDeviceScope } from "../../contexts/DeviceScopeContext";
import { deviceIdParam } from "../../utils/deepLinks";
import { ChooseDevice } from "../../components/DeviceScope";
import { OPERATION_LABELS, stopOperation } from "../../components/ActiveOperationsDrawer";
import { AuthFloodForm, BeaconFloodForm, DeauthForm, JamForm, WpsForm } from "./AttackForms";
import { AttackHistoryPanel, AttackLauncher, RunningStrip, type Launcher } from "./AttackPanels";
import { startSummary } from "./startSummary";
import { ROGUE_AP_FAMILY, buildUnifiedRows, type UnifiedRow } from "./history";
import { NO_APS, NO_DEVICES, POLL, useAccessPoints, useActiveAttacks, useDeviceInfo, useDevices } from "../../hooks/queries";

const { Text } = Typography;

const LEGAL_ACK_KEY = "wifleet.offensiveNotice.ack";
const VALID_ATTACK_TABS = new Set(["deauth", "beacon_flood", "auth_flood", "jam", "wps"]);

const NO_ATTACKS: ActiveAttack[] = [];

export const OffensiveToolsPage: React.FC = () => {
  const sc = useSemanticColors();
  const { data: user } = useGetIdentity<AuthUser>();
  const [searchParams, setSearchParams] = useSearchParams();
  // [U1] Attacks run on the header's scoped device; with "All" the page asks
  // for one (ChooseDevice) instead of keeping its own selector.
  const { deviceId: selectedDeviceId, setScope, deviceName } = useDeviceScope();
  // [F5] Shared queries: device list, the selected device's info (polled every
  // 15 s — this is also the reachability re-check) and active attacks (5 s here;
  // the header shares the same query).
  const { data: allDevices = NO_DEVICES, refetch: refetchDevices } = useDevices();
  const deviceInfoQuery = useDeviceInfo(selectedDeviceId);
  const activeAttacksQuery = useActiveAttacks({ poll: POLL.activeAttacks });
  const deviceInfo = deviceInfoQuery.data ?? null;
  // True only after an info fetch for the selected device actually failed —
  // distinct from "not fetched yet", so buttons don't flash disabled on load.
  const deviceUnreachable = deviceInfoQuery.isError;
  const activeAttacksList = activeAttacksQuery.data ?? NO_ATTACKS;
  // Spinner for the first load and manual refreshes only, not background polls.
  const [manualRefresh, setManualRefresh] = useState(false);
  const deviceLoading = deviceInfoQuery.isLoading || manualRefresh;
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  // [F5] Shared fan-out AP list (BSSID pickers); live events keep it fresh.
  const accessPoints = useAccessPoints().data ?? NO_APS;
  const [attackHistory, setAttackHistory] = useState<AttackHistoryEntry[]>([]);
  // [W2] Acknowledged once per browser; after that the notice is one line.
  const [legalAcked, setLegalAcked] = useState(() => localStorage.getItem(LEGAL_ACK_KEY) === "1");
  const acknowledgeLegal = () => {
    localStorage.setItem(LEGAL_ACK_KEY, "1");
    setLegalAcked(true);
  };
  const [activeTab, setActiveTab] = useState<string>(() => {
    const t = searchParams.get("attack");
    return t && VALID_ATTACK_TABS.has(t) ? t : "deauth";
  });

  useEffect(() => {
    // Evict any rogue-AP-family entries lingering in pre-filter local storage,
    // then load the cleaned list.
    setAttackHistory(pruneAttackHistoryByTypes(user?.id, ROGUE_AP_FAMILY));
  }, [user?.id]);

  const apOptions = React.useMemo(
    () =>
      accessPoints.map(ap => ({
        value: ap.bssid,
        label: `${ap.ssid || 'Hidden Network'} · ${ap.bssid} · Ch ${ap.channel}`,
      })),
    [accessPoints]
  );

  const [deauthForm] = Form.useForm();
  const [beaconFloodForm] = Form.useForm();
  const [authFloodForm] = Form.useForm();
  const [jamForm] = Form.useForm();
  const [wpsForm] = Form.useForm();

  const loadDevices = useCallback(() => { void refetchDevices(); }, [refetchDevices]);

  const refreshDeviceInfo = useCallback(async () => {
    if (selectedDeviceId === undefined) return;
    setManualRefresh(true);
    try {
      await deviceInfoQuery.refetch();
    } finally {
      setManualRefresh(false);
    }
  }, [selectedDeviceId, deviceInfoQuery]);

  const loadActiveAttacks = useCallback(() => { void activeAttacksQuery.refetch(); }, [activeAttacksQuery]);

  // [W1] A deep link names the device that saw the target (?device_id=):
  // switch the global scope to it first, so the attack runs there.
  useEffect(() => {
    const linked = deviceIdParam(searchParams);
    if (linked === undefined) return;
    if (linked !== selectedDeviceId) {
      setScope(linked);
      message.info(`Switched to ${deviceName(linked)}, the device that saw this target`);
    }
    const next = new URLSearchParams(searchParams);
    next.delete("device_id");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams, selectedDeviceId, setScope, deviceName]);

  // Pre-fill forms when arriving with ?bssid=&ssid=&channel=&attack=[&client=]
  // Consumes the params once (replaces URL) so a refresh doesn't re-fill over user edits.
  // Waits for a device: until one is chosen the forms aren't on screen.
  useEffect(() => {
    if (selectedDeviceId === undefined || searchParams.has("device_id")) return;
    const bssid = searchParams.get("bssid");
    const ssid = searchParams.get("ssid");
    const channelStr = searchParams.get("channel");
    const attack = searchParams.get("attack");
    const client = searchParams.get("client");
    if (!bssid && !ssid && !channelStr && !attack) return;

    const channel = channelStr ? Number(channelStr) : undefined;
    if (bssid) {
      deauthForm.setFieldsValue({ bssid, ...(client ? { client_mac: client } : {}) });
      authFloodForm.setFieldsValue({ bssid });
      if (channel !== undefined && !Number.isNaN(channel)) {
        authFloodForm.setFieldsValue({ channel });
      }
      beaconFloodForm.setFieldsValue({ bssid, ...(ssid ? { ssid } : {}), ...(channel !== undefined && !Number.isNaN(channel) ? { channel } : {}) });
      wpsForm.setFieldsValue({ bssid, ...(channel !== undefined && !Number.isNaN(channel) ? { channel } : {}) });
    }
    if (attack && VALID_ATTACK_TABS.has(attack)) setActiveTab(attack);

    message.info(`Pre-filled ${attack ?? "deauth"} target: ${client ? `${client} on ` : ""}${ssid || bssid || ""}`);

    const next = new URLSearchParams(searchParams);
    ["bssid", "ssid", "channel", "attack", "client"].forEach((k) => next.delete(k));
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams, selectedDeviceId, deauthForm, authFloodForm, beaconFloodForm, wpsForm]);


  const selectedDeviceName = allDevices.find(d => d.id === selectedDeviceId)?.name;

  // Why attacks can't be started right now (null = they can). [U2] The page-wide
  // DeviceHealthBanner explains the outage and offers Retry; the buttons only
  // need the reason in their tooltip.
  const startBlockedReason: string | null = deviceUnreachable
    ? `${selectedDeviceName ?? "Device"} is unreachable — check that the agent is running`
    : null;

  const renderStartButton = (attack: AttackType, label: string, onClick: () => void) => (
    <Tooltip title={startBlockedReason ?? ""}>
      <Button
        type="primary"
        danger
        icon={<PlayCircleOutlined />}
        loading={actionLoading === attack}
        disabled={startBlockedReason !== null}
        onClick={onClick}
      >
        {label}
      </Button>
    </Tooltip>
  );

  const getMonitorInterfaces = () =>
    deviceInfo ? deviceInfo.interfaces.filter(i => i.mode === 'monitor').map(i => i.name) : [];

  const getManagedInterfaces = () =>
    deviceInfo ? deviceInfo.interfaces.filter(i => i.mode === 'managed').map(i => i.name) : [];

  // [W2] Starting an attack is an outward RF action: validate the form, show
  // what will happen (attack, device, interface, target, channel, duration)
  // and only start on explicit confirmation.
  const handleStartAttack = async (attackType: AttackType, startFn: () => Promise<any>, form: FormInstance) => {
    let values: Record<string, any>;
    try {
      values = await form.validateFields();
    } catch {
      return; // the form shows what's missing
    }
    const rows = startSummary(attackType, values, accessPoints, selectedDeviceName);
    Modal.confirm({
      title: `Start ${AttackInfo[attackType].name}?`,
      icon: <WarningOutlined />,
      width: 520,
      content: (
        <Space orientation="vertical" size={12} style={{ width: "100%" }}>
          <Descriptions size="small" column={1} bordered items={rows.map(([label, children]) => ({ key: label, label, children }))} />
          <Text type="secondary">Only against networks you own or are explicitly authorized to test.</Text>
        </Space>
      ),
      okText: "Start attack",
      okButtonProps: { danger: true },
      onOk: () => launchAttack(attackType, startFn, form),
    });
  };

  const launchAttack = async (attackType: AttackType, startFn: () => Promise<any>, form: FormInstance) => {
    if (!user) return;
    setActionLoading(attackType);
    const params = form.getFieldsValue();
    const selectedDevice = allDevices.find(d => d.id === selectedDeviceId);
    const historyId = generateId();
    try {
      const response = await startFn();
      const failed = response && response.success === false;
      // Channel jam spawns multiple children; pick the first id for tracking.
      const attackId =
        (typeof response?.attack_id === "string" && response.attack_id) ||
        (Array.isArray(response?.attack_ids) && response.attack_ids[0]) ||
        undefined;
      const entry: AttackHistoryEntry = {
        id: historyId,
        type: attackType,
        deviceId: selectedDeviceId,
        deviceName: selectedDevice?.name,
        params,
        startedAt: new Date().toISOString(),
        status: failed ? "failed" : "running",
        attackId,
        stoppedAt: failed ? new Date().toISOString() : undefined,
        message: response?.message,
      };
      setAttackHistory(appendAttackHistory(user.id, entry));
      if (failed) {
        message.error(response.message || `Failed to start ${AttackInfo[attackType].name} attack`);
      } else {
        message.success(`${AttackInfo[attackType].name} attack started`);
        form.resetFields();
        loadActiveAttacks();
      }
    } catch (error) {
      const msg = (error as Error).message;
      setAttackHistory(
        appendAttackHistory(user.id, {
          id: historyId,
          type: attackType,
          deviceId: selectedDeviceId,
          deviceName: selectedDevice?.name,
          params,
          startedAt: new Date().toISOString(),
          stoppedAt: new Date().toISOString(),
          status: "failed",
          message: msg,
        }),
      );
      message.error(`Failed to start attack: ${msg}`);
    } finally {
      setActionLoading(null);
    }
  };

  // [W2] Each operation type stops through its own route (packet capture,
  // rogue AP and DHCP clean up their interface state; see stopOperation).
  const handleStopAttack = async (attackId: string, attackType: string, deviceId?: number, iface?: string | null) => {
    if (!user) return;
    setActionLoading(`stop-${attackId}`);
    try {
      const response = await stopOperation({ id: attackId, attack_type: attackType, interface: iface, _device_id: deviceId, started_at: "" });
      if (response && response.success === false) {
        message.error(response.message || `Failed to stop attack`);
      } else {
        message.success(`${AttackInfo[attackType as AttackType]?.name ?? OPERATION_LABELS[attackType] ?? attackType} stopped`);
        setAttackHistory(markStoppedById(user.id, attackId, new Date().toISOString()));
        loadActiveAttacks();
      }
    } catch (error) {
      message.error(`Failed to stop attack: ${(error as Error).message}`);
    } finally {
      setActionLoading(null);
    }
  };

  const handleClearHistory = () => {
    if (!user) return;
    clearAttackHistory(user.id);
    setAttackHistory([]);
    message.success("Attack history cleared");
  };

  // Reconcile history with active attacks: anything in history marked running whose
  // attack_id is no longer in the active list — treat as stopped (agent ended it).
  useEffect(() => {
    if (!user) return;
    const activeIds = new Set(activeAttacksList.map(a => a.id));
    let updated: AttackHistoryEntry[] = attackHistory;
    let changed = false;
    for (const entry of attackHistory) {
      if (entry.status === "running" && entry.attackId !== undefined && !activeIds.has(entry.attackId)) {
        updated = updateAttackHistory(user.id, entry.id, {
          status: "stopped",
          stoppedAt: new Date().toISOString(),
        });
        changed = true;
      }
    }
    if (changed) setAttackHistory(updated);
  }, [activeAttacksList, user?.id]);

  const unifiedRows = React.useMemo(
    () => buildUnifiedRows(activeAttacksList, attackHistory),
    [activeAttacksList, attackHistory],
  );

  // [M1] Forms live in AttackForms.tsx; this binds each to its start call.
  const formProps = <P,>(attack: AttackType, form: FormInstance, startFn: (p: P & { device_id?: number }) => Promise<unknown>) => ({
    form,
    interfaces: getMonitorInterfaces(),
    interfacesLoading: deviceLoading,
    apOptions,
    start: (label: string) =>
      renderStartButton(attack, label, () =>
        handleStartAttack(attack, () => startFn({ ...form.getFieldsValue(), device_id: selectedDeviceId }), form),
      ),
  });

  // ── [W2] Layout helpers ─────────────────────────────────────────────────────
  const LAUNCHERS: Launcher[] = [
    { key: "deauth", icon: <DisconnectOutlined />, line: "Disconnect clients from an AP (forces reconnects, e.g. to capture a handshake)", render: () => <DeauthForm {...formProps("deauth", deauthForm, startDeauthAttack)} /> },
    { key: "beacon_flood", icon: <WifiOutlined />, line: "Advertise many fake networks", render: () => <BeaconFloodForm {...formProps("beacon_flood", beaconFloodForm, startBeaconFloodAttack)} /> },
    { key: "auth_flood", icon: <ThunderboltOutlined />, line: "Flood APs with authentication requests", render: () => <AuthFloodForm {...formProps("auth_flood", authFloodForm, startAuthFloodAttack)} /> },
    { key: "jam", icon: <StopOutlined />, line: "Disrupt a channel with deauth / beacon / CTS frames", render: () => <JamForm {...formProps("jam", jamForm, startJamAttack)} /> },
    { key: "wps", icon: <KeyOutlined />, line: "Brute-force a WPS PIN (Pixie Dust when vulnerable)", render: () => <WpsForm {...formProps("wps", wpsForm, startWpsAttack)} /> },
  ];
  const monitorCount = getMonitorInterfaces().length;

  const runningRows = unifiedRows.filter(r => r.status === "running");
  const pastRows = unifiedRows.filter(r => r.status !== "running");

  // [M1] Stop from the strip / history: the agent's id + type + interface.
  const stopProps = {
    stoppingId: actionLoading?.startsWith("stop-") ? actionLoading.slice(5) : null,
    onStop: (r: UnifiedRow) => void handleStopAttack(r.attackId!, r.type, r.deviceId, r.iface),
  };

  if (selectedDeviceId === undefined) {
    return (
      <PageContainer>
        <PageHeader
          icon={<ThunderboltOutlined style={{ color: sc.accent("red") }} />}
          title="Attacks"
          subtitle="WiFi attacks for authorized penetration testing"
        />
        <ChooseDevice what="The Attacks page" />
      </PageContainer>
    );
  }

  return (
    <PageContainer>
        <PageHeader
          icon={<ThunderboltOutlined style={{ color: sc.accent("red") }} />}
          title="Attacks"
          subtitle="WiFi attacks for authorized penetration testing"
          extra={<>
              {activeAttacksList.length > 0 && (
                <Tag color="red" icon={<WarningOutlined />}>
                  {activeAttacksList.length} Active Attack{activeAttacksList.length > 1 ? "s" : ""}
                </Tag>
              )}
              {selectedDeviceName && <Tag icon={<ClusterOutlined />}>{selectedDeviceName}</Tag>}
              <Button
                icon={<ReloadOutlined />}
                onClick={() => { loadDevices(); refreshDeviceInfo(); loadActiveAttacks(); }}
                loading={deviceLoading}
              >
                Refresh
              </Button>
          </>}
        >
          <Row gutter={16}>
            <Col xs={12} sm={8}>
              <Card>
                <Statistic
                  title="Monitor Interfaces"
                  value={deviceUnreachable ? "—" : getMonitorInterfaces().length}
                  prefix={<RadarChartOutlined />}
                />
              </Card>
            </Col>
            <Col xs={12} sm={8}>
              <Card>
                <Statistic
                  title="Managed Interfaces"
                  value={deviceUnreachable ? "—" : getManagedInterfaces().length}
                  prefix={<WifiOutlined />}
                />
              </Card>
            </Col>
            <Col xs={12} sm={8}>
              <Card>
                <Statistic
                  title="Active Attacks"
                  value={activeAttacksList.length}
                  prefix={<ThunderboltOutlined />}
                  styles={{ content: { color: activeAttacksList.length > 0 ? sc.tone("critical") : undefined } }}
                />
              </Card>
            </Col>
          </Row>

        </PageHeader>

        {/* [W2] Legal notice: in full until acknowledged, then one line. */}
        {legalAcked ? (
          <Alert
            type="error"
            showIcon
            icon={<WarningOutlined />}
            title="Authorized use only: test networks you own or have written permission to test."
          />
        ) : (
          <Alert
            title="⚠️ AUTHORIZED USE ONLY"
            description="These tools are for authorized penetration testing and security research only. Unauthorized use against networks you don't own or have explicit permission to test is illegal and may result in criminal prosecution."
            type="error"
            showIcon
            icon={<WarningOutlined />}
            action={<Button size="small" danger onClick={acknowledgeLegal}>I understand</Button>}
          />
        )}

        {/* [W2] Running attacks stay in view (sticky) with their Stop buttons. */}
        <RunningStrip rows={runningRows} {...stopProps} />

        {/* [W2] Launcher: pick the attack on the left, its form on the right. */}
        <AttackLauncher
          launchers={LAUNCHERS}
          active={activeTab}
          onSelect={setActiveTab}
          monitorCount={monitorCount}
          deviceName={selectedDeviceName}
        />

        {/* [W2] Finished and failed attacks, folded away. */}
        <AttackHistoryPanel rows={pastRows} canClear={attackHistory.length > 0} onClear={handleClearHistory} {...stopProps} />

    </PageContainer>
  );
};
