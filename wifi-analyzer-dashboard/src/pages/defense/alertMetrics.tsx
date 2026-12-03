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
  Tooltip,
  Divider,
} from "antd";
import dayjs from "dayjs";
import relativeTime from "dayjs/plugin/relativeTime";

dayjs.extend(relativeTime);

import { useSemanticColors, type SemanticColors } from "../../theme/semantic";

// [M1] "Attack Metrics" card body for each alert type (split out of
// alertDetail.tsx): flood counters, before / after comparisons, key-value pairs.

const { Text } = Typography;

export const AlertMetrics: React.FC<{
  alertType: string;
  extra: Record<string, any>;
  typeInfo?: { extraFieldLabels: Record<string, string> };
}> = ({ alertType, extra, typeInfo }) => {
  const sc = useSemanticColors();
  return <>{renderMetrics(alertType, extra, sc, typeInfo)}</>;
};

// --- Helper: check if a value looks like a MAC address ---
function isMacAddress(value: any): boolean {
  return typeof value === "string" && /^([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$/.test(value);
}

// --- Helper: check if a value is numeric (for Statistic) ---
function isNumericValue(value: any): boolean {
  return typeof value === "number" || (typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value));
}

// --- Helper: format a non-numeric metric value ---
function formatMetricValue(_key: string, value: any): React.ReactNode {
  if (value === null || value === undefined || value === "null") {
    return <Text type="secondary">Unknown</Text>;
  }
  if (isMacAddress(value)) {
    return <Text code style={{ fontSize: 14 }}>{value}</Text>;
  }
  if (typeof value === "string" && value.length > 30) {
    return (
      <Tooltip title={value}>
        <Text style={{ fontSize: 13, wordBreak: "break-word" }}>{value}</Text>
      </Tooltip>
    );
  }
  return <Text style={{ fontSize: 14 }}>{String(value)}</Text>;
}

// --- Metric rendering helper ---
function renderMetrics(
  alertType: string,
  extra: Record<string, any>,
  sc: SemanticColors,
  typeInfo?: { extraFieldLabels: Record<string, string> }
) {
  const labels = typeInfo?.extraFieldLabels || {};

  // Flood attacks: show stats in a grid
  const isFlood = [
    "deauth_flood",
    "auth_flood",
    "beacon_flood",
    "probe_flood",
    "assoc_flood",
    "disassoc_flood",
    "rts_cts_abuse",
    "probe_resp_flood",
    "wps_bruteforce",
    "pmkid_attack",
    "client_targeted_deauth",
    "null_probe_resp",
    "hidden_ssid_enum",
  ].includes(alertType);

  // Impersonation: show comparison
  const isComparison = [
    "downgrade_attack",
    "suspicious_channel",
    "signal_anomaly",
  ].includes(alertType);

  if (isComparison && alertType === "signal_anomaly") {
    return (
      <Row gutter={16}>
        <Col span={6}>
          <Statistic
            title="Current RSSI"
            value={extra.current_rssi}
            suffix="dBm"
            styles={{
              content: {
                color:
                  Math.abs(extra.deviation_dbm) >= 15 ? sc.tone("critical") : undefined,
              },
            }}
          />
        </Col>
        <Col span={6}>
          <Statistic
            title="Baseline (Median)"
            value={extra.median_rssi}
            suffix="dBm"
          />
        </Col>
        <Col span={6}>
          <Statistic
            title="Deviation"
            value={extra.deviation_dbm}
            suffix="dBm"
            styles={{ content: { color: sc.tone("critical") } }}
          />
        </Col>
        <Col span={6}>
          <Statistic
            title="Consecutive Anomalies"
            value={extra.consecutive_count}
          />
        </Col>
      </Row>
    );
  }

  if (isComparison && alertType === "downgrade_attack") {
    return (
      <Row gutter={16}>
        <Col span={12}>
          <Card
            size="small"
            style={{
              background: sc.toneBg("good"),
              borderColor: sc.toneBorder("good"),
              textAlign: "center",
            }}
          >
            <Text type="secondary" style={{ fontSize: 11 }}>
              Expected
            </Text>
            <div style={{ fontSize: 18, fontWeight: 600, color: sc.token.colorSuccessText }}>
              {extra.expected_security}
            </div>
          </Card>
        </Col>
        <Col span={12}>
          <Card
            size="small"
            style={{
              background: sc.toneBg("critical"),
              borderColor: sc.toneBorder("critical"),
              textAlign: "center",
            }}
          >
            <Text type="secondary" style={{ fontSize: 11 }}>
              Observed
            </Text>
            <div style={{ fontSize: 18, fontWeight: 600, color: sc.token.colorErrorText }}>
              {extra.observed_security}
            </div>
          </Card>
        </Col>
      </Row>
    );
  }

  if (isComparison && alertType === "suspicious_channel") {
    return (
      <Row gutter={16}>
        <Col span={8}>
          <Card
            size="small"
            style={{
              background: sc.toneBg("good"),
              borderColor: sc.toneBorder("good"),
              textAlign: "center",
            }}
          >
            <Text type="secondary" style={{ fontSize: 11 }}>
              Expected Channel
            </Text>
            <div style={{ fontSize: 24, fontWeight: 600, color: sc.token.colorSuccessText }}>
              {extra.expected_channel}
            </div>
          </Card>
        </Col>
        <Col span={8}>
          <Card
            size="small"
            style={{
              background: sc.toneBg("critical"),
              borderColor: sc.toneBorder("critical"),
              textAlign: "center",
            }}
          >
            <Text type="secondary" style={{ fontSize: 11 }}>
              Observed Channel
            </Text>
            <div style={{ fontSize: 24, fontWeight: 600, color: sc.token.colorErrorText }}>
              {extra.observed_channel}
            </div>
          </Card>
        </Col>
        <Col span={8}>
          <div>
            <Text type="secondary" style={{ fontSize: 12 }}>Vendor</Text>
            <div style={{ fontSize: 14, fontWeight: 500, marginTop: 4 }}>
              {extra.vendor || "Unknown"}
            </div>
          </div>
        </Col>
      </Row>
    );
  }

  if (isFlood) {
    // Separate numeric fields (use Statistic) from non-numeric (use styled text)
    const scalarFields = Object.entries(extra).filter(
      ([k]) => !Array.isArray(extra[k]) && typeof extra[k] !== "object"
    );
    const numericFields = scalarFields.filter(([, v]) => isNumericValue(v));
    const textFields = scalarFields.filter(([, v]) => !isNumericValue(v));

    return (
      <>
        {/* Numeric metrics as Statistic cards */}
        {numericFields.length > 0 && (
          <Row gutter={[16, 16]}>
            {numericFields.map(([key, value]) => (
              <Col xs={12} sm={8} md={6} key={key}>
                <Statistic
                  title={labels[key] || key.replace(/_/g, " ")}
                  value={value}
                  styles={{
                    content:
                      key.includes("count") || key.includes("attempt")
                        ? { color: sc.tone("critical") }
                        : undefined,
                  }}
                  suffix={key === "window_secs" ? "s" : undefined}
                />
              </Col>
            ))}
          </Row>
        )}
        {/* Text fields (MACs, reason codes, etc.) as labeled values */}
        {textFields.length > 0 && (
          <>
            {numericFields.length > 0 && <Divider style={{ margin: "12px 0" }} />}
            <Descriptions column={{ xs: 1, sm: 2 }} size="small" bordered
              items={textFields.map(([key, value]) => ({ key, label: labels[key] || key.replace(/_/g, " "), children: formatMetricValue(key, value) }))}
            />
          </>
        )}
        {/* Show arrays below */}
        {Object.entries(extra)
          .filter(([, v]) => Array.isArray(v))
          .map(([key, value]) => (
            <div key={key} style={{ marginTop: 12 }}>
              <Text type="secondary" style={{ fontSize: 12 }}>
                {labels[key] || key.replace(/_/g, " ")}
              </Text>
              <div style={{ marginTop: 4 }}>
                {(value as string[]).map((item: string, i: number) => (
                  <Tag key={i} style={{ marginBottom: 4 }}>
                    {item}
                  </Tag>
                ))}
              </div>
            </div>
          ))}
      </>
    );
  }

  // Evil twin / karma / ssid_spoofing / generic: show key-value pairs
  return (
    <Descriptions
      column={{ xs: 1, sm: 2 }}
      size="small"
      bordered
      items={Object.entries(extra)
        .filter(([, value]) => value !== null && value !== undefined && value !== "null")
        .map(([key, value]) => ({
          key,
          label: labels[key] || key.replace(/_/g, " "),
          span: Array.isArray(value) ? 2 : 1,
          children: Array.isArray(value) ? (
            <Space wrap size={4}>
              {(value as string[]).map((item: string, i: number) => (
                <Tag key={i}>{item}</Tag>
              ))}
            </Space>
          ) : isMacAddress(value) || (typeof value === "string" && value.includes(":")) ? (
            <Text code>{value}</Text>
          ) : (
            String(value)
          ),
        }))}
    />
  );
}
