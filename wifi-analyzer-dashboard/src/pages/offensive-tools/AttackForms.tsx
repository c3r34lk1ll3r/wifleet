// [M1] The Attacks page's five attack forms (split out of index.tsx).
// Each gets its antd form, the device's monitor interfaces, the scanned APs as
// BSSID options, and a Start button already bound to the confirm-then-start
// flow (handleStartAttack in index.tsx).

import React from "react";
import { AutoComplete, Card, Col, Form, Input, InputNumber, Row, Select, Switch, Typography, type FormInstance } from "antd";
import { AttackInfo } from "../../types/attack";

const { Paragraph } = Typography;
const { Option } = Select;

export interface AttackFormProps {
  form: FormInstance;
  /** Monitor-mode interfaces on the scoped device. */
  interfaces: string[];
  interfacesLoading: boolean;
  /** Scanned APs for the BSSID pickers. */
  apOptions: { value: string; label: string }[];
  /** Renders the Start button (disabled with a reason while the device is offline). */
  start: (label: string) => React.ReactNode;
}

const filterApOption = (input: string, option?: { label: string; value: string }) => {
  if (!option) return false;
  const q = input.toLowerCase();
  return option.label.toLowerCase().includes(q) || option.value.toLowerCase().includes(q);
};

const InterfaceSelect: React.FC<{ interfaces: string[]; loading: boolean }> = ({ interfaces, loading }) => (
  <Form.Item
    name="interface"
    label="Interface"
    rules={[{ required: true, message: "Select an interface" }]}
    extra="Must be in monitor mode"
  >
    <Select placeholder="Select interface" loading={loading}>
      {interfaces.map((iface) => (
        <Option key={iface} value={iface}>{iface}</Option>
      ))}
      {interfaces.length === 0 && (
        <Option value="" disabled>
          No monitor interfaces available
        </Option>
      )}
    </Select>
  </Form.Item>
);

export const DeauthForm: React.FC<AttackFormProps> = ({ form, interfaces, interfacesLoading, apOptions, start }) => (
    <Card title={AttackInfo.deauth.name}>
      <Paragraph type="secondary">
        {AttackInfo.deauth.description}. Disconnects clients by sending deauthentication frames.
      </Paragraph>
      <Form form={form} layout="vertical" initialValues={{ reason: 7 }}>
        <Row gutter={16}>
          <Col xs={24} md={8}><InterfaceSelect interfaces={interfaces} loading={interfacesLoading} /></Col>
          <Col xs={24} md={8}>
            <Form.Item
              name="bssid"
              label="Target BSSID"
              rules={[{ required: true, message: 'Pick an AP or type a BSSID' }]}
              extra={apOptions.length === 0 ? "No APs scanned yet — type BSSID manually" : `${apOptions.length} scanned APs available`}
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
        {start("Start Attack")}
      </Form>
    </Card>
);

export const BeaconFloodForm: React.FC<AttackFormProps> = ({ form, interfaces, interfacesLoading, start }) => (
    <Card title={AttackInfo.beacon_flood.name}>
      <Paragraph type="secondary">
        {AttackInfo.beacon_flood.description}. Creates fake networks to confuse WiFi scanners.
      </Paragraph>
      <Form form={form} layout="vertical" initialValues={{ count: 50, speed: 50, wpa: false }}>
        <Row gutter={16}>
          <Col xs={24} md={8}><InterfaceSelect interfaces={interfaces} loading={interfacesLoading} /></Col>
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
        {start("Start Attack")}
      </Form>
    </Card>
);

export const AuthFloodForm: React.FC<AttackFormProps> = ({ form, interfaces, interfacesLoading, apOptions, start }) => (
    <Card title={AttackInfo.auth_flood.name}>
      <Paragraph type="secondary">
        {AttackInfo.auth_flood.description}. Can exhaust AP resources and cause denial of service.
      </Paragraph>
      <Form form={form} layout="vertical" initialValues={{ mac_mode: 'random', speed: 50, burst_count: 1, use_real_oui: true }}>
        <Row gutter={16}>
          <Col xs={24} md={8}><InterfaceSelect interfaces={interfaces} loading={interfacesLoading} /></Col>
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
        {start("Start Attack")}
      </Form>
    </Card>
);

export const JamForm: React.FC<AttackFormProps> = ({ form, interfaces, interfacesLoading, start }) => (
    <Card title={AttackInfo.jam.name}>
      <Paragraph type="secondary">
        {AttackInfo.jam.description}. Combines multiple techniques for maximum disruption.
      </Paragraph>
      <Form form={form} layout="vertical" initialValues={{ mode: 'combined', intensity: 'medium', dwell_time: 500 }}>
        <Row gutter={16}>
          <Col xs={24} md={8}><InterfaceSelect interfaces={interfaces} loading={interfacesLoading} /></Col>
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
        {start("Start Jamming")}
      </Form>
    </Card>
);

export const WpsForm: React.FC<AttackFormProps> = ({ form, interfaces, interfacesLoading, start }) => (
    <Card title={AttackInfo.wps.name}>
      <Paragraph type="secondary">
        {AttackInfo.wps.description}. Supports Pixie Dust attack for vulnerable routers.
      </Paragraph>
      <Form form={form} layout="vertical" initialValues={{ delay: 1, lock_delay: 60, timeout: 5, pixie_dust: true }}>
        <Row gutter={16}>
          <Col xs={24} md={8}><InterfaceSelect interfaces={interfaces} loading={interfacesLoading} /></Col>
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
        {start("Start WPS Attack")}
      </Form>
    </Card>
);
