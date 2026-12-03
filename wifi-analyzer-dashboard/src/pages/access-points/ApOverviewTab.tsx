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
      <Descriptions bordered column={{ xs: 1, sm: 2, md: 3 }}
        items={[
          { key: "ssid", label: "SSID", children: apDetail.ssid || <Text type="secondary" italic>Hidden Network</Text> },
          { key: "bssid", label: "BSSID", children: <Text code>{apDetail.bssid}</Text> },
          { key: "vendor", label: "Vendor", children: apDetail.vendor },
          { key: "security", label: "Security", children: (
              <Space>
                {getSecurityIcon(apDetail.security)}
                {apDetail.security}
              </Space>
            ) },
          { key: "encryption", label: "Encryption", children: apDetail.encryption_cipher },
          { key: "authentication", label: "Authentication", children: apDetail.authentication_method },
          { key: "channel", label: "Channel", children: <Tag color="blue">{apDetail.channel}</Tag> },
          { key: "frequency", label: "Frequency", children: <>{apDetail.frequency} MHz</> },
          { key: "bandwidth", label: "Bandwidth", children: apDetail.bandwidth },
          { key: "max_data_rate", label: "Max Data Rate", children: (
              <>
                {apDetail.max_data_rate && apDetail.max_data_rate !== "Unknown"
                  ? apDetail.max_data_rate
                  : <Text type="secondary">N/A</Text>}
              </>
            ) },
          { key: "country", label: "Country", children: (
              <>
                {apDetail.country_code}
                {apDetail.country_environment && (
                  <Tag style={{ marginLeft: 8 }}>{apDetail.country_environment}</Tag>
                )}
              </>
            ) },
          { key: "beacon_interval", label: "Beacon Interval", children: <>{apDetail.beacon_interval} ms</> },
          { key: "wps_enabled", label: "WPS Enabled", children: (
              <Tag color={apDetail.wps_enabled ? "orange" : "green"}>
                {apDetail.wps_enabled ? "Yes" : "No"}
              </Tag>
            ) },
          { key: "wps_locked", label: "WPS Locked", children: (
              <Tag color={apDetail.wps_locked ? "green" : "orange"}>
                {apDetail.wps_locked ? "Yes" : "No"}
              </Tag>
            ) },
          ...(apDetail.wps_enabled && apDetail.wps_device_name ? [{ key: "wps_device_name", label: "WPS Device Name", children: apDetail.wps_device_name }] : []),
          ...(apDetail.wps_enabled && apDetail.wps_manufacturer ? [{ key: "wps_manufacturer", label: "WPS Manufacturer", children: apDetail.wps_manufacturer }] : []),
          ...(apDetail.wps_enabled && apDetail.wps_model ? [{ key: "wps_model", label: "WPS Model", children: <>{apDetail.wps_model}{apDetail.wps_model_number ? ` (${apDetail.wps_model_number})` : ''}</> }] : []),
          ...(apDetail.wps_enabled && apDetail.wps_serial_number ? [{ key: "wps_serial", label: "WPS Serial", children: apDetail.wps_serial_number }] : []),
          { key: "mfp_802_11w", label: "MFP (802.11w)", children: (
              <>
                {apDetail.mfp_required ? (
                  <Tag color="green">Required</Tag>
                ) : apDetail.mfp_capable ? (
                  <Tag color="blue">Capable</Tag>
                ) : (
                  <Tag color="default">Not Supported</Tag>
                )}
              </>
            ) },
          { key: "first_seen", label: "First Seen", children: (
              <>
                {dayjs(apDetail.first_seen).format("YYYY-MM-DD HH:mm:ss")}
                <Text type="secondary" style={{ marginLeft: 8 }}>({dayjs(apDetail.first_seen).fromNow()})</Text>
              </>
            ) },
          { key: "last_seen", label: "Last Seen", children: (
              <>
                {dayjs(apDetail.last_seen).format("YYYY-MM-DD HH:mm:ss")}
                <Text type="secondary" style={{ marginLeft: 8 }}>({dayjs(apDetail.last_seen).fromNow()})</Text>
              </>
            ) },
          ...(detectedBy.length > 0 ? [{ key: "detected_by_devices", label: "Detected by devices", span: "filled" as const, children: (
              <Space wrap>
                {detectedBy.map((id, i) => (
                  <Tag key={id} color="blue" style={{ borderLeft: `4px solid ${sc.series(i)}` }}>
                    {getDeviceName(id)}
                  </Tag>
                ))}
              </Space>
            ) }] : []),
        ]}
      />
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
