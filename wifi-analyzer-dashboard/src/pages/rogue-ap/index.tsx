import { isFormValidationError } from "../../utils/errors";
import React, { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { useGetIdentity } from "@refinedev/core";
import {
  Typography,
  message,
  Modal,
  notification,
  Button,
  Space,
  Tag,
  Form,
  Tabs,
  Tooltip,
  Badge,
} from "antd";
import {
  WifiOutlined,
  ReloadOutlined,
  InfoCircleOutlined,
  UserOutlined,
  DisconnectOutlined,
  StopOutlined,
  SettingOutlined,
  ClusterOutlined,
} from "@ant-design/icons";
import { ConfigTab, StatusTab, ClientsTab, SetupTab, RogueApAlerts } from "./components";
import { ErrorBoundary } from "../../components/ErrorBoundary";
import { isErrorResponse, getErrorMessage } from "./errorUtils";
import {
  SIGNAL_STRONG_DBM, SIGNAL_WEAK_DBM, ROGUE_AP_POLL_INTERVAL_MS,
  OFFLINE_BACKOFF_STEPS_MS, OFFLINE_STOP_AFTER_FAILURES,
} from "./constants";
import { AuthUser } from "../../services/authProvider";
import { debugWarn } from "../../utils/debug";
import { fetchDeviceInfoById } from "../../services/apiService";
import { NO_APS, useAccessPoints } from "../../hooks/queries";
import { useWsEvent } from "../../contexts/WebSocketContext";
import {
  startManaAttack,
  stopManaAttack,
  getManaStatus,
  stopAttackById,
  getActiveAttacks,
  getDhcpInterfaceInfo,
  startDhcpServer,
  deauthManaClient,
  disassociateManaClient,
  pollManaClient,
  enableManaAp,
  disableManaAp,
  stopManaAp,
  pingHostapd,
  listHostapdCerts,
  generateHostapdCerts,
  deleteHostapdCerts,
  uploadHostapdCerts,
} from "../../services/attackApi";
import { DeviceInfo } from "../../types/device";
import { ManaStatus, ManaAttackParams, ActiveAttack, HostapdCertInfo, EapCredential, EventLogEntry } from "../../types/attack";
import type { DHCPInterfaceInfo } from "./components/types";
import { useSemanticColors } from "../../theme/semantic";
import { PageContainer, PageHeader } from "../../components/layout/PageContainer";
import { useDeviceScope } from "../../contexts/DeviceScopeContext";
import { deviceIdParam, mapApSecurityToFormValue } from "../../utils/deepLinks";
import { useSearchParams } from "react-router-dom";
import { ChooseDevice } from "../../components/DeviceScope";
import { useDevices } from "../../hooks/queries";

const { Text } = Typography;

export const RogueAPPage: React.FC = () => {
  const sc = useSemanticColors();
  const { data: user } = useGetIdentity<AuthUser>();
  // [F5] Shared device list.
  const { refetch: refetchDevices, isError: devicesError } = useDevices();
  // [U1] The rogue AP runs on the header's scoped device; with "All" the page
  // asks for one (ChooseDevice) instead of keeping its own selector.
  const { deviceId: selectedDeviceId, device: selectedDevice, setScope, deviceName } = useDeviceScope();
  const [searchParams, setSearchParams] = useSearchParams();
  const [deviceInfo, setDeviceInfo] = useState<DeviceInfo | null>(null);
  const [deviceLoading, setDeviceLoading] = useState(false);
  // [F5] Shared fan-out AP list (target picker); live events keep it fresh.
  const accessPoints = useAccessPoints().data ?? NO_APS;
  const [rogueApForm] = Form.useForm();
  const [dhcpForm] = Form.useForm();
  const [certForm] = Form.useForm();
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [karmaEnabled, setKarmaEnabled] = useState(false);
  const [eapEnabled, setEapEnabled] = useState(false);
  const [securityType, setSecurityType] = useState<string>('open');
  const [hostapdAlive, setHostapdAlive] = useState(false);
  const [manaStatus, setManaStatus] = useState<ManaStatus | null>(null);
  const [manaStatusLoading, setManaStatusLoading] = useState(false);
  const [selectedInterface, setSelectedInterface] = useState<string>('');
  const [dhcpInterfaceInfo, setDhcpInterfaceInfo] = useState<DHCPInterfaceInfo | null>(null);
  const [activeAttacks, setActiveAttacks] = useState<ActiveAttack[]>([]);
  const [certs, setCerts] = useState<HostapdCertInfo[]>([]);
  const [eapUsers, setEapUsers] = useState<{identity: string; password: string}[]>([]);
  const [certsLoading, setCertsLoading] = useState(false);
  // [C1] Polling state machine — tracks consecutive failures for exponential backoff.
  // deviceOnline is also consumed by ConfigTab to disable start buttons when offline (C3).
  const [deviceOnline, setDeviceOnline] = useState(true);
  const [pollingPaused, setPollingPaused] = useState(false);
  const consecutiveFailuresRef = useRef(0);

  // [C2] Active tab is now controlled so empty-state links can jump to the Config tab (C5/C14)
  const [activeTab, setActiveTab] = useState<string>('config');

  // [C2] Track viewport width for responsive tweaks
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia('(max-width: 576px)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 576px)');
    const handler = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  // [B1] Refs for polling callbacks — avoids resetting the interval on every render
  // [C1] checkHostapdAliveRef returns a boolean so the poll tick can drive the
  // offline state machine from a single signal (ping success/failure).
  const checkHostapdAliveRef = useRef<() => Promise<boolean>>(async () => true);
  const loadActiveAttacksRef = useRef<() => void>(() => {});
  const loadManaStatusRef = useRef<() => void>(() => {});
  const loadDhcpInterfaceInfoRef = useRef<() => void>(() => {});

  // ====================== Event Handlers ======================

  const handleLoudModeChange = (checked: boolean) => {
    rogueApForm.setFieldsValue({ loud_mode: checked });
    if (checked) {
      rogueApForm.setFieldsValue({ karma_enabled: true });
      setKarmaEnabled(true);
    }
  };

  const handleKarmaChange = (checked: boolean) => {
    rogueApForm.setFieldsValue({ karma_enabled: checked });
    setKarmaEnabled(checked);
    if (!checked) {
      rogueApForm.setFieldsValue({ loud_mode: false });
    }
  };

  const handleSecurityChange = (value: string) => {
    setSecurityType(value);
    if (value === 'wpa-enterprise') {
      setEapEnabled(true);
    } else {
      setEapEnabled(false);
    }
  };

  // [W1] "Clone as rogue AP" deep link: /rogue-ap?bssid=&ssid=&channel=&security=&device_id=
  // First switch the scope to the device that saw the AP, then (once the
  // config form is on screen) fill it in. Consumed once, like Offensive Tools.
  useEffect(() => {
    const linked = deviceIdParam(searchParams);
    if (linked === undefined) return;
    if (linked !== selectedDeviceId) {
      setScope(linked);
      message.info(`Switched to ${deviceName(linked)}, the device that saw this AP`);
    }
    const next = new URLSearchParams(searchParams);
    next.delete('device_id');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams, selectedDeviceId, setScope, deviceName]);

  useEffect(() => {
    if (selectedDeviceId === undefined || searchParams.has('device_id')) return;
    const bssid = searchParams.get('bssid');
    const ssid = searchParams.get('ssid');
    if (!bssid && !ssid) return;
    const channel = Number(searchParams.get('channel'));
    const security = mapApSecurityToFormValue(searchParams.get('security'));
    setActiveTab('config');
    rogueApForm.setFieldsValue({
      ...(bssid ? { bssid } : {}),
      ...(ssid ? { ssid } : {}),
      ...(Number.isInteger(channel) && channel > 0 ? { channel } : {}),
      ...(security ? { security } : {}),
    });
    if (security) handleSecurityChange(security);
    message.info(`Pre-filled a clone of ${ssid || bssid}: pick the interface, review and start`);
    const next = new URLSearchParams(searchParams);
    ['bssid', 'ssid', 'channel', 'security'].forEach((k) => next.delete(k));
    setSearchParams(next, { replace: true });
    // handleSecurityChange only sets state; it needn't be a dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, setSearchParams, selectedDeviceId, rogueApForm]);

  // ====================== Data Loading ======================

  const loadDevices = useCallback(async () => {
    await refetchDevices();
  }, [refetchDevices]);

  // [B3] Show warning instead of silently swallowing errors
  useEffect(() => {
    if (devicesError) message.warning('Failed to load devices');
  }, [devicesError]);

  const refreshDeviceInfo = useCallback(async () => {
    if (!user || selectedDeviceId === undefined) return;
    setDeviceLoading(true);
    try {
      const info = await fetchDeviceInfoById(selectedDeviceId);
      setDeviceInfo(info);
    } catch {
      setDeviceInfo(null);
      message.warning('Failed to load device info');
    } finally {
      setDeviceLoading(false);
    }
  }, [user, selectedDeviceId]);

  // [B3] Polling callbacks run every few seconds; [P4.3] route their failure
  // logging through debugWarn so it is silenced in production builds.
  const loadActiveAttacks = useCallback(async () => {
    if (!user) return;
    try {
      const response = await getActiveAttacks();
      setActiveAttacks(response.attacks || []);
    } catch {
      setActiveAttacks([]);
      debugWarn('[B3] Failed to load active attacks');
    }
  }, [user?.id]);

  const loadManaStatus = useCallback(async () => {
    if (!user || !selectedInterface) return;
    setManaStatusLoading(true);
    try {
      const status = await getManaStatus(selectedInterface, selectedDeviceId);
      setManaStatus(status);
    } catch {
      setManaStatus(null);
      debugWarn('[B3] Failed to load MANA status');
    } finally {
      setManaStatusLoading(false);
    }
  }, [user, selectedInterface, selectedDeviceId]);

  const loadDhcpInterfaceInfo = useCallback(async () => {
    if (!user || !selectedInterface) return;
    try {
      const data: DHCPInterfaceInfo = await getDhcpInterfaceInfo(selectedInterface, selectedDeviceId);
      setDhcpInterfaceInfo(data);
    } catch {
      setDhcpInterfaceInfo(null);
      debugWarn('[B3] Failed to load DHCP info');
    }
  }, [user, selectedInterface, selectedDeviceId]);

  const loadCerts = useCallback(async () => {
    if (!user) return;
    setCertsLoading(true);
    try {
      const data = await listHostapdCerts();
      setCerts(data.certs || []);
    } catch {
      setCerts([]);
      message.warning('Failed to load certificates');
    } finally {
      setCertsLoading(false);
    }
  }, [user]);

  // PING-based alive check
  // [C1] Returns true on success, false on failure so the poll tick can update
  // the offline state machine without double-counting.
  const checkHostapdAlive = useCallback(async (): Promise<boolean> => {
    if (!selectedInterface) { setHostapdAlive(false); return true; }
    try {
      const resp = await pingHostapd(selectedInterface, selectedDeviceId);
      setHostapdAlive(resp.alive);
      return true;
    } catch {
      setHostapdAlive(false);
      return false;
    }
  }, [selectedInterface, selectedDeviceId]);

  // ====================== Effects ======================

  // [B1] Keep refs pointing to latest callback versions
  useEffect(() => { checkHostapdAliveRef.current = checkHostapdAlive; }, [checkHostapdAlive]);
  useEffect(() => { loadActiveAttacksRef.current = loadActiveAttacks; }, [loadActiveAttacks]);
  useEffect(() => { loadManaStatusRef.current = loadManaStatus; }, [loadManaStatus]);
  useEffect(() => { loadDhcpInterfaceInfoRef.current = loadDhcpInterfaceInfo; }, [loadDhcpInterfaceInfo]);

  useEffect(() => {
    loadDevices();
    loadActiveAttacks();
    loadCerts();
  }, [loadDevices, loadActiveAttacks, loadCerts]);

  useEffect(() => {
    if (selectedDeviceId !== undefined) {
      refreshDeviceInfo();
    }
  }, [selectedDeviceId, refreshDeviceInfo]);

  // [C1] Self-scheduling poll with exponential backoff on failure.
  //
  //   success → reset failure counter, schedule next tick at ROGUE_AP_POLL_INTERVAL_MS
  //   failure → increment counter, pick delay from OFFLINE_BACKOFF_STEPS_MS
  //             after OFFLINE_STOP_AFTER_FAILURES consecutive failures, stop polling
  //             entirely and flip pollingPaused so the Refresh button can restart it.
  //
  // Visibility-paused: if document.hidden we just reschedule at the normal
  // interval without making any network calls (saves battery on mobile).
  //
  // `pollGeneration` is bumped by resumePolling() to force the effect to
  // re-subscribe with a fresh cancelled flag, which is how manual resume works.
  const pollTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [pollGeneration, setPollGeneration] = useState(0);
  useEffect(() => {
    consecutiveFailuresRef.current = 0;
    setDeviceOnline(true);
    setPollingPaused(false);

    let cancelled = false;

    const schedule = (ms: number) => {
      if (cancelled) return;
      pollTimeoutRef.current = setTimeout(tick, ms);
    };

    const tick = async () => {
      if (cancelled) return;
      if (document.hidden) { schedule(ROGUE_AP_POLL_INTERVAL_MS); return; }

      const ok = await checkHostapdAliveRef.current();
      loadActiveAttacksRef.current();
      if (selectedInterface) {
        loadManaStatusRef.current();
        loadDhcpInterfaceInfoRef.current();
      }

      if (ok) {
        consecutiveFailuresRef.current = 0;
        setDeviceOnline(true);
        schedule(ROGUE_AP_POLL_INTERVAL_MS);
        return;
      }

      consecutiveFailuresRef.current += 1;
      setDeviceOnline(false);
      if (consecutiveFailuresRef.current >= OFFLINE_STOP_AFTER_FAILURES) {
        setPollingPaused(true);
        return;
      }
      const idx = Math.min(consecutiveFailuresRef.current - 1, OFFLINE_BACKOFF_STEPS_MS.length - 1);
      schedule(OFFLINE_BACKOFF_STEPS_MS[idx]);
    };

    tick();
    return () => {
      cancelled = true;
      if (pollTimeoutRef.current) clearTimeout(pollTimeoutRef.current);
    };
  }, [selectedInterface, selectedDeviceId, pollGeneration]);

  // [C1] Manual resume after N-failure stop. Re-runs the polling effect by
  // bumping its generation counter.
  const resumePolling = useCallback(() => {
    setPollGeneration(g => g + 1);
  }, []);

  // [B1] A client joined a rogue AP: refresh hostapd / DHCP status — only for
  // the device this page controls ([F5] events come from every device).
  useWsEvent('rogue_ap_client_connected', (_notif, deviceId) => {
    if (!selectedInterface) return;
    if (selectedDeviceId !== undefined && deviceId !== selectedDeviceId) return;
    loadManaStatusRef.current();
    loadDhcpInterfaceInfoRef.current();
  });

  // ====================== Helpers ======================

  // [D6] Carry supports_monitor so ConfigTab can hint at interface suitability.
  const getAllInterfaces = () =>
    deviceInfo?.interfaces?.map(i => ({ name: i.name, mode: i.mode, supports_monitor: i.supports_monitor })) ?? [];

  const isDhcpRunning = () =>
    activeAttacks.some(a => a.attack_type === 'dhcp_server' &&
      (selectedDeviceId === undefined || a._device_id === selectedDeviceId));

  const getDhcpAttack = () => activeAttacks.find(a => a.attack_type === 'dhcp_server' &&
    (selectedDeviceId === undefined || a._device_id === selectedDeviceId));

  const needsPassword = securityType !== 'open' && securityType !== 'wpa-enterprise';

  // ====================== Action Handlers ======================

  // [C6] Wrap the raw start flow in a confirmation modal so users don't fire
  // a rogue AP by accident. Validation still runs first so the modal only
  // pops when the form is valid.
  const handleStartRogueAP = async () => {
    if (!user) return;
    try {
      await rogueApForm.validateFields();
    } catch {
      message.error('Please fill in all required fields');
      return;
    }
    const values = rogueApForm.getFieldsValue();
    Modal.confirm({
      title: 'Start Rogue Access Point?',
      content: (
        <div>
          <p>This will broadcast a rogue AP on <b>{values.interface}</b> with SSID <b>{values.ssid}</b>.</p>
          <p style={{ marginBottom: 0 }}>Only run this on networks you are authorized to test.</p>
        </div>
      ),
      okText: 'Start Rogue AP',
      okButtonProps: { danger: true },
      onOk: () => doStartRogueAP(),
    });
  };

  const doStartRogueAP = async () => {
    if (!user) return;
    setActionLoading('rogue-ap');
    try {
      const values = rogueApForm.getFieldsValue();
      setSelectedInterface(values.interface);

      // [B5] Typed form payload — uses existing ManaAttackParams
      const params: ManaAttackParams & { device_id?: number } = {
        interface: values.interface,
        channel: values.channel,
        ssid: values.ssid,
        loud_mode: values.loud_mode || false,
        capture_credentials: values.capture_credentials !== false,
        bssid: values.bssid,
        security: eapEnabled ? 'wpa-enterprise' : values.security,
        password: values.password,
        karma_enabled: values.karma_enabled || false,
        device_id: selectedDeviceId,
      };
      if (values.karma_loud_interval) params.karma_loud_interval = values.karma_loud_interval;
      if (values.karma_ssid_list) {
        const ssids = values.karma_ssid_list.split('\n').map((s: string) => s.trim()).filter((s: string) => s.length > 0);
        if (ssids.length > 0) params.karma_ssid_list = ssids;
      }
      if (eapEnabled) {
        params.eap_enabled = true;
        params.cert_name = values.cert_name;
        if (values.eap_methods?.length) params.eap_methods = values.eap_methods;
        if (values.inner_auth_methods?.length) params.inner_auth_methods = values.inner_auth_methods;
        const validUsers = eapUsers.filter(u => u.identity.trim() && u.password.trim());
        if (validUsers.length > 0) params.eap_users = validUsers;
      }

      const response = await startManaAttack(params);
      // [B12] Unified error-shape detection
      if (isErrorResponse(response)) {
        message.error(getErrorMessage(response, 'Failed to start Rogue AP'));
      } else {
        message.success('Rogue AP started successfully');
        // Immediately start checking alive status
        setTimeout(() => checkHostapdAlive(), 1500);
        loadActiveAttacks();
        // [C14] Nudge the user toward DHCP setup — clients that associate
        // without an address will silently drop off, which is a common
        // first-time-setup footgun. Clicking "Configure DHCP" jumps to the tab.
        notification.info({
          message: 'Rogue AP is running',
          description: 'Clients need a DHCP server to get IP addresses. Configure one now?',
          btn: (
            <Button type="primary" size="small" onClick={() => {
              setActiveTab('config');
              notification.destroy();
            }}>Configure DHCP →</Button>
          ),
          duration: 10,
          key: 'rogue-ap-dhcp-hint',
        });
      }
    } catch (error: unknown) {
      message.error(`Failed to start Rogue AP: ${getErrorMessage(error)}`);
    } finally {
      setActionLoading(null);
    }
  };

  const handleStopRogueAP = async () => {
    if (!user) return;
    setActionLoading('rogue-ap-stop');
    try {
      const response = await stopManaAttack(selectedInterface || undefined, selectedDeviceId);
      // [B12]
      if (isErrorResponse(response)) {
        message.error(getErrorMessage(response, 'Failed to stop Rogue AP'));
      } else {
        message.success('Rogue AP stopped');
        setHostapdAlive(false);
        loadActiveAttacks();
        if (selectedInterface) loadManaStatus();
      }
    } catch (error: unknown) {
      message.error(`Failed to stop Rogue AP: ${getErrorMessage(error)}`);
    } finally {
      setActionLoading(null);
    }
  };

  const handleStartDhcp = async () => {
    if (!user) return;
    setActionLoading('dhcp-start');
    try {
      await dhcpForm.validateFields();
      const values = dhcpForm.getFieldsValue();
      const data = await startDhcpServer(values, selectedDeviceId);
      // [B12]
      if (isErrorResponse(data)) message.error(getErrorMessage(data, 'Failed to start DHCP server'));
      else { message.success('DHCP server started'); loadActiveAttacks(); loadDhcpInterfaceInfo(); }
    } catch (error: unknown) {
      if (isFormValidationError(error)) message.error('Please fill in all required fields');
      else message.error(`Failed to start DHCP: ${getErrorMessage(error)}`);
    } finally { setActionLoading(null); }
  };

  const handleStopDhcp = async () => {
    if (!user) return;
    const dhcpAttack = getDhcpAttack();
    if (!dhcpAttack) { message.error('No DHCP server running'); return; }
    setActionLoading('dhcp-stop');
    try {
      const response = await stopAttackById(dhcpAttack.id, dhcpAttack._device_id);
      // [B12]
      if (isErrorResponse(response)) message.error(getErrorMessage(response, 'Failed to stop DHCP'));
      else { message.success('DHCP server stopped'); loadActiveAttacks(); loadDhcpInterfaceInfo(); }
    } catch (error: unknown) {
      message.error(`Failed to stop DHCP: ${getErrorMessage(error)}`);
    } finally { setActionLoading(null); }
  };

  const handleDeauthClient = async (mac: string) => {
    if (!selectedInterface) return;
    try {
      await deauthManaClient(selectedInterface, mac, selectedDeviceId);
      message.success(`Deauthenticated ${mac}`);
      loadManaStatus();
    } catch (error: unknown) { message.error(`Deauth failed: ${getErrorMessage(error)}`); }
  };

  const handleDisassociateClient = async (mac: string) => {
    if (!selectedInterface) return;
    try {
      await disassociateManaClient(selectedInterface, mac, selectedDeviceId);
      message.success(`Disassociated ${mac}`);
      loadManaStatus();
    } catch (error: unknown) { message.error(`Disassociate failed: ${getErrorMessage(error)}`); }
  };

  const handlePollClient = async (mac: string) => {
    if (!selectedInterface) return;
    try {
      const r = await pollManaClient(selectedInterface, mac, selectedDeviceId);
      if (r?.success) message.success(`${mac} is responsive`);
      else message.warning(`${mac} did not respond`);
      loadManaStatus();
    } catch (error: unknown) { message.error(`Poll failed: ${getErrorMessage(error)}`); }
  };

  const handleEnableAp = async () => {
    if (!selectedInterface) return;
    try { await enableManaAp(selectedInterface, selectedDeviceId); message.success('AP enabled'); loadManaStatus(); }
    catch (error: unknown) { message.error(`Enable failed: ${getErrorMessage(error)}`); }
  };

  const handleDisableAp = async () => {
    if (!selectedInterface) return;
    try { await disableManaAp(selectedInterface, selectedDeviceId); message.success('AP disabled'); loadManaStatus(); }
    catch (error: unknown) { message.error(`Disable failed: ${getErrorMessage(error)}`); }
  };

  const handleStopAp = async () => {
    if (!selectedInterface) return;
    try { await stopManaAp(selectedInterface, selectedDeviceId); message.success('AP stopped'); loadManaStatus(); }
    catch (error: unknown) { message.error(`Stop AP failed: ${getErrorMessage(error)}`); }
  };

  const handleGenerateCerts = async () => {
    setActionLoading('gen-certs');
    try {
      const values = certForm.getFieldsValue();
      const response = await generateHostapdCerts({
        name: values.cert_name || 'default', cn: values.cn, country: values.country,
        org: values.org, key_size: values.key_size, days: values.days,
      });
      // [B12]
      if (isErrorResponse(response)) message.error(getErrorMessage(response, 'Failed to generate certificates'));
      else { message.success(response.message || 'Certificates generated'); loadCerts(); }
    } catch (error: unknown) { message.error(`Failed to generate certs: ${getErrorMessage(error)}`); }
    finally { setActionLoading(null); }
  };

  const handleDeleteCerts = async (name: string) => {
    try { await deleteHostapdCerts(name); message.success(`Certificate set '${name}' deleted`); loadCerts(); }
    catch (error: unknown) { message.error(`Failed to delete certs: ${getErrorMessage(error)}`); }
  };

  const handleUploadCerts = async () => {
    setActionLoading('upload-certs');
    try {
      const values = certForm.getFieldsValue();
      const certName = values.cert_name || 'default';
      if (!/^[a-zA-Z0-9_-]+$/.test(certName)) {
        message.error('Invalid certificate name (alphanumeric, hyphens, underscores only)');
        return;
      }

      const input = document.createElement('input');
      input.type = 'file';
      input.multiple = true;
      input.accept = '.pem,.key,.crt,.cert';
      input.onchange = async () => {
        if (!input.files?.length) { setActionLoading(null); return; }
        const formData = new FormData();
        formData.append('name', certName);

        const fieldMapping: Record<string, string> = {
          'ca.pem': 'ca_pem', 'ca.crt': 'ca_pem', 'ca.cert': 'ca_pem',
          'server.pem': 'server_pem', 'server.crt': 'server_pem', 'server.cert': 'server_pem',
          'server.key': 'server_key',
          'dh_param.pem': 'dh_param', 'dh.pem': 'dh_param', 'dhparam.pem': 'dh_param',
        };

        let hasServer = false;
        let hasKey = false;
        for (const file of Array.from(input.files)) {
          const field = fieldMapping[file.name.toLowerCase()];
          if (field) {
            formData.append(field, file);
            if (field === 'server_pem') hasServer = true;
            if (field === 'server_key') hasKey = true;
          } else {
            // Try to guess by extension
            if (file.name.endsWith('.key')) { formData.append('server_key', file); hasKey = true; }
            else if (file.name.toLowerCase().includes('ca')) { formData.append('ca_pem', file); }
            else if (file.name.toLowerCase().includes('dh')) { formData.append('dh_param', file); }
            else { formData.append('server_pem', file); hasServer = true; }
          }
        }

        if (!hasServer || !hasKey) {
          message.error('Please select at least a server certificate (.pem/.crt) and a private key (.key)');
          setActionLoading(null);
          return;
        }

        try {
          const response = await uploadHostapdCerts(formData);
          // [B12]
          if (isErrorResponse(response)) message.error(getErrorMessage(response, 'Upload failed'));
          else { message.success(response.message || 'Certificates uploaded'); loadCerts(); }
        } catch (error: unknown) { message.error(`Upload failed: ${getErrorMessage(error)}`); }
        finally { setActionLoading(null); input.remove(); /* [B6] */ }
      };
      input.oncancel = () => { setActionLoading(null); input.remove(); /* [B6] */ };
      input.click();
    } catch {
      setActionLoading(null);
    }
  };

  // ====================== Table Columns ======================

  const clientColumns = [
    {
      title: 'Status',
      dataIndex: 'is_connected',
      key: 'is_connected',
      width: 90,
      render: (isConnected: boolean) => (
        <Badge status={isConnected ? 'success' : 'default'} text={isConnected ? 'Active' : 'Offline'} />
      ),
    },
    {
      title: 'MAC Address',
      dataIndex: 'mac_address',
      key: 'mac_address',
      render: (mac: string) => <Text code>{mac}</Text>,
    },
    {
      title: 'IP Address',
      dataIndex: 'ip_address',
      key: 'ip_address',
      render: (ip?: string) => ip ? <Text code>{ip}</Text> : <Text type="secondary">-</Text>,
    },
    {
      title: 'Vendor',
      dataIndex: 'vendor',
      key: 'vendor',
      ellipsis: true,
      render: (vendor?: string) => vendor || <Text type="secondary">Unknown</Text>,
    },
    {
      // [D30] SSID the client put in its Association Request IE. Under Karma
      // a single BSSID serves many SSIDs, so this tells you which network
      // each client *thought* they were joining.
      title: 'Associated SSID',
      dataIndex: 'attempted_ssid',
      key: 'attempted_ssid',
      ellipsis: true,
      render: (ssid?: string | null) => ssid
        ? <Tag color="geekblue">{ssid}</Tag>
        : <Text type="secondary">-</Text>,
    },
    {
      title: 'Signal',
      dataIndex: 'signal_strength',
      key: 'signal_strength',
      width: 80,
      render: (signal: number) => {
        // [B9] Named thresholds instead of magic -50 / -70 values
        const color = signal > SIGNAL_STRONG_DBM ? 'green' : signal > SIGNAL_WEAK_DBM ? 'orange' : 'red';
        return <Tag color={color}>{signal} dBm</Tag>;
      },
    },
    {
      title: 'Traffic',
      key: 'traffic',
      width: 120,
      render: (_: any, record: any) =>
        `${((record.rx_bytes || 0) / 1024).toFixed(1)} / ${((record.tx_bytes || 0) / 1024).toFixed(1)} KB`,
    },
    {
      title: 'Actions',
      key: 'actions',
      width: 140,
      render: (_: any, record: any) => record.is_connected ? (
        <Space size="small">
          <Tooltip title="Poll (check if still responsive)">
            <Button size="small" icon={<ReloadOutlined />} aria-label={`Poll client ${record.mac_address}`}
              onClick={() => handlePollClient(record.mac_address)} />
          </Tooltip>
          <Tooltip title="Deauthenticate">
            <Button size="small" danger icon={<DisconnectOutlined />} aria-label={`Deauthenticate client ${record.mac_address}`}
              onClick={() => handleDeauthClient(record.mac_address)} />
          </Tooltip>
          <Tooltip title="Disassociate">
            <Button size="small" icon={<StopOutlined />} aria-label={`Disassociate client ${record.mac_address}`}
              onClick={() => handleDisassociateClient(record.mac_address)} />
          </Tooltip>
        </Space>
      ) : null,
    },
  ];

  // [B2] Memoize derived arrays so downstream components/tables don't re-render needlessly
  const allClients = useMemo(() => manaStatus ? [
    ...manaStatus.connected_clients,
    ...(manaStatus.historical_clients || []),
  ].map(client => {
    const dhcpLease = dhcpInterfaceInfo?.active_leases?.find(
      lease => lease.mac_address.toLowerCase() === client.mac_address.toLowerCase()
    );
    return { ...client, ip_address: dhcpLease?.ip_address, hostname: dhcpLease?.hostname };
  }) : [], [manaStatus, dhcpInterfaceInfo]);

  const eapCredentials: EapCredential[] = useMemo(() =>
    manaStatus?.eap_credentials || manaStatus?.captured_data?.eap_credentials || [],
    [manaStatus]);

  const eventLog: EventLogEntry[] = useMemo(() =>
    manaStatus?.event_log || [], [manaStatus]);

  const eventTypeColor: Record<string, string> = {
    sta_connected: 'green',
    sta_disconnected: 'red',
    eap_credential: 'purple',
    eap_identity: 'blue',
    karma_probe_resp: 'cyan',
    karma_auth: 'orange',
    karma_assoc: 'gold',
    unknown: 'default',
  };

  // [B4] Tab content rendered via extracted components — see ./components/

  // [C5] Shared callback for empty-state "jump to Configuration" links
  const onNavigateToConfig = useCallback(() => setActiveTab('config'), []);

  // [C9] Watch the cert_name field so SetupTab can show an "Active" tag on
  // whichever cert set is currently wired into the Config tab form.
  const activeCertName = Form.useWatch('cert_name', rogueApForm) as string | undefined;
  const onSelectCert = useCallback((name: string) => {
    rogueApForm.setFieldsValue({ cert_name: name });
    setActiveTab('config');
    message.success(`Using certificate set '${name}'`);
  }, [rogueApForm]);

  // [C13] Dynamic subtitle reflecting current AP configuration/state.
  // Uses the live form values for pre-run context and manaStatus once running.
  const watchedSsid = Form.useWatch('ssid', rogueApForm) as string | undefined;
  const watchedSecurity = Form.useWatch('security', rogueApForm) as string | undefined;
  const watchedKarma = Form.useWatch('karma_enabled', rogueApForm) as boolean | undefined;
  const pageSubtitle = useMemo(() => {
    if (hostapdAlive && manaStatus) {
      const parts: string[] = [];
      parts.push(`Running "${manaStatus.ssid || watchedSsid || '?'}"`);
      if (manaStatus.security) parts.push(manaStatus.security.toUpperCase());
      if (manaStatus.karma_enabled) parts.push('Karma');
      if (manaStatus.eap_enabled) parts.push('EAP');
      return parts.join(' · ');
    }
    const parts: string[] = ['Karma AP with credential capture'];
    if (watchedSsid) parts[0] = `"${watchedSsid}"`;
    if (eapEnabled) parts.push('EAP');
    else if (watchedSecurity && watchedSecurity !== 'open') parts.push(watchedSecurity.toUpperCase());
    if (watchedKarma) parts.push('Karma');
    return parts.join(' · ');
  }, [hostapdAlive, manaStatus, watchedSsid, watchedSecurity, watchedKarma, eapEnabled]);

  // ============================== RENDER ==============================

  // [B14] Entire page wrapped in ErrorBoundary so a render-time exception
  // (e.g. malformed status JSON, null pointer in table render) falls back
  // to a recovery UI instead of a white screen.
  if (selectedDeviceId === undefined) {
    return (
      <PageContainer>
        <PageHeader
          icon={<WifiOutlined style={{ color: sc.accent("volcano") }} />}
          title="Rogue Access Point"
        />
        <ChooseDevice what="The rogue access point" />
      </PageContainer>
    );
  }

  return (
    <ErrorBoundary title="Rogue AP page crashed">
    <PageContainer>
      <PageHeader
        icon={<WifiOutlined style={{ color: sc.accent("volcano") }} />}
        title="Rogue Access Point"
        subtitle={
            <Space wrap size={[8, 4]}>
              {/* [C13] Dynamic subtitle reflects live AP state or in-progress config */}
              <Text type="secondary">{pageSubtitle}</Text>
              {hostapdAlive && <Badge status="success" text="hostapd alive" />}
              {/* [C1] Offline pill + stopped-polling indicator */}
              {!deviceOnline && !pollingPaused && <Badge status="warning" text="device offline" />}
              {pollingPaused && <Badge status="error" text="polling stopped — click Refresh" />}
            </Space>
        }
        extra={<>
            {selectedDevice && <Tag icon={<ClusterOutlined />}>{selectedDevice.name}</Tag>}
            {/* [C1] Refresh also resumes polling if the state machine stopped after repeated failures */}
            <Button icon={<ReloadOutlined />} aria-label="Refresh rogue AP state" onClick={() => {
              loadDevices(); refreshDeviceInfo(); loadActiveAttacks(); loadCerts();
              if (selectedInterface) { loadManaStatus(); loadDhcpInterfaceInfo(); }
              resumePolling();
            }} loading={deviceLoading || manaStatusLoading}>Refresh</Button>
        </>}
      >

        {/* [C2] Tab labels collapse to icon-only on mobile to keep the tab bar on one row.
            [C5/C14] Tabs are now controlled so empty-state links / start notifications can switch tabs. */}
        <Tabs activeKey={activeTab} onChange={setActiveTab} type="card" items={[
          { key: "config", label: <span><WifiOutlined />{isMobile ? '' : ' Configuration'}</span>, children: (
            <ConfigTab rogueApForm={rogueApForm} getAllInterfaces={getAllInterfaces}
              accessPoints={accessPoints}
              handleSecurityChange={handleSecurityChange} needsPassword={needsPassword}
              securityType={securityType} karmaEnabled={karmaEnabled}
              handleKarmaChange={handleKarmaChange} handleLoudModeChange={handleLoudModeChange}
              eapEnabled={eapEnabled} certs={certs} eapUsers={eapUsers} setEapUsers={setEapUsers}
              actionLoading={actionLoading} handleStartRogueAP={handleStartRogueAP}
              handleStopRogueAP={handleStopRogueAP} hostapdAlive={hostapdAlive}
              setSelectedInterface={setSelectedInterface}
              deviceOnline={deviceOnline}
              dhcpForm={dhcpForm} dhcpInterfaceInfo={dhcpInterfaceInfo}
              handleStartDhcp={handleStartDhcp} handleStopDhcp={handleStopDhcp}
              isDhcpRunning={isDhcpRunning}
              selectedInterface={selectedInterface} selectedDeviceId={selectedDeviceId} />
          )},
          { key: "status", label: <span><InfoCircleOutlined />{isMobile ? '' : ' Status'}{hostapdAlive ? <Badge dot offset={[4, -2]} /> : null}</span>, children: (
            <>
              {/* [D3/D26] Active rogue-detection alerts on the controlled device,
                  visible whether or not an AP is currently running. */}
              <RogueApAlerts deviceId={selectedDeviceId} />
              <StatusTab selectedInterface={selectedInterface} selectedDeviceId={selectedDeviceId}
                manaStatusLoading={manaStatusLoading} manaStatus={manaStatus}
                eventLog={eventLog} eventTypeColor={eventTypeColor}
                handleEnableAp={handleEnableAp} handleDisableAp={handleDisableAp}
                handleStopAp={handleStopAp}
                onNavigateToConfig={onNavigateToConfig} />
            </>
          )},
          { key: "captured", label: <span><UserOutlined />{isMobile ? '' : ' Captured Data'}{(manaStatus?.client_count ?? 0) > 0 ? <Badge count={manaStatus?.client_count} size="small" offset={[6, -2]} /> : null}</span>, children: (
            <ClientsTab manaStatus={manaStatus} allClients={allClients}
              eapCredentials={eapCredentials} hostapdAlive={hostapdAlive}
              clientColumns={clientColumns} selectedInterface={selectedInterface}
              selectedDeviceId={selectedDeviceId}
              onNavigateToConfig={onNavigateToConfig} />
          )},
          { key: "setup", label: <span><SettingOutlined />{isMobile ? '' : ' Setup'}</span>, children: (
            <SetupTab certForm={certForm} actionLoading={actionLoading}
              handleGenerateCerts={handleGenerateCerts} handleUploadCerts={handleUploadCerts}
              certsLoading={certsLoading} certs={certs} handleDeleteCerts={handleDeleteCerts}
              activeCertName={activeCertName} onSelectCert={onSelectCert} />
          )},
        ]} />
      </PageHeader>
    </PageContainer>
    </ErrorBoundary>
  );
};
