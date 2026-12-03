import React, { useMemo, useState } from "react";
import {
  Card,
  Typography,
  Button,
  Space,
  Tag,
  Statistic,
  Row,
  Col,
} from "antd";
import {
  ReloadOutlined,
  RadarChartOutlined,
  UserOutlined,
  SearchOutlined
} from "@ant-design/icons";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { Probe } from "../../types/probe";
import { NO_PROBES, useProbes, useQueryErrorToast } from "../../hooks/queries";
import { useDeviceScope } from "../../contexts/DeviceScopeContext";
import { DataTable, type ChipFilter } from "../../components/DataTable";
import { BandTag, MacCell, SignalCell } from "../../components/cells";
import { RelativeTime } from "../../components/RelativeTime";
import { BAND_LABEL, bandOf, type Band } from "../../utils/formatters";
import { DevicesTag, rowDevices } from "../../components/DeviceScope";

const { Text } = Typography;


import { useSemanticColors } from "../../theme/semantic";
import { PageContainer, PageHeader } from "../../components/layout/PageContainer";
import { offlineEmptyText, useScopeHealth } from "../../components/DeviceHealth";

export const ProbesPage: React.FC = () => {
  const sc = useSemanticColors();
  // [U1] Global device scope (header).
  const { deviceId: selectedDeviceId, scope, loading: devicesLoading, deviceName } = useDeviceScope();
  // [F5] Shared query. The agent sends no event for probes, so this page
  // refreshes on Refresh (and on focus / remount once the data is stale).
  const probesQuery = useProbes(selectedDeviceId, { enabled: !devicesLoading });
  // [T2] A new scope or a Refresh click shows every current row (no "+N new").
  const [refreshNonce, setRefreshNonce] = useState(0);
  const scopeKey = selectedDeviceId ?? "all";
  const probes = probesQuery.data ?? NO_PROBES;
  useQueryErrorToast(probesQuery, "Failed to load probes");

  // Top 8 SSIDs by probe count.
  const ssidDistribution = useMemo(() => {
    const ssidMap = new Map<string, number>();
    probes.forEach((probe) => {
      const ssid = probe.ssid || "(Broadcast)";
      ssidMap.set(ssid, (ssidMap.get(ssid) || 0) + 1);
    });
    return Array.from(ssidMap.entries())
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 8);
  }, [probes]);

  // [T1] Filter chips (synced to the URL by DataTable).
  const genOf = (p: Probe) => (p.vht_capabilities ? "vht" : p.ht_capabilities ? "ht" : "legacy");
  const filters = useMemo<ChipFilter<Probe>[]>(() => {
    const bands = (["2.4", "5", "6"] as Band[]).filter((b) => probes.some((p) => bandOf(p.frequency) === b));
    return [
      {
        key: "kind",
        label: "Probe",
        options: [{ value: "directed", label: "Directed (names a network)" }, { value: "broadcast", label: "Broadcast" }],
        match: (p, v) => (v === "broadcast" ? !p.ssid : !!p.ssid),
      },
      { key: "band", label: "Band", options: bands.map((b) => ({ value: b, label: BAND_LABEL[b] })), match: (p, v) => bandOf(p.frequency) === v },
      {
        key: "gen",
        label: "Wi-Fi",
        options: [{ value: "vht", label: "802.11ac" }, { value: "ht", label: "802.11n" }, { value: "legacy", label: "Legacy a/b/g" }],
        match: (p, v) => genOf(p) === v,
      },
    ];
  }, [probes]);

  const ssidFilters = useMemo(
    () => [...new Set(probes.map(p => p.ssid || "(Broadcast)"))].map(ssid => ({
      text: ssid,
      value: ssid === "(Broadcast)" ? "" : ssid,
    })),
    [probes]
  );

  const probeColumns = [
    {
      // [T3] Consistent cells: MAC + vendor + copy, signal bars, band, relative time.
      title: "Client",
      dataIndex: "client_mac",
      key: "client_mac",
      width: 220,
      render: (mac: string) => <MacCell mac={mac} />,
    },
    {
      title: "Target SSID",
      dataIndex: "ssid",
      key: "ssid",
      render: (text: string) => (
        <Space>
          <SearchOutlined />
          {text ? <strong>{text}</strong> : <Text type="secondary">(Broadcast)</Text>}
        </Space>
      ),
      filters: ssidFilters,
      onFilter: (value: any, record: Probe) => 
        value === "" ? !record.ssid : record.ssid === value,
    },
    {
      title: "Signal",
      dataIndex: "signal_strength",
      key: "signal_strength",
      render: (signal: number) => <SignalCell dbm={signal} />,
      sorter: (a: Probe, b: Probe) => b.signal_strength - a.signal_strength,
    },
    {
      title: "Band",
      dataIndex: "frequency",
      key: "band",
      render: (freq: number) => <BandTag mhz={freq} />,
      sorter: (a: Probe, b: Probe) => a.frequency - b.frequency,
    },
    {
      title: "WiFi Gen",
      key: "wifi_gen",
      render: (_: any, record: Probe) => {
        if (record.vht_capabilities) return <Tag color="purple">802.11ac</Tag>;
        if (record.ht_capabilities) return <Tag color="blue">802.11n</Tag>;
        return <Tag>802.11a/b/g</Tag>;
      },
    },
    {
      title: "Rates",
      key: "supported_rates",
      render: (_: any, record: Probe) => {
        const rates = record.supported_rates ?? [];
        if (rates.length === 0) return <Text type="secondary">—</Text>;
        const maxRate = Math.max(...rates);
        return <Text type="secondary">{maxRate} Mbps</Text>;
      },
    },
    {
      title: "Sequence",
      dataIndex: "sequence_number",
      key: "sequence_number",
      render: (seq: number) => <Text type="secondary">{seq}</Text>,
    },
    {
      title: "Time",
      dataIndex: "timestamp",
      key: "timestamp",
      render: (timestamp: string) => <RelativeTime value={timestamp} />,
      defaultSortOrder: "descend" as const,
      sorter: (a: Probe, b: Probe) =>
        new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
    },
    // [U1] Which sensors heard the probe — only meaningful when merging devices.
    ...(scope === "all"
      ? [{
          title: "Devices",
          key: "devices",
          render: (_: unknown, record: Probe) => <DevicesTag ids={rowDevices(record)} />,
        }]
      : []),
  ];

  const uniqueClients = new Set(probes.map(p => p.client_mac)).size;
  const broadcastProbes = probes.filter(p => !p.ssid).length;
  const avgSignal = probes.length > 0 
    ? Math.round(probes.reduce((sum, p) => sum + p.signal_strength, 0) / probes.length)
    : 0;

  // [U2] Say why the table is empty: offline device(s), a filter, or nothing yet.
  const health = useScopeHealth();
  const emptyText =
    offlineEmptyText(health, "probe requests") ??
    "No probe requests captured yet.";

  return (
    <PageContainer>
        <PageHeader
          icon={<RadarChartOutlined />}
          title="Probe Requests Detected"
          subtitle="Monitoring client device probe requests searching for networks"
          extra={<>
              <Button
                type="primary"
                icon={<ReloadOutlined />}
                onClick={() => { setRefreshNonce((n) => n + 1); void probesQuery.refetch(); }}
                loading={probesQuery.isFetching}
              >
                Refresh
              </Button>
          </>}
        >
          <Row gutter={16}>
            <Col span={6}>
              <Card>
                <Statistic
                  title="Total Probes"
                  value={probes.length}
                  prefix={<RadarChartOutlined />}
                />
              </Card>
            </Col>
            <Col span={6}>
              <Card>
                <Statistic
                  title="Unique Clients"
                  value={uniqueClients}
                  prefix={<UserOutlined />}
                />
              </Card>
            </Col>
            <Col span={6}>
              <Card>
                <Statistic
                  title="Broadcast Probes"
                  value={broadcastProbes}
                  suffix={`/ ${probes.length}`}
                />
              </Card>
            </Col>
            <Col span={6}>
              <Card>
                <Statistic
                  title="Avg Signal"
                  value={avgSignal}
                  suffix="dBm"
                  styles={{ content: { color: sc.signal(avgSignal) } }}
                />
              </Card>
            </Col>
          </Row>
        </PageHeader>

        <Card title="All Probe Requests">
          <DataTable<Probe>
            id="probes"
            noun="probe requests"
            rows={probes}
            rowKey={(record) => `${record.client_mac}-${record.timestamp}-${record.sequence_number}`}
            columns={probeColumns}
            loading={probesQuery.isPending}
          live
          liveResetKey={`${scopeKey}:${refreshNonce}`}
            emptyText={emptyText}
            search={{ placeholder: "Search client MAC or SSID", text: (p) => `${p.client_mac} ${p.ssid ?? ""}` }}
            filters={filters}
            exportRow={(p) => ({
              client_mac: p.client_mac,
              ssid: p.ssid || "",
              broadcast: !p.ssid,
              signal_dbm: p.signal_strength,
              frequency_mhz: p.frequency,
              wifi: genOf(p),
              max_rate_mbps: p.supported_rates?.length ? Math.max(...p.supported_rates) : undefined,
              timestamp: p.timestamp,
              devices: rowDevices(p).map(deviceName),
            })}
            scrollX={1000}
            mobileRow={(p) => ({
              title: p.ssid || <Text type="secondary">(Broadcast)</Text>,
              subtitle: <Text code style={{ fontSize: 12 }}>{p.client_mac}</Text>,
              tags: <>
                <BandTag mhz={p.frequency} />
                <Tag style={{ margin: 0 }}><RelativeTime value={p.timestamp} /></Tag>
                {scope === "all" && <DevicesTag ids={rowDevices(p)} />}
              </>,
              signal: p.signal_strength,
            })}
          />
        </Card>

        {ssidDistribution.length > 0 && (
          // [F2] One chart: the pie that used to sit beside it repeated this
          // data with cycled colours and percentages of the top 8 only.
          <Row gutter={16}>
            <Col span={24}>
              <Card title="Most Searched Networks (top 8 SSIDs)">
                <ResponsiveContainer width="100%" height={300}>
                  <BarChart data={ssidDistribution}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis 
                      dataKey="name" 
                      angle={-45}
                      textAnchor="end"
                      height={100}
                    />
                    <YAxis allowDecimals={false} />
                    <Tooltip cursor={{ fill: sc.token.colorFillTertiary }} />
                    <Bar
                      dataKey="value"
                      fill={sc.token.colorPrimary}
                      name="Probe Requests"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={48}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </Card>
            </Col>
          </Row>
        )}
    </PageContainer>
  );
};
