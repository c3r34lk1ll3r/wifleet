import React from "react";
import { useNavigate } from "react-router-dom";
import {
  Card,
  Typography,
  Button,
  Space,
  Tag,
  Table,
  Empty,
} from "antd";
import {
  ReloadOutlined,
  EyeOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import { RogueAlert, AlertType } from "../../services/rogueDetectionApi";
import { RelativeTime } from "../../components/RelativeTime";
import { AccessPointDetail, ConnectedClient } from "../../types/accessPoint";
import { getSignalColor, formatBytes, formatDuration } from "../../utils/formatters";
import { severityTone, toneTagColor, type Severity } from "../../theme/semantic";
import { SeverityIcon } from "../../components/SeverityIcon";
import { handshakesForApLink } from "../../utils/deepLinks";
import type { Handshake } from "../../types/handshake";
import { DevicesTag } from "../../components/DeviceScope";


// [M1] AP detail → Rogue Alerts, Handshakes, Connected Clients and
// Capabilities tabs (split out of detail.tsx).

const { Text } = Typography;

const ALERT_TYPE_LABEL: Partial<Record<AlertType, string>> = {
  evil_twin: "Evil Twin",
  downgrade_attack: "Downgrade",
  suspicious_channel: "Suspicious Channel",
  unknown_ssid: "Unknown SSID",
  karma_attack: "Karma/MANA",
  deauth_flood: "Deauth Flood",
  beacon_flood: "Beacon Flood",
  auth_flood: "Auth Flood",
  wps_bruteforce: "WPS Brute-Force",
  disassoc_flood: "Disassoc Flood",
  probe_flood: "Probe Flood",
  ssid_spoofing: "SSID Spoofing",
  rapid_bssid_change: "Rapid BSSID Change",
  null_probe_resp: "Null Probe Response",
  assoc_flood: "Assoc Flood",
  rts_cts_abuse: "RTS/CTS Abuse",
  pmkid_attack: "PMKID Attack",
  client_targeted_deauth: "Client-Targeted Deauth",
  probe_resp_flood: "Probe Resp Flood",
  hidden_ssid_enum: "Hidden SSID Enum",
  signal_anomaly: "Signal Anomaly",
};

export const ApAlertsTab: React.FC<{
  bssid: string;
  alerts: RogueAlert[];
  loading: boolean;
  onRefresh: () => void;
}> = ({ bssid, alerts: relatedAlerts, loading: alertsLoading, onRefresh: loadRelatedAlerts }) => {
  const navigate = useNavigate();
  return (
    <Card
      title={`Rogue Alerts for ${bssid}`}
      extra={
        <Button size="small" icon={<ReloadOutlined />} onClick={loadRelatedAlerts} loading={alertsLoading}>
          Refresh
        </Button>
      }
    >
      <Table
        dataSource={relatedAlerts}
        rowKey="id"
        loading={alertsLoading}
        pagination={{ pageSize: 10 }}
        locale={{
          emptyText: (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="No rogue-detection alerts recorded for this AP"
            />
          ),
        }}
        onRow={(record) => ({
          style: { cursor: "pointer" },
          onClick: () => navigate(`/defense/alerts/${record.id}`),
        })}
        columns={[
          {
            title: "Severity",
            dataIndex: "severity",
            key: "severity",
            width: 110,
            render: (sev: Severity) => (
              <Tag color={toneTagColor(severityTone(sev))} icon={<SeverityIcon severity={sev} />}>
                {sev.toUpperCase()}
              </Tag>
            ),
            sorter: (a: RogueAlert, b: RogueAlert) => a.severity.localeCompare(b.severity),
          },
          {
            title: "Type",
            dataIndex: "alert_type",
            key: "alert_type",
            render: (t: AlertType) => ALERT_TYPE_LABEL[t] || t,
          },
          {
            title: "SSID",
            dataIndex: "ssid",
            key: "ssid",
            render: (s: string) => s || <Text type="secondary">—</Text>,
          },
          {
            title: "Details",
            dataIndex: "details",
            key: "details",
            ellipsis: true,
            render: (d: string) => <Text type="secondary" style={{ fontSize: 12 }}>{d}</Text>,
          },
          {
            title: "When",
            dataIndex: "timestamp",
            key: "timestamp",
            width: 140,
            render: (t: string) => <RelativeTime value={t} />,
            sorter: (a: RogueAlert, b: RogueAlert) =>
              new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
          },
          {
            title: "Status",
            dataIndex: "dismissed",
            key: "dismissed",
            width: 110,
            render: (d: boolean) =>
              d ? <Tag color="default">Dismissed</Tag> : <Tag color="orange">Active</Tag>,
          },
        ]}
      />
    </Card>
  );
};

/** [W5] This AP's captured handshakes (shared cached list, filtered by the page). */
export const ApHandshakesTab: React.FC<{ bssid: string; handshakes: Handshake[] }> = ({ bssid, handshakes: apHandshakes }) => {
  const navigate = useNavigate();
  return (
    <Card
      title={`Handshakes captured from ${bssid}`}
      extra={<Button size="small" onClick={() => navigate(handshakesForApLink(bssid))}>Open in Handshakes</Button>}
    >
      <Table
        dataSource={apHandshakes}
        rowKey="id"
        pagination={{ pageSize: 10 }}
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No handshake from this AP yet. Use ⋯ › Watch for handshakes on the Access Points list to listen on its channel." /> }}
        columns={[
          { title: "Client", dataIndex: "client_mac", key: "client", render: (m: string) => <Text code>{m}</Text> },
          { title: "Capture", dataIndex: "capture_type", key: "capture", render: (t: string) => <Tag color={t === "full" ? "green" : "orange"}>{t}</Tag> },
          { title: "MIC", dataIndex: "mic", key: "mic" },
          { title: "Device", key: "device", render: (_: unknown, h: Handshake) => <DevicesTag ids={h._device_id !== undefined ? [h._device_id] : []} /> },
          { title: "Captured", dataIndex: "timestamp", key: "ts", render: (t: string) => <RelativeTime value={t} /> },
        ]}
      />
    </Card>
  );
};

export const ApClientsTab: React.FC<{ apDetail: AccessPointDetail }> = ({ apDetail }) => {
  const navigate = useNavigate();
  const clientColumns = [
    {
      title: "Actions",
      key: "actions",
      render: (_: any, record: ConnectedClient) => (
        <Button
          type="link"
          icon={<EyeOutlined />}
          // [W5] Tell the client page where we came from (breadcrumb AP › client).
          onClick={() => navigate(`/clients/${encodeURIComponent(record.mac_address)}`, { state: { fromAp: { bssid: apDetail.bssid, ssid: apDetail.ssid } } })}
        >
          Details
        </Button>
      ),
    },
    {
      title: "Client MAC",
      dataIndex: "mac_address",
      key: "mac_address",
      render: (mac: string) => <Text code>{mac}</Text>,
    },
    {
      title: "Signal",
      dataIndex: "signal_strength",
      key: "signal_strength",
      render: (signal: number) => (
        <Tag color={getSignalColor(signal)}>{signal} dBm</Tag>
      ),
      sorter: (a: ConnectedClient, b: ConnectedClient) => b.signal_strength - a.signal_strength,
    },
    {
      title: "Connected",
      dataIndex: "connected_duration",
      key: "connected_duration",
      render: (duration: number) => formatDuration(duration),
    },
    {
      title: "TX",
      dataIndex: "data_transmitted",
      key: "data_transmitted",
      render: (bytes: number) => formatBytes(bytes),
    },
    {
      title: "RX",
      dataIndex: "data_received",
      key: "data_received",
      render: (bytes: number) => formatBytes(bytes),
    },
    {
      title: "Power Save",
      dataIndex: "power_save_mode",
      key: "power_save_mode",
      render: (ps: boolean) => (
        <Tag color={ps ? "blue" : "default"}>{ps ? "On" : "Off"}</Tag>
      ),
    },
    {
      title: "First Seen",
      dataIndex: "first_seen",
      key: "first_seen",
      render: (time: string) => time ? dayjs(time).format("HH:mm:ss") : "-",
    },
    {
      title: "Last Seen",
      dataIndex: "last_seen",
      key: "last_seen",
      render: (time: string) => dayjs(time).format("HH:mm:ss"),
    },
  ];

  return (<>
    <Card title={`Connected Clients (${apDetail.connected_clients.length})`}>
      <Table
        dataSource={apDetail.connected_clients}
        columns={clientColumns}
        rowKey="mac_address"
        pagination={{
          pageSize: 10,
          showTotal: (total) => `Total ${total} clients`,
        }}
        locale={{
          emptyText: (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="No clients currently connected to this access point"
            />
          ),
        }}
      />
    </Card>
  </>);
};

export const ApCapabilitiesTab: React.FC<{ apDetail: AccessPointDetail }> = ({ apDetail }) => (<>
    <Card title="Basic Capabilities">
      {apDetail.capabilities.length > 0 ? (
        <Space wrap>
          {apDetail.capabilities.map((cap) => (
            <Tag key={cap} color="blue">{cap}</Tag>
          ))}
        </Space>
      ) : (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No basic capabilities reported by this AP" />
      )}
    </Card>

    <Card title="Extended Capabilities" style={{ marginTop: 16 }}>
      {apDetail.extended_capabilities.length > 0 ? (
        <Space wrap>
          {apDetail.extended_capabilities.map((cap) => (
            <Tag key={cap} color="cyan">{cap}</Tag>
          ))}
        </Space>
      ) : (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No extended capabilities reported by this AP" />
      )}
    </Card>

    {apDetail.ht_capabilities && apDetail.ht_capabilities.length > 0 && (
      <Card title="HT (802.11n) Capabilities" style={{ marginTop: 16 }}>
        <Space wrap>
          {apDetail.ht_capabilities.map((cap) => (
            <Tag key={cap} color="green">{cap}</Tag>
          ))}
        </Space>
      </Card>
    )}

    {apDetail.vht_capabilities && apDetail.vht_capabilities.length > 0 && (
      <Card title="VHT (802.11ac) Capabilities" style={{ marginTop: 16 }}>
        <Space wrap>
          {apDetail.vht_capabilities.map((cap) => (
            <Tag key={cap} color="purple">{cap}</Tag>
          ))}
        </Space>
      </Card>
    )}

    {apDetail.he_capabilities && apDetail.he_capabilities.length > 0 && (
      <Card title="HE (802.11ax/WiFi 6) Capabilities" style={{ marginTop: 16 }}>
        <Space wrap>
          {apDetail.he_capabilities.map((cap) => (
            <Tag key={cap} color="magenta">{cap}</Tag>
          ))}
        </Space>
      </Card>
    )}

    <Card title="Supported Rates" style={{ marginTop: 16 }}>
      {apDetail.supported_rates.length > 0 ? (
        <Space wrap>
          {apDetail.supported_rates.map((rate) => (
            <Tag key={rate}>{rate}</Tag>
          ))}
        </Space>
      ) : (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No supported rates reported by this AP" />
      )}
    </Card>
</>);
