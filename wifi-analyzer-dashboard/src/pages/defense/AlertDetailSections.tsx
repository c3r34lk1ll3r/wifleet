import React from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Card,
  Typography,
  Breadcrumb,
  Button,
  Space,
  Tag,
  Descriptions,
  Table,
  Tooltip,
  Popconfirm,
} from "antd";
import {
  DeleteOutlined,
  EyeInvisibleOutlined,
  LinkOutlined,
  CheckCircleOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import relativeTime from "dayjs/plugin/relativeTime";
import { ALERT_TYPE_INFO } from "../../data/alertTypeInfo";

dayjs.extend(relativeTime);

import { severityTone, toneTagColor, useSemanticColors, type Severity } from "../../theme/semantic";
import { SeverityIcon } from "../../components/SeverityIcon";
import type { AlertTypeInfo } from "../../data/alertTypeInfo";
import type { AccessPointDetail } from "../../types/accessPoint";
import type { ConsolidatedAlert } from "./alertGroups";

// [M1] The alert detail page's sections (split out of alertDetail.tsx).

const { Title, Text, Paragraph } = Typography;

// [F2] Severity colours/icons come from the theme (theme/semantic.ts).
const severityTag = (s: Severity) => toneTagColor(severityTone(s));

/** Severity-accent header: breadcrumb, type, status, sensors, actions. */
export const AlertHeader: React.FC<{
  alert: ConsolidatedAlert;
  typeInfo?: AlertTypeInfo;
  severity: Severity;
  onDismiss: () => void;
  onDelete: () => void;
}> = ({ alert, typeInfo, severity, onDismiss: handleDismiss, onDelete: handleDelete }) => {
  const sc = useSemanticColors();
  const navigate = useNavigate();
  return (
    <div
      style={{
        borderLeft: `4px solid ${sc.severity(severity)}`,
        paddingLeft: 16,
        marginBottom: 24,
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          flexWrap: "wrap",
          gap: 12,
        }}
      >
        <div style={{ minWidth: 0 }}>
          {/* [W5] Threats › AP › this alert (the AP links to its page). */}
          <Breadcrumb
            style={{ marginBottom: 8 }}
            items={[
              { title: <Link to="/defense/threats">Threats</Link> },
              ...(alert.bssid && alert.bssid.includes(":")
                ? [{ title: <Link to={`/access-points/${encodeURIComponent(alert.bssid)}`}>{alert.ssid || alert.bssid}</Link> }]
                : []),
              { title: typeInfo?.label ?? alert.alert_type },
            ]}
          />
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              flexWrap: "wrap",
            }}
          >
            <SeverityIcon severity={severity} />
            <Title level={3} style={{ margin: 0 }}>
              {typeInfo?.label || alert.alert_type}
            </Title>
            <Tag
              color={severityTag(severity)}
              style={{
                textTransform: "uppercase",
                fontSize: 11,
                borderRadius: 4,
              }}
            >
              {severity}
            </Tag>
            {typeInfo && (
              <Tag
                color={typeInfo.categoryColor}
                style={{ fontSize: 11, borderRadius: 4 }}
              >
                {typeInfo.category}
              </Tag>
            )}
            {alert.dismissed ? (
              <Tag
                icon={<CheckCircleOutlined />}
                color="default"
                style={{ fontSize: 11, borderRadius: 4 }}
              >
                Dismissed
              </Tag>
            ) : (
              <Tag color="error" style={{ fontSize: 11, borderRadius: 4 }}>
                Active
              </Tag>
            )}
          </div>
          <div style={{ marginTop: 8 }}>
            {alert._device_names.map((name) => (
              <Tag key={name} style={{ fontSize: 10 }}>
                {name}
              </Tag>
            ))}
          </div>
        </div>

        <Space>
          {alert.bssid && alert.bssid.includes(":") && (
            <Tooltip title="View AP details">
              <Button
                icon={<LinkOutlined />}
                onClick={() =>
                  navigate(
                    `/access-points/${encodeURIComponent(alert.bssid)}`
                  )
                }
              >
                View AP
              </Button>
            </Tooltip>
          )}
          {!alert.dismissed && (
            <Button
              icon={<EyeInvisibleOutlined />}
              onClick={handleDismiss}
            >
              Dismiss
            </Button>
          )}
          <Popconfirm
            title="Delete this alert?"
            onConfirm={handleDelete}
            okButtonProps={{ danger: true }}
          >
            <Button danger icon={<DeleteOutlined />}>
              Delete
            </Button>
          </Popconfirm>
        </Space>
      </div>
    </div>
  );
};

export const AttackOverviewCard: React.FC<{
  alert: ConsolidatedAlert;
  typeInfo?: AlertTypeInfo;
  severity: Severity;
  /** The AP the alert is about, when the sensors know it. */
  apDetail: AccessPointDetail | null;
  extra: Record<string, any>;
}> = ({ alert, typeInfo, severity, apDetail, extra }) => {
  const sc = useSemanticColors();
  return (
    <Card title="Attack Overview" size="small">
      {typeInfo && (
        <Paragraph type="secondary" style={{ marginBottom: 16 }}>
          {typeInfo.description}
        </Paragraph>
      )}
      <Descriptions column={{ xs: 1, sm: 2 }} size="small" bordered
        items={[
          { key: "alert_type", label: "Alert Type", children: typeInfo?.label || alert.alert_type },
          { key: "severity", label: "Severity", children: <Tag color={severityTag(severity)}>{severity.toUpperCase()}</Tag> },
          { key: "bssid", label: "BSSID", children: <Text code>{alert.bssid}</Text> },
          ...((alert.ssid || apDetail?.ssid) ? [{ key: "ssid", label: "SSID", children: <Text strong>{alert.ssid || apDetail?.ssid}</Text> }] : []),
          ...((apDetail?.channel || extra.channel) ? [{ key: "channel", label: "Channel", children: apDetail?.channel || extra.channel }] : []),
          ...((apDetail?.security || extra.security) ? [{ key: "security", label: "Security", children: apDetail?.security || extra.security }] : []),
          ...((apDetail?.vendor || extra.vendor) ? [{ key: "vendor", label: "Vendor", children: apDetail?.vendor || extra.vendor }] : []),
          ...(extra.source_mac ? [{ key: "attacker_mac", label: "Attacker MAC", children: <Text code>{extra.source_mac}</Text> }] : []),
          ...(extra.target_client_mac ? [{ key: "target_client", label: "Target Client", children: <Text code>{extra.target_client_mac}</Text> }] : []),
          ...(extra.client_mac ? [{ key: "client_mac", label: "Client MAC", children: <Text code>{extra.client_mac}</Text> }] : []),
          { key: "timestamp", label: "Timestamp", children: (
              <Tooltip
                title={dayjs(alert.timestamp).format("YYYY-MM-DD HH:mm:ss")}
              >
                {dayjs(alert.timestamp).format("YYYY-MM-DD HH:mm:ss")}{" "}
                <Text type="secondary">({dayjs(alert.timestamp).fromNow()})</Text>
              </Tooltip>
            ) },
        ]}
      />
      {alert.details && (
        <div
          style={{
            marginTop: 16,
            padding: "10px 14px",
            background: sc.token.colorFillTertiary,
            borderRadius: 6,
            fontSize: 13,
          }}
        >
          <Text type="secondary" style={{ fontSize: 11 }}>
            Raw Details
          </Text>
          <br />
          <Text>{alert.details}</Text>
        </div>
      )}
    </Card>
  );
};

export const MitigationsCard: React.FC<{ typeInfo: AlertTypeInfo }> = ({ typeInfo }) => {
  const sc = useSemanticColors();
  return (
    <Card
      title="Recommended Mitigations"
      size="small"
      style={{ borderLeft: `3px solid ${sc.tone("good")}` }}
    >
      <ul style={{ margin: 0, paddingLeft: 20 }}>
        {typeInfo.mitigations.map((m, i) => (
          <li key={i} style={{ marginBottom: 6, fontSize: 13 }}>
            {m}
          </li>
        ))}
      </ul>
    </Card>
  );
};

/** Other alerts about the same BSSID. */
export const RelatedAlertsCard: React.FC<{ relatedAlerts: ConsolidatedAlert[] }> = ({ relatedAlerts }) => {
  const navigate = useNavigate();
  return (
    <Card title="Related Alerts" size="small">
      <Text type="secondary" style={{ fontSize: 12, display: "block", marginBottom: 12 }}>
        Other alerts involving the same BSSID
      </Text>
      <Table
        dataSource={relatedAlerts}
        rowKey="id"
        size="small"
        pagination={false}
        onRow={(record) => ({
          style: { cursor: "pointer" },
          onClick: () =>
            navigate(`/defense/alerts/${record.id}`, {
              state: { alert: record },
            }),
        })}
        columns={[
          {
            title: "Type",
            dataIndex: "alert_type",
            render: (t: string) =>
              ALERT_TYPE_INFO[t]?.label || t,
            width: 160,
          },
          {
            title: "Severity",
            dataIndex: "severity",
            width: 90,
            render: (s: Severity) => (
              <Tag
                color={severityTag(s)}
                style={{ textTransform: "uppercase", fontSize: 10 }}
              >
                {s}
              </Tag>
            ),
          },
          {
            title: "Time",
            dataIndex: "timestamp",
            width: 120,
            render: (t: string) => (
              <Tooltip title={dayjs(t).format("YYYY-MM-DD HH:mm:ss")}>
                {dayjs(t).fromNow()}
              </Tooltip>
            ),
          },
          {
            title: "Details",
            dataIndex: "details",
            render: (d: string) => (
              <Tooltip title={d} placement="topLeft">
                <Text
                  type="secondary"
                  style={{ fontSize: 12, display: "block", maxHeight: 40, overflow: "hidden" }}
                >
                  {d}
                </Text>
              </Tooltip>
            ),
          },
        ]}
      />
    </Card>
  );
};
