// [B4] Extracted from rogue-ap/index.tsx
import React from "react";
import {
  Card, Typography, Form, Input, InputNumber, Select, Switch, Row, Col,
  Divider, Space, Tooltip, Button, Badge, AutoComplete, Alert, Table,
} from "antd";
import type { Rule, RuleRender } from "antd/es/form";
import {
  PlayCircleOutlined, StopOutlined, UserOutlined, InfoCircleOutlined, DeleteOutlined,
} from "@ant-design/icons";
import type { ConfigTabProps } from "./types";
import { NatCaptureSection } from "./NatCaptureSection";
import {
  MAX_SSID_LENGTH, DEFAULT_KARMA_LOUD_INTERVAL_MS,
  TOOLTIP_KARMA, TOOLTIP_LOUD_MODE, TOOLTIP_LOUD_INTERVAL, TOOLTIP_WPA_SYCOPHANT,
  OFFLINE_TOOLTIP,
  DEFAULT_DHCP_RANGE_START, DEFAULT_DHCP_RANGE_END, DEFAULT_DHCP_GATEWAY,
  DEFAULT_DHCP_NETMASK, DEFAULT_DHCP_DNS, DEFAULT_DHCP_LEASE_SECONDS,
} from "../constants";

const { Title, Text, Paragraph } = Typography;
const { Option } = Select;

// [B11] SSID validation — IEEE 802.11 limits SSID to 32 bytes.
const ssidByteLength = (s: string): number => new TextEncoder().encode(s).length;

// Map agent-side security strings ("WPA2", "WPA3-SAE", "Open", "WPA/WPA2", …)
// to the form's security select values. Unknown → undefined.
const mapApSecurityToFormValue = (raw: string | undefined): string | undefined => {
  if (!raw) return undefined;
  const s = raw.toLowerCase();
  if (s.includes('eap') || s.includes('enterprise') || s.includes('802.1x')) return 'wpa-enterprise';
  if (s.includes('wpa3') || s.includes('sae')) return 'wpa3';
  if (s.includes('wpa2')) return 'wpa2';
  if (s.includes('wpa')) return 'wpa';
  if (s.includes('wep')) return 'wep';
  if (s.includes('open') || s === 'none' || s === '') return 'open';
  return undefined;
};

const ssidRule: Rule = {
  validator: (_, value) => {
    if (!value) return Promise.resolve();
    return ssidByteLength(value) <= MAX_SSID_LENGTH
      ? Promise.resolve()
      : Promise.reject(new Error(`SSID must be at most ${MAX_SSID_LENGTH} bytes`));
  },
};

const karmaSsidListRule: Rule = {
  validator: (_, value: string | undefined) => {
    if (!value) return Promise.resolve();
    const bad: string[] = [];
    for (const line of value.split('\n')) {
      const trimmed = line.trim();
      if (trimmed && ssidByteLength(trimmed) > MAX_SSID_LENGTH) bad.push(trimmed);
    }
    if (bad.length === 0) return Promise.resolve();
    const sample = bad.slice(0, 3).join(', ') + (bad.length > 3 ? '…' : '');
    return Promise.reject(new Error(`${bad.length} SSID(s) exceed ${MAX_SSID_LENGTH} bytes: ${sample}`));
  },
};

// Mirrors the offensive-tools Target BSSID AutoComplete filter.
const filterApOption = (input: string, option?: { label: string; value: string }) => {
  if (!option) return false;
  const q = input.toLowerCase();
  return option.label.toLowerCase().includes(q) || option.value.toLowerCase().includes(q);
};

// [B10] DHCP IP validators — copied from DhcpTab so the DHCP section keeps
// its format/range checks after being folded into Configuration.
const IPV4_REGEX = /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;
const ipv4Rule: Rule = {
  validator: (_, value) => {
    if (!value) return Promise.resolve();
    return IPV4_REGEX.test(value)
      ? Promise.resolve()
      : Promise.reject(new Error('Must be a valid IPv4 address (e.g. 192.168.1.1)'));
  },
};
const ipToInt = (ip: string): number =>
  ip.split('.').reduce((acc, oct) => (acc << 8) + parseInt(oct, 10), 0) >>> 0;
const rangeEndRule: RuleRender = ({ getFieldValue }) => ({
  validator: (_, value) => {
    if (!value) return Promise.resolve();
    const start = getFieldValue('range_start');
    if (!start || !IPV4_REGEX.test(start) || !IPV4_REGEX.test(value)) return Promise.resolve();
    return ipToInt(value) > ipToInt(start)
      ? Promise.resolve()
      : Promise.reject(new Error('Range end must be greater than range start'));
  },
});
const netmaskRule: Rule = {
  validator: (_, value) => {
    if (!value) return Promise.resolve();
    if (!IPV4_REGEX.test(value)) return Promise.reject(new Error('Invalid netmask format'));
    const n = ipToInt(value);
    const inv = (~n >>> 0) + 1;
    const contiguous = n === 0xFFFFFFFF || (inv & (inv - 1)) === 0;
    return contiguous ? Promise.resolve() : Promise.reject(new Error('Netmask bits must be contiguous'));
  },
};

export const ConfigTab: React.FC<ConfigTabProps> = ({
  rogueApForm, getAllInterfaces, accessPoints,
  handleSecurityChange, needsPassword, securityType, karmaEnabled,
  handleKarmaChange, handleLoudModeChange, eapEnabled, certs, eapUsers,
  setEapUsers, actionLoading, handleStartRogueAP, handleStopRogueAP,
  hostapdAlive, setSelectedInterface, deviceOnline,
  dhcpForm, dhcpInterfaceInfo, handleStartDhcp, handleStopDhcp, isDhcpRunning,
  selectedInterface, selectedDeviceId,
}) => {
  // AutoComplete options for the BSSID picker — same shape as offensive-tools
  // so the two pages offer a consistent target-picker experience.
  const apOptions = React.useMemo(
    () =>
      accessPoints.map(ap => ({
        value: ap.bssid,
        label: `${ap.ssid || '<hidden>'} · ${ap.bssid} · ch${ap.channel} · ${ap.security || 'Open'}`,
      })),
    [accessPoints]
  );

  // When the user picks (or finishes typing) a BSSID that matches a scanned AP,
  // pull in SSID / channel / security so "clone this AP" is one click.
  const onBssidSelect = (value: string) => {
    const ap = accessPoints.find(a => a.bssid.toLowerCase() === value.toLowerCase());
    if (!ap) return;
    const updates: Record<string, unknown> = { bssid: ap.bssid };
    if (ap.ssid) updates.ssid = ap.ssid;
    if (ap.channel && ap.channel > 0) updates.channel = ap.channel;
    const mapped = mapApSecurityToFormValue(ap.security);
    if (mapped) {
      updates.security = mapped;
      handleSecurityChange(mapped);
    }
    rogueApForm.setFieldsValue(updates);
  };

  const dhcpRunning = isDhcpRunning();

  return (
  <Card title="Rogue AP Configuration">
    <Paragraph type="secondary">
      Create a rogue access point with Karma support. Enable Karma to respond to probe requests
      and impersonate networks clients have previously connected to. Type or paste a BSSID to
      target a scanned AP — SSID, channel and security will be auto-filled.
    </Paragraph>
    <Form form={rogueApForm} layout="vertical"
      initialValues={{ channel: 6, ssid: 'Free WiFi', security: 'open', karma_enabled: false,
        loud_mode: false, capture_credentials: true, wpa_sycophant: false,
        karma_loud_interval: DEFAULT_KARMA_LOUD_INTERVAL_MS }}>

      <Row gutter={16}>
        <Col xs={24} md={8}>
          <Form.Item name="interface" label="Interface" rules={[{ required: true, message: 'Select an interface' }]}>
            <Select placeholder="Select interface" aria-label="Rogue AP interface"
              onChange={(v) => setSelectedInterface(v)}>
              {getAllInterfaces().map(iface => (
                <Option key={iface.name} value={iface.name}>{iface.name} ({iface.mode})</Option>
              ))}
            </Select>
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          {/* BSSID picker — free-text AutoComplete over scanned APs (matches
              offensive-tools Target BSSID). Selecting auto-fills SSID / channel / security. */}
          <Form.Item name="bssid" label="Target BSSID (optional — clone from scan)"
            extra={accessPoints.length === 0
              ? "No APs scanned yet — type a BSSID manually to clone"
              : `${accessPoints.length} scanned APs available`}>
            <AutoComplete
              options={apOptions}
              filterOption={filterApOption}
              onSelect={onBssidSelect}
              placeholder="Search SSID / BSSID or type AA:BB:CC:DD:EE:FF"
              allowClear
              aria-label="Target BSSID (optional, clone from scanned APs)"
            />
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          {/* [B11] Enforce IEEE 802.11 32-byte SSID limit. Always a free-text field now —
              the BSSID picker populates this on clone-from-scan. */}
          <Form.Item name="ssid" label="SSID"
            rules={[{ required: true, message: 'Provide an SSID' }, ssidRule]}>
            <Input placeholder="Enter SSID" aria-label="SSID" maxLength={MAX_SSID_LENGTH} />
          </Form.Item>
        </Col>
      </Row>

      <Row gutter={16}>
        <Col xs={24} md={8}>
          <Form.Item name="channel" label="Channel" rules={[{ required: true }]}>
            <InputNumber min={1} max={165} style={{ width: '100%' }} aria-label="WiFi channel" />
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          <Form.Item name="security" label="Security">
            <Select onChange={handleSecurityChange} aria-label="Security type">
              <Option value="open">Open</Option>
              <Option value="wep">WEP</Option>
              <Option value="wpa">WPA-PSK</Option>
              <Option value="wpa2">WPA2-PSK</Option>
              <Option value="wpa3">WPA3-SAE</Option>
              <Option value="wpa-enterprise">WPA-Enterprise (EAP)</Option>
            </Select>
          </Form.Item>
        </Col>
        {needsPassword && (
          <Col xs={24} md={8}>
            <Form.Item name="password"
              label={securityType === 'wep' ? 'WEP Key' : 'Password'}
              rules={[{ required: true, message: securityType === 'wep' ? 'WEP key required' : 'Password required' }]}
              extra={securityType === 'wep' ? '5 or 13 ASCII chars, or 10/26 hex digits' : undefined}>
              <Input.Password placeholder={securityType === 'wep' ? 'WEP key' : 'Network password'}
                aria-label={securityType === 'wep' ? 'WEP key' : 'Network password'} />
            </Form.Item>
          </Col>
        )}
      </Row>

      <Divider plain>Karma</Divider>
      <Row gutter={[16, 8]}>
        <Col xs={12} md={6}>
          <Form.Item name="karma_enabled" valuePropName="checked" style={{ marginBottom: 8 }}>
            <Space>
              <Switch onChange={handleKarmaChange} aria-label="Enable Karma mode" />
              <Text strong>Karma</Text>
              <Tooltip title={TOOLTIP_KARMA}>
                <InfoCircleOutlined style={{ color: '#999' }} />
              </Tooltip>
            </Space>
          </Form.Item>
        </Col>
        <Col xs={12} md={6}>
          <Form.Item name="loud_mode" valuePropName="checked" style={{ marginBottom: 8 }}>
            <Space>
              <Switch onChange={handleLoudModeChange} disabled={!karmaEnabled} aria-label="Enable loud mode" />
              <Text>Loud Mode</Text>
              <Tooltip title={TOOLTIP_LOUD_MODE}>
                <InfoCircleOutlined style={{ color: '#999' }} />
              </Tooltip>
            </Space>
          </Form.Item>
        </Col>
        <Col xs={12} md={6}>
          <Form.Item name="karma_loud_interval" label={
            <Space size={4}>
              <span>Loud Interval (ms)</span>
              <Tooltip title={TOOLTIP_LOUD_INTERVAL}>
                <InfoCircleOutlined style={{ color: '#999' }} />
              </Tooltip>
            </Space>
          } style={{ marginBottom: 8 }}>
            <InputNumber min={100} max={10000} style={{ width: '100%' }} disabled={!karmaEnabled}
              aria-label="Loud mode broadcast interval in milliseconds" />
          </Form.Item>
        </Col>
        <Col xs={12} md={6}>
          <Form.Item name="wpa_sycophant" valuePropName="checked" style={{ marginBottom: 8 }}>
            <Space>
              <Switch aria-label="Enable WPA Sycophant" />
              <Text>WPA Sycophant</Text>
              <Tooltip title={TOOLTIP_WPA_SYCOPHANT}>
                <InfoCircleOutlined style={{ color: '#999' }} />
              </Tooltip>
            </Space>
          </Form.Item>
        </Col>
      </Row>

      {karmaEnabled && (
        <Row gutter={16}>
          <Col xs={24} md={12}>
            <Form.Item name="karma_ssid_list" label="SSID List (one per line)"
              rules={[karmaSsidListRule]}
              tooltip="SSIDs to broadcast in Loud Mode. Leave empty to use probed SSIDs.">
              <Input.TextArea rows={3} placeholder={"Starbucks WiFi\nairport_free\nhotel_guest"}
                aria-label="Karma SSID list (one SSID per line)" />
            </Form.Item>
          </Col>
        </Row>
      )}

      {eapEnabled && (<>
      <Divider plain>EAP / Enterprise</Divider>
      <Row gutter={[16, 8]}>
        <Col xs={24} md={8}>
          <Form.Item name="cert_name" label="Certificate Set"
            rules={[{ required: true, message: 'Select a certificate' }]}>
            <Select placeholder="Select certificate" aria-label="EAP certificate set">
              {certs.map(c => <Option key={c.name} value={c.name}>{c.name}</Option>)}
            </Select>
          </Form.Item>
        </Col>
        <Col xs={24} md={6}>
          <Form.Item name="capture_credentials" valuePropName="checked" style={{ marginBottom: 8 }}>
            <Space><Switch defaultChecked aria-label="Capture EAP credentials" /><Text>Capture Credentials</Text></Space>
          </Form.Item>
        </Col>
      </Row>
        <Row gutter={[16, 8]}>
          <Col xs={24} md={12}>
            <Form.Item name="eap_methods" label={
              <Tooltip title="EAP methods offered to clients (outer authentication layer)">
                <span>EAP Methods</span>
              </Tooltip>
            }>
              <Select mode="multiple" placeholder="All methods (default)">
                <Option value="PEAP">PEAP — Protected EAP (tunneled)</Option>
                <Option value="TTLS">TTLS — Tunneled TLS</Option>
                <Option value="TLS">TLS — Certificate-based</Option>
                <Option value="MD5">MD5 — Challenge (weak)</Option>
                <Option value="GTC">GTC — Generic Token Card</Option>
                <Option value="MSCHAPV2">MSCHAPV2 — MS-CHAPv2</Option>
              </Select>
            </Form.Item>
          </Col>
          <Col xs={24} md={12}>
            <Form.Item name="inner_auth_methods" label={
              <Tooltip title="Authentication methods used inside PEAP/TTLS tunnels">
                <span>Inner Authentication</span>
              </Tooltip>
            }>
              <Select mode="multiple" placeholder="All methods (default)">
                <Option value="MSCHAPV2">MSCHAPV2 — MS-CHAPv2</Option>
                <Option value="MD5">MD5 — Challenge</Option>
                <Option value="GTC">GTC — Generic Token Card</Option>
                <Option value="TTLS-PAP">TTLS-PAP — Plain text (TTLS tunnel)</Option>
                <Option value="TTLS-CHAP">TTLS-CHAP — Challenge-Handshake (TTLS tunnel)</Option>
                <Option value="TTLS-MSCHAP">TTLS-MSCHAP — MS-CHAP v1 (TTLS tunnel)</Option>
                <Option value="TTLS-MSCHAPV2">TTLS-MSCHAPV2 — MS-CHAPv2 (TTLS tunnel)</Option>
              </Select>
            </Form.Item>
          </Col>
        </Row>
        <Row gutter={[16, 8]}>
          <Col xs={24}>
            <Text strong style={{ display: 'block', marginBottom: 8 }}>
              <UserOutlined /> Valid EAP Users
              <Tooltip title="Add username/password pairs for clients that should authenticate successfully. Unknown users will still have their credentials captured for offline cracking.">
                <InfoCircleOutlined style={{ marginLeft: 6, color: '#999' }} />
              </Tooltip>
            </Text>
            {eapUsers.map((user, idx) => (
              <Row key={idx} gutter={8} style={{ marginBottom: 6 }}>
                <Col xs={10}>
                  <Input
                    placeholder="Identity (username)"
                    aria-label={`EAP user ${idx + 1} identity`}
                    value={user.identity}
                    onChange={e => {
                      const val = e.target.value.replace(/"/g, '');
                      setEapUsers(prev => prev.map((u, i) => i === idx ? { ...u, identity: val } : u));
                    }}
                    size="small"
                  />
                </Col>
                <Col xs={10}>
                  <Input.Password
                    placeholder="Password"
                    aria-label={`EAP user ${idx + 1} password`}
                    value={user.password}
                    onChange={e => {
                      const val = e.target.value.replace(/"/g, '');
                      setEapUsers(prev => prev.map((u, i) => i === idx ? { ...u, password: val } : u));
                    }}
                    size="small"
                  />
                </Col>
                <Col xs={4}>
                  <Button
                    danger size="small" icon={<DeleteOutlined />}
                    aria-label={`Remove EAP user ${idx + 1}`}
                    onClick={() => setEapUsers(prev => prev.filter((_, i) => i !== idx))}
                  />
                </Col>
              </Row>
            ))}
            <Button
              type="dashed" size="small" icon={<UserOutlined />}
              onClick={() => setEapUsers(prev => [...prev, { identity: '', password: '' }])}
              style={{ marginTop: 4 }}
            >
              Add User
            </Button>
          </Col>
        </Row>
      </>)}

      <Divider style={{ margin: '12px 0' }} />
      <Space>
        <Tooltip title={!deviceOnline ? OFFLINE_TOOLTIP : ''}>
          <Button type="primary" danger icon={<PlayCircleOutlined />}
            loading={actionLoading === 'rogue-ap'} onClick={handleStartRogueAP}
            size="large" disabled={hostapdAlive || !deviceOnline}
            aria-label="Start rogue access point">
            Start Rogue AP
          </Button>
        </Tooltip>
        <Tooltip title={!deviceOnline ? OFFLINE_TOOLTIP : ''}>
          <Button danger icon={<StopOutlined />}
            loading={actionLoading === 'rogue-ap-stop'} onClick={handleStopRogueAP}
            size="large" disabled={!hostapdAlive || !deviceOnline}
            aria-label="Stop rogue access point">
            Stop Rogue AP
          </Button>
        </Tooltip>
        {hostapdAlive && <Badge status="success" text="hostapd is running" />}
      </Space>
    </Form>

    {/* DHCP section folded into Configuration. The dnsmasq server is an essential
        companion to the rogue AP (clients can't get IPs otherwise), so keeping it
        one scroll away avoids the tab-hopping footgun. */}
    <Divider />
    <Title level={4} style={{ marginTop: 0 }}>DHCP Server</Title>
    <Paragraph type="secondary">
      Assign IP addresses to clients connecting to the rogue AP. Use the same interface
      as the AP above.
    </Paragraph>

    {dhcpInterfaceInfo && (
      <Alert type={dhcpInterfaceInfo.running ? 'success' : 'warning'} showIcon
        style={{ marginBottom: 16 }}
        message={dhcpInterfaceInfo.running ? 'DHCP Server Running' : 'DHCP Server Stopped'}
        description={dhcpInterfaceInfo.running ? (
          <Space>
            <Text>Interface: <Text code>{dhcpInterfaceInfo.interface}</Text></Text>
            <Text>Range: <Text code>{dhcpInterfaceInfo.range_start} - {dhcpInterfaceInfo.range_end}</Text></Text>
            <Text>Gateway: <Text code>{dhcpInterfaceInfo.gateway}</Text></Text>
          </Space>
        ) : undefined}
      />
    )}

    <Form form={dhcpForm} layout="vertical"
      initialValues={{
        range_start: DEFAULT_DHCP_RANGE_START, range_end: DEFAULT_DHCP_RANGE_END,
        gateway: DEFAULT_DHCP_GATEWAY, netmask: DEFAULT_DHCP_NETMASK,
        dns: DEFAULT_DHCP_DNS, lease_time: DEFAULT_DHCP_LEASE_SECONDS,
      }}>
      <Row gutter={16}>
        <Col xs={24} md={8}>
          <Form.Item name="interface" label="Interface" rules={[{ required: true }]}>
            <Select placeholder="Select interface" aria-label="DHCP server interface">
              {getAllInterfaces().map(iface => (
                <Option key={iface.name} value={iface.name}>{iface.name} ({iface.mode})</Option>
              ))}
            </Select>
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          <Form.Item name="range_start" label="Range Start" rules={[{ required: true }, ipv4Rule]}>
            <Input placeholder={DEFAULT_DHCP_RANGE_START} aria-label="DHCP range start IP" />
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          <Form.Item name="range_end" label="Range End" dependencies={['range_start']}
            rules={[{ required: true }, ipv4Rule, rangeEndRule]}>
            <Input placeholder={DEFAULT_DHCP_RANGE_END} aria-label="DHCP range end IP" />
          </Form.Item>
        </Col>
      </Row>
      <Row gutter={16}>
        <Col xs={24} md={6}>
          <Form.Item name="gateway" label="Gateway" rules={[{ required: true }, ipv4Rule]}>
            <Input placeholder={DEFAULT_DHCP_GATEWAY} aria-label="DHCP gateway IP" />
          </Form.Item>
        </Col>
        <Col xs={24} md={6}>
          <Form.Item name="netmask" label="Netmask" rules={[{ required: true }, netmaskRule]}>
            <Input placeholder={DEFAULT_DHCP_NETMASK} aria-label="DHCP netmask" />
          </Form.Item>
        </Col>
        <Col xs={24} md={6}>
          <Form.Item name="dns" label="DNS Servers">
            <Input placeholder={DEFAULT_DHCP_DNS} aria-label="DNS servers (comma separated)" />
          </Form.Item>
        </Col>
        <Col xs={24} md={6}>
          <Form.Item name="lease_time" label="Lease Time (s)">
            <InputNumber min={60} style={{ width: '100%' }} aria-label="DHCP lease time in seconds" />
          </Form.Item>
        </Col>
      </Row>
      <Space>
        <Tooltip title={!deviceOnline ? OFFLINE_TOOLTIP : ''}>
          <Button type="primary" danger icon={<PlayCircleOutlined />} loading={actionLoading === 'dhcp-start'}
            onClick={handleStartDhcp} disabled={dhcpRunning || !deviceOnline}
            aria-label="Start DHCP server">Start DHCP</Button>
        </Tooltip>
        <Tooltip title={!deviceOnline ? OFFLINE_TOOLTIP : ''}>
          <Button danger icon={<StopOutlined />} loading={actionLoading === 'dhcp-stop'}
            onClick={handleStopDhcp} disabled={!dhcpRunning || !deviceOnline}
            aria-label="Stop DHCP server">Stop DHCP</Button>
        </Tooltip>
      </Space>
    </Form>

    {dhcpInterfaceInfo?.active_leases && dhcpInterfaceInfo.active_leases.length > 0 && (
      <>
        <Divider />
        <Title level={5}>Active Leases ({dhcpInterfaceInfo.active_leases.length})</Title>
        <Table dataSource={dhcpInterfaceInfo.active_leases} rowKey="mac_address" size="small"
          pagination={{ pageSize: 10, hideOnSinglePage: true }}
          columns={[
            { title: 'IP', dataIndex: 'ip_address', key: 'ip', render: (v: string) => <Text code>{v}</Text> },
            { title: 'MAC', dataIndex: 'mac_address', key: 'mac', render: (v: string) => <Text code>{v}</Text> },
            { title: 'Hostname', dataIndex: 'hostname', key: 'host',
              render: (v?: string) => v || <Text type="secondary">-</Text> },
            { title: 'Expires', dataIndex: 'expires_at', key: 'exp',
              render: (v?: string) => v || <Text type="secondary">-</Text> },
          ]} />
      </>
    )}

    {/* NAT tunnel + packet capture, folded into the Configuration card. */}
    <NatCaptureSection
      selectedInterface={selectedInterface}
      deviceId={selectedDeviceId}
      deviceOnline={deviceOnline}
    />
  </Card>
  );
};
