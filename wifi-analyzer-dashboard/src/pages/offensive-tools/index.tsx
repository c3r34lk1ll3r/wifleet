import React, { useState, useEffect, useCallback } from "react";
import { useGetIdentity } from "@refinedev/core";
import { Link, useSearchParams } from "react-router-dom";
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
  Input,
  InputNumber,
  Select,
  Switch,
  Collapse,
  Descriptions,
  Modal,
  Alert,
  Statistic,
  Table,
  AutoComplete,
  Popconfirm,
  Empty,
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
  HistoryOutlined,
  DeleteOutlined,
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
import { RelativeTime } from "../../components/RelativeTime";
import { useSemanticColors } from "../../theme/semantic";
import { PageContainer, PageHeader } from "../../components/layout/PageContainer";
import { useDeviceScope } from "../../contexts/DeviceScopeContext";
import { deviceIdParam } from "../../utils/deepLinks";
import { ChooseDevice } from "../../components/DeviceScope";
import { OPERATION_LABELS, stopOperation } from "../../components/ActiveOperationsDrawer";
import { NO_APS, NO_DEVICES, POLL, useAccessPoints, useActiveAttacks, useDeviceInfo, useDevices } from "../../hooks/queries";

const { Text, Paragraph } = Typography;
const { Option } = Select;

const LEGAL_ACK_KEY = "wifleet.offensiveNotice.ack";
const VALID_ATTACK_TABS = new Set(["deauth", "beacon_flood", "auth_flood", "jam", "wps"]);

// Rogue-AP infrastructure that the agent's attack registry tracks but the
// offensive-tools page must not surface — those belong on /rogue-ap. DHCP is
// pure infrastructure (dnsmasq); evil_twin and mana have their own dedicated
// page and shouldn't be duplicated here.
const ROGUE_AP_FAMILY: ReadonlySet<string> = new Set(["mana", "evil_twin", "dhcp_server"]);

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

  const filterApOption = (input: string, option?: { label: string; value: string }) => {
    if (!option) return false;
    const q = input.toLowerCase();
    return option.label.toLowerCase().includes(q) || option.value.toLowerCase().includes(q);
  };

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
    const bssid: string | undefined = values.bssid || values.target_bssid || undefined;
    const ap = bssid ? accessPoints.find(a => a.bssid.toLowerCase() === String(bssid).toLowerCase()) : undefined;
    const target =
      attackType === "beacon_flood"
        ? `${values.count ?? 50} fake APs${values.ssid ? ` named "${values.ssid}"` : " with random names"}`
        : bssid
          ? `${ap?.ssid ? `${ap.ssid} · ` : ""}${bssid}${attackType === "deauth" ? (values.client_mac ? ` → client ${values.client_mac}` : " → every client") : ""}`
          : "Every AP in range";
    const channel = values.channel ?? ap?.channel;
    const duration =
      attackType === "deauth" && values.count
        ? `${values.count} packets`
        : attackType === "wps"
          ? "Until the PIN is found, or you stop it"
          : "Continuous, until you stop it";
    const rows: [string, React.ReactNode][] = [
      ["Device", selectedDeviceName ?? "—"],
      ["Interface", values.interface],
      ["Target", target],
      ["Channel", channel ? String(channel) : "The interface's current channel"],
      ["Duration", duration],
    ];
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

  type UnifiedRow = {
    rowKey: string;
    type: string;
    status: AttackHistoryEntry["status"];
    deviceId?: number;
    deviceName?: string;
    target?: string;
    startedAt: string;
    stoppedAt?: string;
    attackId?: string;
    /** Running rows: the agent's interface (some types stop by interface). */
    iface?: string | null;
  };

  const unifiedRows = React.useMemo<UnifiedRow[]>(() => {
    const historyByAttackId = new Map<string, AttackHistoryEntry>();
    for (const h of attackHistory) {
      if (h.attackId) historyByAttackId.set(h.attackId, h);
    }

    const rows: UnifiedRow[] = [];
    const seenAttackIds = new Set<string>();

    // Running rows: source of truth is the server. Overlay device/target when a
    // matching history entry exists. Rogue-AP-family processes (mana / evil_twin
    // / dhcp_server) live on /rogue-ap and are filtered out here.
    for (const active of activeAttacksList) {
      // [W2] Rogue-AP-family processes are managed on /rogue-ap; the running
      // strip still lists them (with a link) so it matches the header's count.
      seenAttackIds.add(active.id);
      const match = historyByAttackId.get(active.id);
      const params = match?.params as Record<string, any> | undefined;
      const paramsTarget = params
        ? [params.bssid, params.ssid, params.interface, params.channel ? `ch${params.channel}` : undefined]
            .filter(Boolean)
            .join(" · ")
        : undefined;
      rows.push({
        rowKey: `live-${active.id}`,
        type: active.attack_type,
        status: "running",
        deviceId: active._device_id ?? match?.deviceId,
        deviceName: active._device_name ?? match?.deviceName,
        target: active.target ?? paramsTarget,
        startedAt: match?.startedAt ?? active.started_at,
        attackId: active.id,
        iface: active.interface,
      });
    }

    // History rows: stopped/failed + any running entries whose attack_id hasn't
    // shown up on the agent yet (will reconcile in the effect above).
    for (const h of attackHistory) {
      if (ROGUE_AP_FAMILY.has(String(h.type))) continue;
      if (h.attackId && seenAttackIds.has(h.attackId)) continue;
      const p = h.params as Record<string, any>;
      const parts: string[] = [];
      if (p?.bssid) parts.push(String(p.bssid));
      if (p?.ssid) parts.push(String(p.ssid));
      if (p?.interface) parts.push(String(p.interface));
      if (p?.channel) parts.push(`ch${p.channel}`);
      rows.push({
        rowKey: `hist-${h.id}`,
        type: String(h.type),
        status: h.status,
        deviceId: h.deviceId,
        deviceName: h.deviceName,
        target: parts.length > 0 ? parts.join(" · ") : undefined,
        startedAt: h.startedAt,
        stoppedAt: h.stoppedAt,
        attackId: h.attackId,
      });
    }

    rows.sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime());
    return rows;
  }, [activeAttacksList, attackHistory]);

  const renderInterfaceSelect = (monitorOnly: boolean = true) => {
    const interfaces = monitorOnly ? getMonitorInterfaces() : getManagedInterfaces();
    return (
      <Form.Item
        name="interface"
        label="Interface"
        rules={[{ required: true, message: "Select an interface" }]}
        extra={monitorOnly ? "Must be in monitor mode" : "Managed mode interface"}
      >
        <Select placeholder="Select interface" loading={deviceLoading}>
          {interfaces.map(iface => (
            <Option key={iface} value={iface}>{iface}</Option>
          ))}
          {interfaces.length === 0 && (
            <Option value="" disabled>
              No {monitorOnly ? 'monitor' : 'managed'} interfaces available
            </Option>
          )}
        </Select>
      </Form.Item>
    );
  };

  // ── Attack Forms ─────────────────────────────────────────────────────────────

  const renderDeauthAttack = () => (
    <Card title={AttackInfo.deauth.name}>
      <Paragraph type="secondary">
        {AttackInfo.deauth.description}. Disconnects clients by sending deauthentication frames.
      </Paragraph>
      <Form form={deauthForm} layout="vertical" initialValues={{ reason: 7 }}>
        <Row gutter={16}>
          <Col xs={24} md={8}>{renderInterfaceSelect()}</Col>
          <Col xs={24} md={8}>
            <Form.Item
              name="bssid"
              label="Target BSSID"
              rules={[{ required: true, message: 'Pick an AP or type a BSSID' }]}
              extra={accessPoints.length === 0 ? "No APs scanned yet — type BSSID manually" : `${accessPoints.length} scanned APs available`}
            >
              <AutoComplete
                options={apOptions}
                filterOption={filterApOption}
                placeholder="Search SSID, BSSID, or type AA:BB:CC:DD:EE:FF"
                allowClear
              />
            </Form.Item>
          </Col>
          <Col xs={24} md={8}>
            <Form.Item name="client_mac" label="Client MAC (optional)">
              <Input placeholder="Broadcast if empty" />
            </Form.Item>
          </Col>
        </Row>
        <Row gutter={16}>
          <Col xs={12} md={6}>
            <Form.Item name="count" label="Packet Count">
              <InputNumber min={0} placeholder="0=continuous" style={{ width: '100%' }} />
            </Form.Item>
          </Col>
          <Col xs={12} md={6}>
            <Form.Item name="reason" label="Reason Code">
              <InputNumber min={1} max={99} style={{ width: '100%' }} />
            </Form.Item>
          </Col>
        </Row>
        {renderStartButton('deauth', "Start Attack", () => handleStartAttack('deauth', () =>
            startDeauthAttack({ ...deauthForm.getFieldsValue(), device_id: selectedDeviceId }),
            deauthForm
          ))}
      </Form>
    </Card>
  );

  const renderBeaconFloodAttack = () => (
    <Card title={AttackInfo.beacon_flood.name}>
      <Paragraph type="secondary">
        {AttackInfo.beacon_flood.description}. Creates fake networks to confuse WiFi scanners.
      </Paragraph>
      <Form form={beaconFloodForm} layout="vertical" initialValues={{ count: 50, speed: 50, wpa: false }}>
        <Row gutter={16}>
          <Col xs={24} md={8}>{renderInterfaceSelect()}</Col>
          <Col xs={24} md={8}>
            <Form.Item name="ssid" label="SSID (optional)">
              <Input placeholder="Random if empty" />
            </Form.Item>
          </Col>
          <Col xs={24} md={8}>
            <Form.Item name="bssid" label="BSSID (optional)">
              <Input placeholder="Random if empty" />
            </Form.Item>
          </Col>
        </Row>
        <Row gutter={16}>
          <Col xs={12} md={4}>
            <Form.Item name="count" label="Fake APs">
              <InputNumber min={1} max={500} style={{ width: '100%' }} />
            </Form.Item>
          </Col>
          <Col xs={12} md={4}>
            <Form.Item name="speed" label="Speed (pkt/s)">
              <InputNumber min={1} max={500} style={{ width: '100%' }} />
            </Form.Item>
          </Col>
          <Col xs={12} md={4}>
            <Form.Item name="channel" label="Channel">
              <InputNumber min={1} max={165} style={{ width: '100%' }} />
            </Form.Item>
          </Col>
          <Col xs={12} md={6}>
            <Form.Item name="wpa" label="Advertise WPA" valuePropName="checked">
              <Switch />
            </Form.Item>
          </Col>
        </Row>
        {renderStartButton('beacon_flood', "Start Attack", () => handleStartAttack('beacon_flood', () =>
            startBeaconFloodAttack({ ...beaconFloodForm.getFieldsValue(), device_id: selectedDeviceId }),
            beaconFloodForm
          ))}
      </Form>
    </Card>
  );

  const renderAuthFloodAttack = () => (
    <Card title={AttackInfo.auth_flood.name}>
      <Paragraph type="secondary">
        {AttackInfo.auth_flood.description}. Can exhaust AP resources and cause denial of service.
      </Paragraph>
      <Form form={authFloodForm} layout="vertical" initialValues={{ mac_mode: 'random', speed: 50, burst_count: 1, use_real_oui: true }}>
        <Row gutter={16}>
          <Col xs={24} md={8}>{renderInterfaceSelect()}</Col>
          <Col xs={24} md={8}>
            <Form.Item
              name="bssid"
              label="Target BSSID"
              extra="Leave empty to target all APs"
            >
              <AutoComplete
                options={apOptions}
                filterOption={filterApOption}
                placeholder="All APs if empty — or search / type BSSID"
                allowClear
              />
            </Form.Item>
          </Col>
          <Col xs={24} md={8}>
            <Form.Item name="mac_mode" label="MAC Mode">
              <Select>
                <Option value="random">Random</Option>
                <Option value="sequential">Sequential</Option>
                <Option value="fixed">Fixed</Option>
              </Select>
            </Form.Item>
          </Col>
        </Row>
        <Row gutter={16}>
          <Col xs={12} md={4}>
            <Form.Item name="speed" label="Speed (pkt/s)">
              <InputNumber min={1} max={500} style={{ width: '100%' }} />
            </Form.Item>
          </Col>
          <Col xs={12} md={4}>
            <Form.Item name="burst_count" label="Burst">
              <InputNumber min={1} max={100} style={{ width: '100%' }} />
            </Form.Item>
          </Col>
          <Col xs={12} md={4}>
            <Form.Item name="channel" label="Channel">
              <InputNumber min={1} max={165} style={{ width: '100%' }} />
            </Form.Item>
          </Col>
          <Col xs={12} md={6}>
            <Form.Item name="use_real_oui" label="Real OUI" valuePropName="checked">
              <Switch />
            </Form.Item>
          </Col>
          <Col xs={12} md={6}>
            <Form.Item name="intelligent" label="Intelligent DoS" valuePropName="checked">
              <Switch />
            </Form.Item>
          </Col>
        </Row>
        {renderStartButton('auth_flood', "Start Attack", () => handleStartAttack('auth_flood', () =>
            startAuthFloodAttack({ ...authFloodForm.getFieldsValue(), device_id: selectedDeviceId }),
            authFloodForm
          ))}
      </Form>
    </Card>
  );

  const renderJamAttack = () => (
    <Card title={AttackInfo.jam.name}>
      <Paragraph type="secondary">
        {AttackInfo.jam.description}. Combines multiple techniques for maximum disruption.
      </Paragraph>
      <Form form={jamForm} layout="vertical" initialValues={{ mode: 'combined', intensity: 'medium', dwell_time: 500 }}>
        <Row gutter={16}>
          <Col xs={24} md={8}>{renderInterfaceSelect()}</Col>
          <Col xs={24} md={8}>
            <Form.Item name="mode" label="Jamming Mode">
              <Select>
                <Option value="deauth">Deauth Only</Option>
                <Option value="beacon">Beacon Only</Option>
                <Option value="cts">CTS Only</Option>
                <Option value="combined">Combined</Option>
              </Select>
            </Form.Item>
          </Col>
          <Col xs={24} md={8}>
            <Form.Item name="intensity" label="Intensity">
              <Select>
                <Option value="low">Low</Option>
                <Option value="medium">Medium</Option>
                <Option value="high">High</Option>
                <Option value="extreme">Extreme</Option>
              </Select>
            </Form.Item>
          </Col>
        </Row>
        <Row gutter={16}>
          <Col xs={12} md={4}>
            <Form.Item name="channel" label="Channel">
              <InputNumber min={1} max={165} style={{ width: '100%' }} />
            </Form.Item>
          </Col>
          <Col xs={12} md={4}>
            <Form.Item name="speed" label="Speed (pkt/s)">
              <InputNumber min={1} max={1000} style={{ width: '100%' }} />
            </Form.Item>
          </Col>
          <Col xs={24} md={8}>
            <Form.Item name="target_bssid" label="Target BSSID (optional)">
              <Input placeholder="All targets if empty" />
            </Form.Item>
          </Col>
          <Col xs={12} md={4}>
            <Form.Item name="dwell_time" label="Dwell (ms)">
              <InputNumber min={100} max={5000} style={{ width: '100%' }} />
            </Form.Item>
          </Col>
          <Col xs={12} md={4}>
            <Form.Item name="tkip_exploit" label="TKIP Exploit" valuePropName="checked">
              <Switch />
            </Form.Item>
          </Col>
        </Row>
        {renderStartButton('jam', "Start Jamming", () => handleStartAttack('jam', () =>
            startJamAttack({ ...jamForm.getFieldsValue(), device_id: selectedDeviceId }),
            jamForm
          ))}
      </Form>
    </Card>
  );

  const renderWpsAttack = () => (
    <Card title={AttackInfo.wps.name}>
      <Paragraph type="secondary">
        {AttackInfo.wps.description}. Supports Pixie Dust attack for vulnerable routers.
      </Paragraph>
      <Form form={wpsForm} layout="vertical" initialValues={{ delay: 1, lock_delay: 60, timeout: 5, pixie_dust: true }}>
        <Row gutter={16}>
          <Col xs={24} md={8}>{renderInterfaceSelect()}</Col>
          <Col xs={24} md={8}>
            <Form.Item name="bssid" label="Target BSSID" rules={[{ required: true }]}>
              <Input placeholder="AA:BB:CC:DD:EE:FF" />
            </Form.Item>
          </Col>
          <Col xs={24} md={8}>
            <Form.Item name="channel" label="Channel (optional)">
              <InputNumber min={1} max={165} placeholder="Auto-detect" style={{ width: '100%' }} />
            </Form.Item>
          </Col>
        </Row>
        <Row gutter={16}>
          <Col xs={24} md={8}>
            <Form.Item name="pin" label="Specific PIN (optional)">
              <Input placeholder="Try all if empty" maxLength={8} />
            </Form.Item>
          </Col>
          <Col xs={12} md={4}>
            <Form.Item name="delay" label="Delay (s)">
              <InputNumber min={0} max={10} style={{ width: '100%' }} />
            </Form.Item>
          </Col>
          <Col xs={12} md={4}>
            <Form.Item name="lock_delay" label="Lock Delay">
              <InputNumber min={0} max={300} style={{ width: '100%' }} />
            </Form.Item>
          </Col>
          <Col xs={12} md={4}>
            <Form.Item name="timeout" label="Timeout">
              <InputNumber min={1} max={30} style={{ width: '100%' }} />
            </Form.Item>
          </Col>
          <Col xs={12} md={4}>
            <Form.Item name="pixie_dust" label="Pixie Dust" valuePropName="checked">
              <Switch />
            </Form.Item>
          </Col>
        </Row>
        {renderStartButton('wps', "Start WPS Attack", () => handleStartAttack('wps', () =>
            startWpsAttack({ ...wpsForm.getFieldsValue(), device_id: selectedDeviceId }),
            wpsForm
          ))}
      </Form>
    </Card>
  );

  // ── [W2] Layout helpers ─────────────────────────────────────────────────────
  const LAUNCHERS: { key: "deauth" | "beacon_flood" | "auth_flood" | "jam" | "wps"; icon: React.ReactNode; line: string; render: () => React.ReactNode }[] = [
    { key: "deauth", icon: <DisconnectOutlined />, line: "Disconnect clients from an AP (forces reconnects, e.g. to capture a handshake)", render: renderDeauthAttack },
    { key: "beacon_flood", icon: <WifiOutlined />, line: "Advertise many fake networks", render: renderBeaconFloodAttack },
    { key: "auth_flood", icon: <ThunderboltOutlined />, line: "Flood APs with authentication requests", render: renderAuthFloodAttack },
    { key: "jam", icon: <StopOutlined />, line: "Disrupt a channel with deauth / beacon / CTS frames", render: renderJamAttack },
    { key: "wps", icon: <KeyOutlined />, line: "Brute-force a WPS PIN (Pixie Dust when vulnerable)", render: renderWpsAttack },
  ];
  const monitorCount = getMonitorInterfaces().length;

  const runningRows = unifiedRows.filter(r => r.status === "running");
  const pastRows = unifiedRows.filter(r => r.status !== "running");

  // Cell renderers shared by the running strip and the history table.
  const renderType = (t: string) => {
    const info = AttackInfo[t as AttackType];
    return <Tag color="red" style={{ margin: 0 }}>{info?.name ?? OPERATION_LABELS[t] ?? t}</Tag>;
  };
  const renderDuration = (r: UnifiedRow) => {
    const end = r.stoppedAt ? new Date(r.stoppedAt).getTime() : Date.now();
    const secs = Math.max(0, Math.floor((end - new Date(r.startedAt).getTime()) / 1000));
    if (secs < 60) return <Text>{secs}s</Text>;
    if (secs < 3600) return <Text>{Math.floor(secs / 60)}m {secs % 60}s</Text>;
    return <Text>{Math.floor(secs / 3600)}h {Math.floor((secs % 3600) / 60)}m</Text>;
  };
  const renderAction = (r: UnifiedRow) => {
    if (r.status !== "running") return null;
    if (ROGUE_AP_FAMILY.has(r.type)) {
      return (
        <Link to="/rogue-ap?from=offensive">
          <Button size="small">→ Rogue AP</Button>
        </Link>
      );
    }
    if (!r.attackId) return <Text type="secondary">—</Text>;
    return (
      <Button
        type="primary"
        danger
        icon={<StopOutlined />}
        size="small"
        loading={actionLoading === `stop-${r.attackId}`}
        onClick={() => handleStopAttack(r.attackId!, r.type, r.deviceId, r.iface)}
        aria-label={`Stop ${AttackInfo[r.type as AttackType]?.name ?? OPERATION_LABELS[r.type] ?? r.type}`}
      >
        Stop
      </Button>
    );
  };

  const historyColumns = [
    {
      title: "Type",
      dataIndex: "type",
      key: "type",
      render: (t: string) => renderType(t),
    },
    {
      title: "Status",
      dataIndex: "status",
      key: "status",
      render: (st: UnifiedRow["status"]) => {
        const colorMap = { running: "processing", stopped: "default", failed: "error" } as const;
        return <Tag color={colorMap[st]}>{st.toUpperCase()}</Tag>;
      },
    },
    {
      title: "Target",
      dataIndex: "target",
      key: "target",
      render: (target?: string) =>
        target ? <Text type="secondary" style={{ fontSize: 12 }}>{target}</Text> : <Text type="secondary">—</Text>,
    },
    {
      title: "Device",
      dataIndex: "deviceName",
      key: "deviceName",
      render: (name?: string) => (name ? <Tag color="blue">{name}</Tag> : <Text type="secondary">—</Text>),
    },
    {
      title: "Started",
      dataIndex: "startedAt",
      key: "startedAt",
      render: (t: string) => <RelativeTime value={t} />,
    },
    {
      title: "Duration",
      key: "duration",
      render: (_: unknown, r: UnifiedRow) => renderDuration(r),
    },
    {
      title: "Action",
      key: "action",
      render: (_: unknown, r: UnifiedRow) => renderAction(r),
    },
  ];

  if (selectedDeviceId === undefined) {
    return (
      <PageContainer>
        <PageHeader
          icon={<ThunderboltOutlined style={{ color: sc.accent("red") }} />}
          title="Offensive Tools"
          subtitle="WiFi attack and penetration testing toolkit"
        />
        <ChooseDevice what="Offensive Tools" />
      </PageContainer>
    );
  }

  return (
    <PageContainer>
        <PageHeader
          icon={<ThunderboltOutlined style={{ color: sc.accent("red") }} />}
          title="Offensive Tools"
          subtitle="WiFi attack and penetration testing toolkit"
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
        {runningRows.length > 0 && (
          <div style={{ position: "sticky", top: 0, zIndex: 10 }}>
            <Card
              size="small"
              title={<Space><ThunderboltOutlined style={{ color: sc.tone("critical") }} /><Text strong>Running now</Text><Tag color="red">{runningRows.length}</Tag></Space>}
              // Never cover the form: at most 30% of the screen, scrolls beyond.
              styles={{ body: { padding: 0, maxHeight: "30vh", overflowY: "auto" } }}
            >
              {/* A wrapping list, not a table: stays usable on phones. */}
              <div role="list">
                {runningRows.map((r, i) => (
                  <div
                    key={r.rowKey}
                    role="listitem"
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      alignItems: "center",
                      gap: 8,
                      padding: "6px 12px",
                      borderTop: i > 0 ? `1px solid ${sc.token.colorBorderSecondary}` : undefined,
                    }}
                  >
                    {renderType(r.type)}
                    <Text type="secondary" style={{ fontSize: 12, flex: "1 1 160px", minWidth: 0 }} ellipsis>
                      {r.target ?? "—"}
                    </Text>
                    {r.deviceName && <Tag color="blue" style={{ margin: 0 }}>{r.deviceName}</Tag>}
                    {renderDuration(r)}
                    {renderAction(r)}
                  </div>
                ))}
              </div>
            </Card>
          </div>
        )}

        {/* [W2] Launcher: pick the attack on the left, its form on the right. */}
        <Row gutter={[16, 16]} align="top">
          <Col xs={24} lg={7}>
            <Card size="small" title="Attacks" styles={{ body: { padding: 8 } }}>
              <div role="tablist" aria-label="Attack type" aria-orientation="vertical">
                {LAUNCHERS.map((l) => {
                  const active = activeTab === l.key;
                  const ready = monitorCount > 0;
                  return (
                    <button
                      key={l.key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setActiveTab(l.key)}
                      style={{
                        display: "block",
                        width: "100%",
                        textAlign: "left",
                        font: "inherit",
                        color: "inherit",
                        cursor: "pointer",
                        border: `1px solid ${active ? sc.token.colorPrimaryBorder : "transparent"}`,
                        background: active ? sc.token.colorPrimaryBg : "transparent",
                        borderRadius: sc.token.borderRadius,
                        padding: "8px 10px",
                        marginBottom: 4,
                      }}
                    >
                      <Space size={8} style={{ width: "100%", justifyContent: "space-between" }}>
                        <Space size={6}>{l.icon}<Text strong>{AttackInfo[l.key].name}</Text></Space>
                        <Tooltip title={ready ? `${monitorCount} monitor-mode interface${monitorCount === 1 ? "" : "s"} on ${selectedDeviceName}` : `Needs an interface in monitor mode; ${selectedDeviceName} has none`}>
                          <Tag color={ready ? "success" : "warning"} style={{ margin: 0 }}>monitor</Tag>
                        </Tooltip>
                      </Space>
                      <Text type="secondary" style={{ display: "block", fontSize: 12, marginTop: 2 }}>{l.line}</Text>
                    </button>
                  );
                })}
              </div>
            </Card>
          </Col>
          <Col xs={24} lg={17}>
            {/* Every form stays mounted (hidden when not selected) so deep links
                can fill any of them and switching keeps what was typed. */}
            {LAUNCHERS.map((l) => (
              <div key={l.key} role="tabpanel" hidden={activeTab !== l.key} aria-label={AttackInfo[l.key].name}>
                {l.render()}
              </div>
            ))}
          </Col>
        </Row>

        {/* [W2] Finished and failed attacks, folded away. */}
        <Collapse
          items={[{
            key: "history",
            label: (
              <Space>
                <HistoryOutlined />
                <Text strong>Attack history</Text>
                <Tag>{pastRows.length}</Tag>
              </Space>
            ),
            extra: attackHistory.length > 0 ? (
              <span onClick={(e) => e.stopPropagation()}>
                <Popconfirm
                  title="Clear attack history?"
                  description="This only removes the local log — active attacks continue."
                  onConfirm={handleClearHistory}
                >
                  <Button size="small" icon={<DeleteOutlined />}>Clear</Button>
                </Popconfirm>
              </span>
            ) : undefined,
            children: pastRows.length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No finished attacks yet" />
            ) : (
              <Table
                size="small"
                rowKey="rowKey"
                dataSource={pastRows}
                pagination={{ pageSize: 10, showSizeChanger: false }}
                scroll={{ x: 720 }}
                columns={historyColumns}
              />
            ),
          }]}
        />

    </PageContainer>
  );
};
