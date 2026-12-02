// [D29] Bar chart of AP count per channel, with each bar coloured by its
// congestion score. Clicking a bar asks the parent to filter the detail
// table to that channel.
import React from "react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Cell,
  LabelList,
} from "recharts";
import { Typography, Space, Tag, theme } from "antd";
import type { ChannelStats } from "../../types/spectrum";
import { congestionTone, congestionLabel } from "./constants";
import { toneTagColor, useSemanticColors } from "../../theme/semantic";

const { Text } = Typography;

interface Props {
  channels: ChannelStats[];
  onSelectChannel: (channel: number | null) => void;
  selectedChannel: number | null;
}

// Custom tooltip: shows the full ChannelStats for the hovered bar.
const ChannelTooltip: React.FC<any> = ({ active, payload }) => {
  const { token } = theme.useToken();
  if (!active || !payload?.length) return null;
  const c: ChannelStats = payload[0].payload;
  return (
    <div
      style={{
        background: token.colorBgElevated,
        border: `1px solid ${token.colorBorder}`,
        borderRadius: 4,
        padding: 10,
        minWidth: 220,
        boxShadow: token.boxShadowSecondary,
      }}
    >
      <Space orientation="vertical" size={2} style={{ width: '100%' }}>
        <Text strong>Channel {c.channel} ({c.frequency} MHz)</Text>
        <Text type="secondary" style={{ fontSize: 11 }}>{c.band}</Text>
        <div>
          <Tag color={toneTagColor(congestionTone(c.congestion_score))} style={{ marginRight: 4 }}>
            {congestionLabel(c.congestion_score)} · {c.congestion_score.toFixed(0)}
          </Tag>
        </div>
        <Text style={{ fontSize: 12 }}>APs: <b>{c.ap_count}</b>{c.hidden_ap_count > 0 && <> ({c.hidden_ap_count} hidden)</>}</Text>
        <Text style={{ fontSize: 12 }}>Signal: <b>{c.avg_signal.toFixed(0)} dBm</b> (max {c.max_signal})</Text>
        <Text style={{ fontSize: 12 }}>Utilization: <b>{c.avg_utilization.toFixed(1)}%</b></Text>
        <Text style={{ fontSize: 12 }}>Retry rate: <b>{(c.avg_retry_rate * 100).toFixed(1)}%</b></Text>
        {c.overlapping_channels.length > 0 && (
          <Text style={{ fontSize: 11 }} type="secondary">
            Overlaps {c.overlapping_channels.length} adjacent channels
          </Text>
        )}
      </Space>
    </div>
  );
};

export const ChannelOccupancyChart: React.FC<Props> = ({
  channels,
  onSelectChannel,
  selectedChannel,
}) => {
  const sc = useSemanticColors();
  // Recharts categoric axis wants sorted channel numbers, and an explicit
  // data array keeps tooltip payloads stable.
  const data = [...channels].sort((a, b) => a.channel - b.channel);
  const maxApCount = Math.max(1, ...data.map(c => c.ap_count));

  const handleBarClick = (entry: any) => {
    const ch = entry?.channel;
    if (typeof ch !== 'number') return;
    onSelectChannel(selectedChannel === ch ? null : ch);
  };

  return (
    <ResponsiveContainer width="100%" height={320}>
      <BarChart
        data={data}
        margin={{ top: 20, right: 16, left: 0, bottom: 8 }}
      >
        <CartesianGrid strokeDasharray="3 3" vertical={false} />
        <XAxis
          dataKey="channel"
          tick={{ fontSize: 11 }}
          label={{ value: 'Channel', position: 'insideBottom', offset: -2, fontSize: 11 }}
        />
        <YAxis
          allowDecimals={false}
          domain={[0, Math.ceil(maxApCount * 1.1)]}
          tick={{ fontSize: 11 }}
          label={{ value: 'APs', angle: -90, position: 'insideLeft', fontSize: 11 }}
        />
        <Tooltip content={<ChannelTooltip />} cursor={{ fill: sc.token.colorFillTertiary }} />
        <Bar dataKey="ap_count" onClick={handleBarClick} cursor="pointer">
          <LabelList
            dataKey="ap_count"
            position="top"
            style={{ fontSize: 10, fill: sc.token.colorTextSecondary }}
          />
          {data.map((entry) => {
            const isSelected = selectedChannel === entry.channel;
            return (
              <Cell
                key={`cell-${entry.channel}`}
                fill={sc.tone(congestionTone(entry.congestion_score))}
                stroke={isSelected ? sc.token.colorText : undefined}
                strokeWidth={isSelected ? 2 : 0}
                opacity={selectedChannel != null && !isSelected ? 0.45 : 1}
              />
            );
          })}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
};
