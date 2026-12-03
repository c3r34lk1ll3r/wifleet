import React from "react";
import {
  Card,
  Typography,
  Space,
  Tag,
  Row,
  Col,
  Statistic,
  Descriptions,
  Progress,
} from "antd";
import {
  ReloadOutlined,
  LockOutlined,
  UnlockOutlined,
  UserOutlined,
  SignalFilled,
  ApiOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import relativeTime from "dayjs/plugin/relativeTime";
dayjs.extend(relativeTime);
import { AccessPointDetail } from "../../types/accessPoint";
import { useSemanticColors } from "../../theme/semantic";


// [M1] AP detail → Overview tab (split out of detail.tsx): headline stats,
// basic information, traffic counters.

const { Text } = Typography;

export const ApOverviewTab: React.FC<{
  apDetail: AccessPointDetail;
  /** Devices that heard the AP, in chart-series order. */
  detectedBy: number[];
  /** Name of a capture device, "Device #n" when unknown. */
  deviceName: (id: number) => string;
}> = ({ apDetail, detectedBy, deviceName: getDeviceName }) => {
  const sc = useSemanticColors();
  const getSecurityIcon = (security: string) => {
    const lowerSec = security.toLowerCase();
    if (lowerSec.includes("open") || lowerSec.includes("none")) {
      return <UnlockOutlined style={{ color: sc.tone("critical") }} />;
    }
    return <LockOutlined style={{ color: sc.tone("good") }} />;
  };

  return (<>
    <Row gutter={[16, 16]}>
      <Col xs={24} sm={12} md={6}>
        <Card>
          <Statistic
            title="Signal Strength"
            value={apDetail.signal_strength}
            suffix="dBm"
            prefix={<SignalFilled />}
            styles={{ content: { color: sc.signal(apDetail.signal_strength) } }}
          />
        </Card>
      </Col>
      <Col xs={24} sm={12} md={6}>
        <Card>
          <Statistic
            title="Connected Clients"
            value={apDetail.connected_clients.length}
            prefix={<UserOutlined />}
          />
        </Card>
      </Col>
      <Col xs={24} sm={12} md={6}>
        <Card>
          <Statistic
            title="Channel Utilization"
            value={Math.round(apDetail.channel_utilization * 10) / 10}
            suffix="%"
            prefix={<ApiOutlined />}
          />
          <Progress percent={Math.round(apDetail.channel_utilization * 10) / 10} showInfo={false} />
        </Card>
      </Col>
      <Col xs={24} sm={12} md={6}>
        <Card>
          <Statistic
            title="Retry Rate"
            value={Math.round(apDetail.retry_rate * 10) / 10}
            suffix="%"
            prefix={<ReloadOutlined />}
          />
          <Progress
            percent={Math.round(apDetail.retry_rate * 10) / 10}
            showInfo={false}
            status={apDetail.retry_rate > 20 ? "exception" : "normal"}
          />
        </Card>
      </Col>
    </Row>

    <Card title="Basic Information" style={{ marginTop: 16 }}>
      <Descriptions bordered column={{ xs: 1, sm: 2, md: 3 }}>
        <Descriptions.Item label="SSID">
          {apDetail.ssid || <Text type="secondary" italic>Hidden Network</Text>}
        </Descriptions.Item>
        <Descriptions.Item label="BSSID">
          <Text code>{apDetail.bssid}</Text>
        </Descriptions.Item>
        <Descriptions.Item label="Vendor">{apDetail.vendor}</Descriptions.Item>
        <Descriptions.Item label="Security">
          <Space>
            {getSecurityIcon(apDetail.security)}
            {apDetail.security}
          </Space>
        </Descriptions.Item>
        <Descriptions.Item label="Encryption">{apDetail.encryption_cipher}</Descriptions.Item>
        <Descriptions.Item label="Authentication">{apDetail.authentication_method}</Descriptions.Item>
        <Descriptions.Item label="Channel">
          <Tag color="blue">{apDetail.channel}</Tag>
        </Descriptions.Item>
        <Descriptions.Item label="Frequency">{apDetail.frequency} MHz</Descriptions.Item>
        <Descriptions.Item label="Bandwidth">{apDetail.bandwidth}</Descriptions.Item>
        <Descriptions.Item label="Max Data Rate">
          {apDetail.max_data_rate && apDetail.max_data_rate !== "Unknown"
            ? apDetail.max_data_rate
            : <Text type="secondary">N/A</Text>}
        </Descriptions.Item>
        <Descriptions.Item label="Country">
          {apDetail.country_code}
          {apDetail.country_environment && (
            <Tag style={{ marginLeft: 8 }}>{apDetail.country_environment}</Tag>
          )}
        </Descriptions.Item>
        <Descriptions.Item label="Beacon Interval">{apDetail.beacon_interval} ms</Descriptions.Item>
        <Descriptions.Item label="WPS Enabled">
          <Tag color={apDetail.wps_enabled ? "orange" : "green"}>
            {apDetail.wps_enabled ? "Yes" : "No"}
          </Tag>
        </Descriptions.Item>
        <Descriptions.Item label="WPS Locked">
          <Tag color={apDetail.wps_locked ? "green" : "orange"}>
            {apDetail.wps_locked ? "Yes" : "No"}
          </Tag>
        </Descriptions.Item>
        {apDetail.wps_enabled && apDetail.wps_device_name ? (
          <Descriptions.Item label="WPS Device Name">{apDetail.wps_device_name}</Descriptions.Item>
        ) : null}
        {apDetail.wps_enabled && apDetail.wps_manufacturer ? (
          <Descriptions.Item label="WPS Manufacturer">{apDetail.wps_manufacturer}</Descriptions.Item>
        ) : null}
        {apDetail.wps_enabled && apDetail.wps_model ? (
          <Descriptions.Item label="WPS Model">
            {apDetail.wps_model}{apDetail.wps_model_number ? ` (${apDetail.wps_model_number})` : ''}
          </Descriptions.Item>
        ) : null}
        {apDetail.wps_enabled && apDetail.wps_serial_number ? (
          <Descriptions.Item label="WPS Serial">{apDetail.wps_serial_number}</Descriptions.Item>
        ) : null}
        <Descriptions.Item label="MFP (802.11w)">
          {apDetail.mfp_required ? (
            <Tag color="green">Required</Tag>
          ) : apDetail.mfp_capable ? (
            <Tag color="blue">Capable</Tag>
          ) : (
            <Tag color="default">Not Supported</Tag>
          )}
        </Descriptions.Item>
        <Descriptions.Item label="First Seen">
          {dayjs(apDetail.first_seen).format("YYYY-MM-DD HH:mm:ss")}
          <Text type="secondary" style={{ marginLeft: 8 }}>({dayjs(apDetail.first_seen).fromNow()})</Text>
        </Descriptions.Item>
        <Descriptions.Item label="Last Seen">
          {dayjs(apDetail.last_seen).format("YYYY-MM-DD HH:mm:ss")}
          <Text type="secondary" style={{ marginLeft: 8 }}>({dayjs(apDetail.last_seen).fromNow()})</Text>
        </Descriptions.Item>
        {detectedBy.length > 0 && (
          <Descriptions.Item label="Detected by devices" span="filled">
            <Space wrap>
              {detectedBy.map((id, i) => (
                <Tag key={id} color="blue" style={{ borderLeft: `4px solid ${sc.series(i)}` }}>
                  {getDeviceName(id)}
                </Tag>
              ))}
            </Space>
          </Descriptions.Item>
        )}
      </Descriptions>
    </Card>

    <Card title="Traffic Statistics" style={{ marginTop: 16 }}>
      <Row gutter={[16, 16]}>
        <Col xs={24} sm={12} md={6}>
          <Statistic title="Beacon Frames" value={apDetail.beacon_count} />
        </Col>
        <Col xs={24} sm={12} md={6}>
          <Statistic title="Data Packets" value={apDetail.data_packets} />
        </Col>
        <Col xs={24} sm={12} md={6}>
          <Statistic title="Management Packets" value={apDetail.management_packets} />
        </Col>
        <Col xs={24} sm={12} md={6}>
          <Statistic title="Control Packets" value={apDetail.control_packets} />
        </Col>
      </Row>
    </Card>
  </>);
};
