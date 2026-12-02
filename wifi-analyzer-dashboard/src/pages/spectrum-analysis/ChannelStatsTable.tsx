// [D29] Per-channel detail table. Each row shows one channel; expanding a
// row reveals the individual APs on that channel, fetched once from
// /api/access-points and joined in memory. Clicking an AP navigates to its
// detail page, matching the rest of the dashboard.
import React, { useEffect, useMemo, useState } from "react";
import { Table, Tag, Typography, Space, Progress, Tooltip } from "antd";
import { useNavigate } from "react-router-dom";
import type { ColumnsType } from "antd/es/table";
import type { ChannelStats, BandwidthMix, SecurityMix } from "../../types/spectrum";
import type { AccessPoint, AccessPointsResponse } from "../../types/accessPoint";
import { fetchAccessPoints } from "../../services/apiService";
import { congestionTone, congestionLabel } from "./constants";
import { toneTagColor } from "../../theme/semantic";
import { getSignalColor } from "../../utils/formatters";

const { Text } = Typography;

interface Props {
  channels: ChannelStats[];
  selectedChannel: number | null;
}

// Format the bandwidth mix as a compact string ("20×3 · 40×2").
function formatBandwidthMix(mix: BandwidthMix): string {
  const parts: string[] = [];
  if (mix.bw20) parts.push(`20×${mix.bw20}`);
  if (mix.bw40) parts.push(`40×${mix.bw40}`);
  if (mix.bw80) parts.push(`80×${mix.bw80}`);
  if (mix.bw160) parts.push(`160×${mix.bw160}`);
  return parts.join(' · ') || '—';
}

// Format the security mix as a stack of short tags, colour-coded.
function SecurityMixTags({ mix }: { mix: SecurityMix }) {
  const entries: Array<[string, number, string]> = [
    ['Open', mix.open, 'red'],
    ['WEP', mix.wep, 'volcano'],
    ['WPA', mix.wpa, 'orange'],
    ['WPA2', mix.wpa2, 'gold'],
    ['WPA3', mix.wpa3, 'green'],
    ['Ent', mix.wpa_enterprise, 'blue'],
    ['Other', mix.other, 'default'],
  ];
  return (
    <Space size={2} wrap>
      {entries
        .filter(([, n]) => n > 0)
        .map(([label, n, colour]) => (
          <Tag key={label} color={colour} style={{ margin: 0, fontSize: 10 }}>
            {label} {n}
          </Tag>
        ))}
    </Space>
  );
}

export const ChannelStatsTable: React.FC<Props> = ({ channels, selectedChannel }) => {
  const navigate = useNavigate();
  const [allAps, setAllAps] = useState<AccessPoint[]>([]);

  // Fetch the AP list once; the spectrum polling cycle will keep aggregate
  // counters fresh via /channels/analysis, but the expanded row needs the
  // individual BSSIDs, which only /api/access-points provides.
  useEffect(() => {
    let cancelled = false;
    fetchAccessPoints()
      .then((resp: AccessPointsResponse) => {
        if (!cancelled) setAllAps(resp.access_points ?? []);
      })
      .catch(() => {
        if (!cancelled) setAllAps([]);
      });
    return () => { cancelled = true; };
  }, []);

  // Index APs by channel for O(1) lookup on expand.
  const apsByChannel = useMemo(() => {
    const m = new Map<number, AccessPoint[]>();
    for (const ap of allAps) {
      const list = m.get(ap.channel) ?? [];
      list.push(ap);
      m.set(ap.channel, list);
    }
    return m;
  }, [allAps]);

  // Drive the visible rows from the filter (if any).
  const visibleRows = useMemo(() => {
    if (selectedChannel == null) return channels;
    return channels.filter(c => c.channel === selectedChannel);
  }, [channels, selectedChannel]);

  const columns: ColumnsType<ChannelStats> = [
    {
      title: 'Channel',
      dataIndex: 'channel',
      key: 'channel',
      width: 90,
      sorter: (a, b) => a.channel - b.channel,
      render: (ch: number, row) => (
        <Space size={4}>
          <Text strong>{ch}</Text>
          <Text type="secondary" style={{ fontSize: 10 }}>{row.frequency}MHz</Text>
        </Space>
      ),
    },
    {
      title: 'Band',
      dataIndex: 'band',
      key: 'band',
      width: 80,
      filters: [
        { text: '2.4GHz', value: '2.4GHz' },
        { text: '5GHz', value: '5GHz' },
      ],
      onFilter: (v, row) => row.band === v,
      render: (band: string) => (
        <Tag color={band === '5GHz' ? 'purple' : 'cyan'}>{band}</Tag>
      ),
    },
    {
      title: 'APs',
      dataIndex: 'ap_count',
      key: 'ap_count',
      width: 70,
      sorter: (a, b) => a.ap_count - b.ap_count,
      render: (n: number, row) => (
        <Space size={4}>
          <Text strong>{n}</Text>
          {row.hidden_ap_count > 0 && (
            <Tooltip title={`${row.hidden_ap_count} hidden SSIDs`}>
              <Tag color="default" style={{ margin: 0, fontSize: 10 }}>
                +{row.hidden_ap_count} hidden
              </Tag>
            </Tooltip>
          )}
        </Space>
      ),
    },
    {
      title: 'Avg RSSI',
      dataIndex: 'avg_signal',
      key: 'avg_signal',
      width: 110,
      sorter: (a, b) => a.avg_signal - b.avg_signal,
      render: (v: number, row) => (
        <Tooltip title={`Min ${row.min_signal} · Max ${row.max_signal} dBm`}>
          <Text style={{ color: getSignalColor(v) }}>
            {v.toFixed(0)} dBm
          </Text>
        </Tooltip>
      ),
    },
    {
      title: 'Utilization',
      dataIndex: 'avg_utilization',
      key: 'avg_utilization',
      width: 140,
      sorter: (a, b) => a.avg_utilization - b.avg_utilization,
      render: (v: number) => (
        <Progress
          percent={Math.min(100, Math.round(v))}
          size="small"
          status={v > 70 ? 'exception' : v > 40 ? 'active' : 'success'}
        />
      ),
    },
    {
      title: 'Retry %',
      dataIndex: 'avg_retry_rate',
      key: 'avg_retry_rate',
      width: 90,
      sorter: (a, b) => a.avg_retry_rate - b.avg_retry_rate,
      render: (v: number) => <Text>{(v * 100).toFixed(1)}%</Text>,
    },
    {
      title: 'Congestion',
      dataIndex: 'congestion_score',
      key: 'congestion_score',
      width: 130,
      sorter: (a, b) => a.congestion_score - b.congestion_score,
      defaultSortOrder: 'descend',
      render: (v: number) => (
        <Tag color={toneTagColor(congestionTone(v))}>
          {congestionLabel(v)} · {v.toFixed(0)}
        </Tag>
      ),
    },
    {
      title: 'Security',
      dataIndex: 'security_mix',
      key: 'security_mix',
      render: (mix: SecurityMix) => <SecurityMixTags mix={mix} />,
    },
    {
      title: 'Bandwidth',
      dataIndex: 'bandwidth_mix',
      key: 'bandwidth_mix',
      width: 140,
      render: (mix: BandwidthMix) => (
        <Text type="secondary" style={{ fontSize: 11 }}>{formatBandwidthMix(mix)}</Text>
      ),
    },
  ];

  // Nested table rendered when a channel row is expanded.
  const renderExpandedAps = (row: ChannelStats) => {
    const aps = apsByChannel.get(row.channel) ?? [];
    if (aps.length === 0) {
      return <Text type="secondary">No AP details available for this channel.</Text>;
    }
    return (
      <Table<AccessPoint>
        dataSource={aps}
        rowKey="bssid"
        size="small"
        pagination={false}
        columns={[
          {
            title: 'SSID',
            dataIndex: 'ssid',
            key: 'ssid',
            render: (v: string, ap) => (
              <Text strong>{v || <Text type="secondary">&lt;hidden&gt;</Text>}{ap.ssid_hidden && <Tag color="default" style={{ marginLeft: 4, fontSize: 10 }}>hidden</Tag>}</Text>
            ),
          },
          {
            title: 'BSSID',
            dataIndex: 'bssid',
            key: 'bssid',
            render: (v: string) => <Text code copyable={{ text: v }}>{v}</Text>,
          },
          {
            title: 'Security',
            dataIndex: 'security',
            key: 'security',
            render: (v: string) => <Tag color="blue">{v || 'Open'}</Tag>,
          },
          {
            title: 'Signal',
            dataIndex: 'signal_strength',
            key: 'signal_strength',
            width: 100,
            sorter: (a, b) => a.signal_strength - b.signal_strength,
            render: (v: number) => <Text style={{ color: getSignalColor(v) }}>{v} dBm</Text>,
          },
          {
            title: 'Bandwidth',
            dataIndex: 'bandwidth',
            key: 'bandwidth',
            width: 90,
          },
          {
            title: '',
            key: 'action',
            width: 120,
            render: (_: any, ap) => (
              <a onClick={() => navigate(`/access-points/${encodeURIComponent(ap.bssid)}`)}>
                Details →
              </a>
            ),
          },
        ]}
      />
    );
  };

  return (
    <Table<ChannelStats>
      dataSource={visibleRows}
      rowKey="channel"
      columns={columns}
      size="small"
      pagination={{ pageSize: 20, hideOnSinglePage: true }}
      expandable={{
        expandedRowRender: renderExpandedAps,
        rowExpandable: (row) => row.ap_count > 0,
      }}
    />
  );
};
