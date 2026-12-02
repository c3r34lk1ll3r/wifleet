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
  Tabs,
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
} from "@ant-design/icons";
import { AuthUser } from "../../services/authProvider";
import { fetchDeviceInfoById, fetchAccessPoints } from "../../services/apiService";
import { listDevices, DevicePublic } from "../../services/deviceApi";
import {
  startDeauthAttack,
  startBeaconFloodAttack,
  startAuthFloodAttack,
  startJamAttack,
  startWpsAttack,
  getActiveAttacks,
  stopAttackById,
} from "../../services/attackApi";
import { DeviceInfo } from "../../types/device";
import { AttackInfo, AttackType, ActiveAttack } from "../../types/attack";
import { AccessPoint } from "../../types/accessPoint";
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

const { Title, Text, Paragraph } = Typography;
const { Option } = Select;

const DEVICE_RECHECK_MS = 15000;

const VALID_ATTACK_TABS = new Set(["deauth", "beacon_flood", "auth_flood", "jam", "wps"]);

// Rogue-AP infrastructure that the agent's attack registry tracks but the
// offensive-tools page must not surface — those belong on /rogue-ap. DHCP is
// pure infrastructure (dnsmasq); evil_twin and mana have their own dedicated
// page and shouldn't be duplicated here.
const ROGUE_AP_FAMILY: ReadonlySet<string> = new Set(["mana", "evil_twin", "dhcp_server"]);

export const OffensiveToolsPage: React.FC = () => {
  const sc = useSemanticColors();
  const { data: user } = useGetIdentity<AuthUser>();
  const [searchParams, setSearchParams] = useSearchParams();
  const [allDevices, setAllDevices] = useState<DevicePublic[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<number | undefined>(undefined);
  const [deviceInfo, setDeviceInfo] = useState<DeviceInfo | null>(null);
  const [deviceLoading, setDeviceLoading] = useState(false);
  // True only after an info fetch for the selected device actually failed —
  // distinct from "not fetched yet", so buttons don't flash disabled on load.
  const [deviceUnreachable, setDeviceUnreachable] = useState(false);
  const [activeAttacksList, setActiveAttacksList] = useState<ActiveAttack[]>([]);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [accessPoints, setAccessPoints] = useState<AccessPoint[]>([]);
  const [attackHistory, setAttackHistory] = useState<AttackHistoryEntry[]>([]);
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

  const loadDevices = useCallback(async () => {
    if (!user) return;
    setDeviceLoading(true);
    try {
      const devices = await listDevices();
      setAllDevices(devices);
      setSelectedDeviceId(prev => prev ?? devices.find(d => d.enabled)?.id);
    } catch {
      // Device list not critical
    } finally {
      setDeviceLoading(false);
    }
  }, [user?.id]);

  // `silent` skips the loading spinner — used by the background re-check.
  const refreshDeviceInfo = useCallback(async (silent = false) => {
    if (!user || selectedDeviceId === undefined) return;
    if (!silent) setDeviceLoading(true);
    try {
      const info = await fetchDeviceInfoById(selectedDeviceId);
      setDeviceInfo(info);
      setDeviceUnreachable(false);
    } catch {
      setDeviceInfo(null);
      setDeviceUnreachable(true);
    } finally {
      if (!silent) setDeviceLoading(false);
    }
  }, [user, selectedDeviceId]);

  const loadAccessPoints = useCallback(async () => {
    if (!user) return;
    try {
      const data = await fetchAccessPoints();
      if (data?.access_points) {
        setAccessPoints(data.access_points);
      }
    } catch {
      // AP list not critical
    }
  }, [user?.id]);

  const loadActiveAttacks = useCallback(async () => {
    if (!user) return;
    try {
      const response = await getActiveAttacks();
      if (response && response.success) {
        setActiveAttacksList(response.attacks || []);
      }
    } catch {
      // Active attacks not critical
    }
  }, [user?.id]);

  useEffect(() => {
    loadDevices();
    loadAccessPoints();
    loadActiveAttacks();
  }, [loadDevices, loadAccessPoints, loadActiveAttacks]);

  // Pre-fill forms when arriving with ?bssid=&ssid=&channel=&attack=
  // Consumes the params once (replaces URL) so a refresh doesn't re-fill over user edits.
  useEffect(() => {
    const bssid = searchParams.get("bssid");
    const ssid = searchParams.get("ssid");
    const channelStr = searchParams.get("channel");
    const attack = searchParams.get("attack");
    if (!bssid && !ssid && !channelStr && !attack) return;

    const channel = channelStr ? Number(channelStr) : undefined;
    if (bssid) {
      deauthForm.setFieldsValue({ bssid });
      authFloodForm.setFieldsValue({ bssid });
      if (channel !== undefined && !Number.isNaN(channel)) {
        authFloodForm.setFieldsValue({ channel });
      }
      beaconFloodForm.setFieldsValue({ bssid, ...(ssid ? { ssid } : {}), ...(channel !== undefined && !Number.isNaN(channel) ? { channel } : {}) });
      wpsForm.setFieldsValue({ bssid, ...(channel !== undefined && !Number.isNaN(channel) ? { channel } : {}) });
    }
    if (attack && VALID_ATTACK_TABS.has(attack)) setActiveTab(attack);

    message.info(`Pre-filled ${attack ?? "deauth"} target: ${ssid || bssid || ""}`);

    const next = new URLSearchParams(searchParams);
    ["bssid", "ssid", "channel", "attack"].forEach((k) => next.delete(k));
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams, deauthForm, authFloodForm, beaconFloodForm, wpsForm]);

  useEffect(() => {
    setDeviceUnreachable(false);
    if (selectedDeviceId !== undefined) refreshDeviceInfo();
  }, [selectedDeviceId, refreshDeviceInfo]);

  useEffect(() => {
    const interval = setInterval(() => loadActiveAttacks(), 5000);
    return () => clearInterval(interval);
  }, [loadActiveAttacks]);

  // Re-check reachability in the background so the start buttons follow the
  // device going offline / coming back without a manual Refresh.
  useEffect(() => {
    if (selectedDeviceId === undefined) return;
    const interval = setInterval(() => {
      if (!document.hidden) refreshDeviceInfo(true);
    }, DEVICE_RECHECK_MS);
    return () => clearInterval(interval);
  }, [selectedDeviceId, refreshDeviceInfo]);

  const selectedDeviceName = allDevices.find(d => d.id === selectedDeviceId)?.name;

  // Why attacks can't be started right now (null = they can). [U2]
  const startBlockedReason: string | null =
    selectedDeviceId === undefined
      ? "No device selected — add or enable one in Settings"
      : deviceUnreachable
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

  const handleStartAttack = async (attackType: AttackType, startFn: () => Promise<any>, form: FormInstance) => {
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

  const handleStopAttack = async (attackId: string, attackType: string, deviceId?: number) => {
    if (!user) return;
    setActionLoading(`stop-${attackId}`);
    try {
      const response = await stopAttackById(attackId, deviceId);
      if (response && response.success === false) {
        message.error(response.message || `Failed to stop attack`);
      } else {
        message.success(`${attackType} attack stopped`);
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
      if (ROGUE_AP_FAMILY.has(active.attack_type)) continue;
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
    <Card>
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
    <Card>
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
    <Card>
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
    <Card>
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
    <Card>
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

  return (
    <div style={{ padding: 24 }}>
      <Space orientation="vertical" size="large" style={{ width: "100%" }}>

        {/* Header */}
        <Card>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
            <div>
              <Title level={2} style={{ margin: 0 }}>
                <ThunderboltOutlined style={{ marginRight: 8, color: sc.accent("red") }} />
                Offensive Tools
              </Title>
              <Text type="secondary">
                WiFi attack and penetration testing toolkit
              </Text>
            </div>
            <Space>
              {activeAttacksList.length > 0 && (
                <Tag color="red" icon={<WarningOutlined />}>
                  {activeAttacksList.length} Active Attack{activeAttacksList.length > 1 ? "s" : ""}
                </Tag>
              )}
              <Select
                style={{ width: 180 }}
                value={selectedDeviceId}
                onChange={setSelectedDeviceId}
                placeholder="Select device"
                loading={deviceLoading}
              >
                {allDevices.filter(d => d.enabled).map(d => (
                  <Option key={d.id} value={d.id}>{d.name}</Option>
                ))}
              </Select>
              <Button
                icon={<ReloadOutlined />}
                onClick={() => { loadDevices(); refreshDeviceInfo(); loadActiveAttacks(); }}
                loading={deviceLoading}
              >
                Refresh
              </Button>
            </Space>
          </div>

          <Row gutter={16} style={{ marginTop: 24 }}>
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

          {startBlockedReason && (
            <Alert
              style={{ marginTop: 16 }}
              type="warning"
              showIcon
              title={startBlockedReason}
              description="Attacks can't be started until the device responds."
              action={
                selectedDeviceId !== undefined ? (
                  <Button size="small" onClick={() => refreshDeviceInfo()} loading={deviceLoading}>
                    Retry
                  </Button>
                ) : (
                  <Link to="/settings"><Button size="small">Open Settings</Button></Link>
                )
              }
            />
          )}
        </Card>

        {/* Authorization warning */}
        <Alert
          title="⚠️ AUTHORIZED USE ONLY"
          description="These tools are for authorized penetration testing and security research only. Unauthorized use against networks you don't own or have explicit permission to test is illegal and may result in criminal prosecution."
          type="error"
          showIcon
          icon={<WarningOutlined />}
        />

        {/* Attack history (unified: running from agent + stopped/failed from local log) */}
        <Card
          size="small"
          title={
            <Space>
              <HistoryOutlined />
              <Text strong>Attack History</Text>
              <Tag>{unifiedRows.length}</Tag>
              {activeAttacksList.length > 0 && (
                <Tag color="red">{activeAttacksList.length} running</Tag>
              )}
            </Space>
          }
          extra={
            attackHistory.length > 0 ? (
              <Popconfirm
                title="Clear attack history?"
                description="This only removes the local log — active attacks continue."
                onConfirm={handleClearHistory}
              >
                <Button size="small" icon={<DeleteOutlined />}>Clear</Button>
              </Popconfirm>
            ) : null
          }
        >
          {unifiedRows.length === 0 ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="No attacks launched yet"
            />
          ) : (
            <Table
              size="small"
              rowKey="rowKey"
              dataSource={unifiedRows}
              pagination={{ pageSize: 10, showSizeChanger: false }}
              scroll={{ x: 720 }}
              columns={[
                {
                  title: "Type",
                  dataIndex: "type",
                  key: "type",
                  render: (t: string) => {
                    const info = AttackInfo[t as AttackType];
                    return <Tag color="red">{info?.name || t.toUpperCase()}</Tag>;
                  },
                },
                {
                  title: "Status",
                  dataIndex: "status",
                  key: "status",
                  render: (s: UnifiedRow["status"]) => {
                    const colorMap = { running: "processing", stopped: "default", failed: "error" } as const;
                    return <Tag color={colorMap[s]}>{s.toUpperCase()}</Tag>;
                  },
                },
                {
                  title: "Target",
                  dataIndex: "target",
                  key: "target",
                  render: (target?: string) =>
                    target ? (
                      <Text type="secondary" style={{ fontSize: 12 }}>{target}</Text>
                    ) : (
                      <Text type="secondary">—</Text>
                    ),
                },
                {
                  title: "Device",
                  dataIndex: "deviceName",
                  key: "deviceName",
                  render: (name?: string) =>
                    name ? <Tag color="blue">{name}</Tag> : <Text type="secondary">—</Text>,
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
                  render: (_: any, r: UnifiedRow) => {
                    const end = r.stoppedAt ? new Date(r.stoppedAt).getTime() : Date.now();
                    const secs = Math.max(0, Math.floor((end - new Date(r.startedAt).getTime()) / 1000));
                    if (secs < 60) return <Text>{secs}s</Text>;
                    if (secs < 3600) return <Text>{Math.floor(secs / 60)}m {secs % 60}s</Text>;
                    const h = Math.floor(secs / 3600);
                    const m = Math.floor((secs % 3600) / 60);
                    return <Text>{h}h {m}m</Text>;
                  },
                },
                {
                  title: "Action",
                  key: "action",
                  render: (_: any, r: UnifiedRow) => {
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
                        onClick={() => handleStopAttack(r.attackId!, r.type, r.deviceId)}
                      >
                        Stop
                      </Button>
                    );
                  },
                },
              ]}
            />
          )}
        </Card>

        {/* Attack tabs */}
        <Tabs
          activeKey={activeTab}
          onChange={setActiveTab}
          items={[
            {
              key: "deauth",
              label: <span><DisconnectOutlined /> Deauthentication</span>,
              children: renderDeauthAttack(),
            },
            {
              key: "beacon_flood",
              label: <span><WifiOutlined /> Beacon Flood</span>,
              children: renderBeaconFloodAttack(),
            },
            {
              key: "auth_flood",
              label: <span><ThunderboltOutlined /> Auth Flood</span>,
              children: renderAuthFloodAttack(),
            },
            {
              key: "jam",
              label: <span><StopOutlined /> Channel Jamming</span>,
              children: renderJamAttack(),
            },
            {
              key: "wps",
              label: <span><KeyOutlined /> WPS Bruteforce</span>,
              children: renderWpsAttack(),
            },
          ]}
        />

      </Space>
    </div>
  );
};
