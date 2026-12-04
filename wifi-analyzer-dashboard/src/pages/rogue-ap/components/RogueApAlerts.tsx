// [D3/D26] Active rogue-detection alerts for the device running the rogue AP.
// An operator should see threats detected on the same sensor (a competing evil
// twin, a karma attack, or their own AP tripping flood detectors) without
// leaving the page. Scoped by device_id like every other read.
import React from "react";
import { useNavigate } from "react-router-dom";
import { Card, Table, Tag, Typography, Empty, Spin } from "antd";
import type { AlertType, RogueAlert, Severity } from "../../../services/rogueDetectionApi";
import { useAlerts } from "../../../hooks/queries";
import { severityTone, toneTagColor } from "../../../theme/semantic";
import { SeverityIcon } from "../../../components/SeverityIcon";
import { RelativeTime } from "../../../components/RelativeTime";
import { ALERT_TYPE_LABEL, orderAlerts } from "../alertDisplay";

const { Text } = Typography;

export const RogueApAlerts: React.FC<{ deviceId: number | undefined }> = ({ deviceId }) => {
  const navigate = useNavigate();
  const { data, isLoading } = useAlerts(deviceId, true);
  const alerts = orderAlerts(data?.alerts ?? []);

  const title = deviceId === undefined
    ? "Active threats across all devices"
    : "Active threats on this device";
  const emptyText = deviceId === undefined
    ? "No active threats detected across your devices."
    : "No active threats detected on this device.";

  return (
    <Card title={title} size="small" style={{ marginBottom: 16 }}>
      {isLoading ? (
        <div style={{ textAlign: "center", padding: 24 }}><Spin /></div>
      ) : (
        <Table<RogueAlert>
          dataSource={alerts}
          rowKey="id"
          size="small"
          pagination={{ pageSize: 5, hideOnSinglePage: true }}
          locale={{
            emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyText} />,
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
              title: "BSSID",
              dataIndex: "bssid",
              key: "bssid",
              render: (b: string) => (b ? <Text code>{b}</Text> : <Text type="secondary">—</Text>),
            },
            {
              title: "When",
              dataIndex: "timestamp",
              key: "timestamp",
              width: 140,
              render: (t: string) => <RelativeTime value={t} />,
            },
          ]}
        />
      )}
    </Card>
  );
};
