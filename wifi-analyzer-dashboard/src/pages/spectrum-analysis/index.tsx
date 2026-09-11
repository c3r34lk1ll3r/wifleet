// [D29] Spectrum analysis / channel utilization page.
// Aggregates per-channel stats from the agent's /api/channels/analysis and
// presents them as:
//   1. ChannelOccupancyChart — bar chart coloured by congestion
//   2. SignalOverlayChart — 2.4GHz parabolic channel overlap view
//   3. ChannelStatsTable — drillable per-channel detail
//
// All data comes from what the sniffer already records in beacon::Station
// (channel, signal, BSS Load IE, beacon/data/management counters, retry rate).
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useGetIdentity } from "@refinedev/core";
import {
  Card,
  Typography,
  Space,
  Button,
  Segmented,
  Select,
  Alert,
  Spin,
  Empty,
  Tag,
  message,
} from "antd";
import {
  BarChartOutlined,
  ReloadOutlined,
  WarningOutlined,
} from "@ant-design/icons";
import {
  fetchChannelAnalysis,
  getHoppingStatus,
  startHopping,
  fetchDeviceInfo,
} from "../../services/apiService";
import { listDevices, DevicePublic } from "../../services/deviceApi";
import { AuthUser } from "../../services/authProvider";
import type {
  ChannelAnalysisResponse,
  ChannelStats,
  SpectrumBand,
} from "../../types/spectrum";
import type { HoppingStatus, WifiInterface } from "../../types/device";
import { SPECTRUM_POLL_INTERVAL_MS } from "./constants";
import { ChannelOccupancyChart } from "./ChannelOccupancyChart";
import { ChannelStatsTable } from "./ChannelStatsTable";
import { SignalOverlayChart } from "./SignalOverlayChart";

const { Title, Text } = Typography;

export const SpectrumAnalysisPage: React.FC = () => {
  const { data: user } = useGetIdentity<AuthUser>();
  const [loading, setLoading] = useState(false);
  const [channels, setChannels] = useState<ChannelStats[]>([]);
  const [totalAps, setTotalAps] = useState(0);
  const [generatedAt, setGeneratedAt] = useState<string | undefined>(undefined);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [band, setBand] = useState<SpectrumBand>('both');
  const [selectedChannel, setSelectedChannel] = useState<number | null>(null);
  // [D29] Hopping state — drives the coverage warning banner. If hopping is
  // off, we're only seeing whichever channel the sniffer is camped on, which
  // makes spectrum analysis misleading.
  const [hoppingStatus, setHoppingStatus] = useState<HoppingStatus | null>(null);
  const [hoppingInterfaces, setHoppingInterfaces] = useState<WifiInterface[]>([]);
  const [startingHop, setStartingHop] = useState(false);
  // Device filter — empty array means "all enabled devices" (fan-out).
  const [devices, setDevices] = useState<DevicePublic[]>([]);
  const [selectedDeviceIds, setSelectedDeviceIds] = useState<number[]>([]);

  // Keep a ref to the latest load so the polling effect can depend only on
  // primitive values (user id) and not restart the interval on every render.
  const loadRef = useRef<() => Promise<void>>(() => Promise.resolve());

  const loadData = useCallback(async (showSpinner: boolean) => {
    if (!user) return;
    if (showSpinner) setLoading(true);
    try {
      const scope = selectedDeviceIds.length > 0 ? selectedDeviceIds : undefined;
      const resp: ChannelAnalysisResponse = await fetchChannelAnalysis(scope);
      setChannels(resp.channels ?? []);
      setTotalAps(resp.total_aps ?? 0);
      setGeneratedAt(resp.generated_at);
      setWarnings(resp._warnings ?? []);
      setError(null);
    } catch (e) {
      const msg = (e as Error).message || "Failed to load channel analysis";
      setError(msg);
      if (showSpinner) message.error(msg);
    } finally {
      if (showSpinner) setLoading(false);
    }
  }, [user, selectedDeviceIds]);

  loadRef.current = () => loadData(false);

  // Pull hopping status + available interfaces on mount and each poll cycle.
  // Swallow failures silently — the coverage banner is a nice-to-have, it
  // shouldn't block the main spectrum data path.
  const refreshHoppingState = useCallback(async () => {
    try {
      const status = await getHoppingStatus();
      setHoppingStatus(status);
    } catch {
      setHoppingStatus(null);
    }
    try {
      const info = await fetchDeviceInfo();
      setHoppingInterfaces((info.interfaces ?? []).filter(
        i => i.supports_monitor || i.mode === 'monitor'
      ));
    } catch {
      setHoppingInterfaces([]);
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    listDevices()
      .then((list) => {
        if (cancelled) return;
        const enabled = list.filter((d) => d.enabled);
        setDevices(enabled);
        setSelectedDeviceIds((prev) => prev.filter((id) => enabled.some((d) => d.id === id)));
      })
      .catch(() => setDevices([]));
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  useEffect(() => {
    if (!user) return;
    loadData(true);
    refreshHoppingState();
    const id = setInterval(() => {
      if (!document.hidden) {
        loadRef.current();
        refreshHoppingState();
      }
    }, SPECTRUM_POLL_INTERVAL_MS);
    return () => clearInterval(id);
  }, [user?.id, loadData, refreshHoppingState]);

  const handleStartHopping = async () => {
    const iface = hoppingInterfaces[0]?.name;
    if (!iface) {
      message.warning('No monitor-mode interface available');
      return;
    }
    const hopBand: '2.4GHz' | '5GHz' | 'all' =
      band === '2.4GHz' ? '2.4GHz' : band === '5GHz' ? '5GHz' : 'all';
    setStartingHop(true);
    try {
      await startHopping({ interface: iface, band: hopBand, dwell_time: 250 });
      message.success(`Channel hopping started on ${iface} (${hopBand})`);
      refreshHoppingState();
    } catch (e) {
      message.error((e as Error).message || 'Failed to start hopping');
    } finally {
      setStartingHop(false);
    }
  };

  // Filter channels by selected band. 2.4GHz ↔ "2.4GHz", 5GHz ↔ "5GHz".
  const visibleChannels = useMemo(() => {
    if (band === 'both') return channels;
    return channels.filter(c => c.band === band);
  }, [channels, band]);

  // Summary counters for the page header.
  const visibleApCount = useMemo(
    () => visibleChannels.reduce((sum, c) => sum + c.ap_count, 0),
    [visibleChannels]
  );

  return (
    <div style={{ padding: 24 }}>
      <Card style={{ marginBottom: 16 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
          <div style={{ minWidth: 0, flex: "1 1 240px" }}>
            <Title level={2} style={{ margin: 0 }}>
              <BarChartOutlined /> Spectrum Analysis
            </Title>
            <Text type="secondary">
              <b>{visibleApCount}</b> APs across <b>{visibleChannels.length}</b> channels
              {band !== 'both' && <> on <b>{band}</b></>}
              {totalAps > visibleApCount && (
                <> (of <b>{totalAps}</b> total)</>
              )}
            </Text>
          </div>
          <Space wrap>
            {devices.length > 1 && (
              <Select
                mode="multiple"
                allowClear
                maxTagCount="responsive"
                placeholder="All devices"
                style={{ minWidth: 220, maxWidth: 360 }}
                value={selectedDeviceIds}
                onChange={setSelectedDeviceIds}
                options={devices.map((d) => ({ label: d.name, value: d.id }))}
                aria-label="Filter spectrum by device"
              />
            )}
            <Segmented
              value={band}
              onChange={(v) => setBand(v as SpectrumBand)}
              options={[
                { label: '2.4 GHz', value: '2.4GHz' },
                { label: '5 GHz', value: '5GHz' },
                { label: 'Both', value: 'both' },
              ]}
            />
            <Button
              type="primary"
              icon={<ReloadOutlined />}
              onClick={() => loadData(true)}
              loading={loading}
              aria-label="Refresh channel analysis"
            >
              Refresh
            </Button>
          </Space>
        </div>
        {(generatedAt || selectedChannel != null) && (
          <Space wrap size={[16, 4]} style={{ marginTop: 12 }}>
            {generatedAt && (
              <Text type="secondary">
                Last updated {new Date(generatedAt).toLocaleTimeString()}
              </Text>
            )}
            {selectedChannel != null && (
              <Tag color="blue" closable onClose={() => setSelectedChannel(null)}>
                Filtering on channel {selectedChannel}
              </Tag>
            )}
          </Space>
        )}
      </Card>

      {/* [D29] Coverage warning — when hopping is off, the sniffer is
          camped on a single channel, so the spectrum view is missing data
          for every other channel. Offer a one-click enable. */}
      {hoppingStatus && !hoppingStatus.is_hopping && (
        <Alert
          type="warning"
          showIcon
          icon={<WarningOutlined />}
          style={{ marginBottom: 16 }}
          message="Channel hopping is off — spectrum view may be incomplete"
          description={
            <Space direction="vertical" size={4}>
              <Text>
                Your sniffer is currently camped on
                {hoppingStatus.current_channel
                  ? <> channel <b>{hoppingStatus.current_channel}</b></>
                  : ' one channel'
                }. APs on other channels will not appear until hopping is enabled.
              </Text>
              <Button
                type="primary"
                size="small"
                loading={startingHop}
                disabled={hoppingInterfaces.length === 0}
                onClick={handleStartHopping}
              >
                Enable hopping{band !== 'both' && ` (${band})`}
              </Button>
            </Space>
          }
        />
      )}

      {/* Device-level warnings from the multi-device proxy (e.g. offline agents) */}
      {warnings.length > 0 && (
        <Alert
          type="warning"
          showIcon
          icon={<WarningOutlined />}
          message="Some devices could not be reached"
          description={
            <ul style={{ marginBottom: 0, paddingLeft: 20 }}>
              {warnings.map((w, i) => <li key={i}>{w}</li>)}
            </ul>
          }
          style={{ marginBottom: 16 }}
        />
      )}

      {error && !loading && (
        <Alert
          type="error"
          showIcon
          message="Failed to load channel analysis"
          description={error}
          style={{ marginBottom: 16 }}
        />
      )}

      {loading && channels.length === 0 ? (
        <div style={{ textAlign: 'center', padding: 60 }}>
          <Spin size="large" />
        </div>
      ) : visibleChannels.length === 0 ? (
        <Card>
          <Empty
            description={
              channels.length === 0
                ? "No channel data yet. Start a scan and enable channel hopping to populate the spectrum."
                : `No APs detected on ${band}. Switch bands or enable hopping to cover this range.`
            }
          />
        </Card>
      ) : (
        <>
          <Card
            title="Channel Occupancy"
            size="small"
            style={{ marginBottom: 16 }}
            extra={<Text type="secondary">Bars coloured by congestion score</Text>}
          >
            <ChannelOccupancyChart
              channels={visibleChannels}
              onSelectChannel={setSelectedChannel}
              selectedChannel={selectedChannel}
            />
          </Card>

          {/* 2.4GHz overlap view — only relevant when viewing 2.4GHz. */}
          {band === '2.4GHz' && (
            <Card
              title="2.4 GHz Channel Overlap"
              size="small"
              style={{ marginBottom: 16 }}
              extra={<Text type="secondary">Overlapping curves share spectrum</Text>}
            >
              <SignalOverlayChart channels={visibleChannels} />
            </Card>
          )}

          <Card title="Per-Channel Detail" size="small" style={{ marginBottom: 16 }}>
            <ChannelStatsTable
              channels={visibleChannels}
              selectedChannel={selectedChannel}
            />
          </Card>
        </>
      )}
    </div>
  );
};

export default SpectrumAnalysisPage;
