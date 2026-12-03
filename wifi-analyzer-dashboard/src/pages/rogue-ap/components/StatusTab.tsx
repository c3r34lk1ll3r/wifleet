// [B4] Extracted from rogue-ap/index.tsx
import React, { useState, useMemo } from "react";
import {
  Card, Typography, Row, Col, Statistic, Descriptions, Tag, Space, Button,
  Spin, Empty, Popconfirm, Timeline, Alert, Select,
} from "antd";
import {
  CheckCircleOutlined, CloseCircleOutlined, WifiOutlined, UserOutlined,
  FileTextOutlined, DeleteOutlined, HistoryOutlined, FilterOutlined,
} from "@ant-design/icons";
import { clearEventLog } from "../../../services/attackApi";
import { message } from "antd";
import type { StatusTabProps } from "./types";
import dayjs from "dayjs";
import { EVENT_LOG_DISPLAY_LIMIT } from "../constants";
// [C5]
import { RogueApEmptyState } from "./RogueApEmptyState";
import { useSemanticColors } from "../../../theme/semantic";

const { Text } = Typography;

export const StatusTab: React.FC<StatusTabProps> = ({
  selectedInterface, selectedDeviceId, manaStatusLoading, manaStatus,
  eventLog, eventTypeColor, handleEnableAp, handleDisableAp, handleStopAp, onNavigateToConfig,
}) => {
  const sc = useSemanticColors();
  // [D10] Event log type filter — local state so filtering doesn't cause
  // parent re-renders or fight with the polling refresh cycle.
  const [eventTypeFilter, setEventTypeFilter] = useState<string[]>([]);

  // Derive the list of event types that actually appear in the log for the filter chips
  const availableEventTypes = useMemo(() => {
    const set = new Set<string>();
    eventLog.forEach(e => set.add(e.event_type));
    return Array.from(set).sort();
  }, [eventLog]);

  const filteredEventLog = useMemo(() => (
    eventTypeFilter.length === 0
      ? eventLog
      : eventLog.filter(e => eventTypeFilter.includes(e.event_type))
  ), [eventLog, eventTypeFilter]);

  // [D8] When the AP is not currently running but we have historical data,
  // surface a clear "last session" summary so the Status tab isn't silently
  // showing stale numbers that look like live state.
  const hasHistoricalData = !!manaStatus && !manaStatus.running && (
    (manaStatus.historical_clients?.length ?? 0) > 0 ||
    (manaStatus.captured_data?.handshakes_captured ?? 0) > 0 ||
    (manaStatus.captured_data?.credentials_captured ?? 0) > 0 ||
    eventLog.length > 0
  );
  const lastEventTime = eventLog.length > 0 ? eventLog[eventLog.length - 1].timestamp : undefined;

  return (
  <>
    {!selectedInterface ? (
      // [C5] WiFi-themed empty state with a jump-to-config link
      <RogueApEmptyState
        title="No interface selected"
        description="Pick an interface in the Configuration tab, then start a Rogue AP to see live status here."
        onNavigateToConfig={onNavigateToConfig}
      />
    ) : manaStatusLoading && !manaStatus ? (
      <div style={{ textAlign: 'center', padding: 40 }}><Spin size="large" /></div>
    ) : manaStatus ? (
      <>
        {/* [D8] Historical session summary — rendered at the top when the AP
            isn't running but we have prior data, so operators can tell at a
            glance that they're looking at last-session results, not live. */}
        {hasHistoricalData && (
          <Alert
            type="info"
            showIcon
            icon={<HistoryOutlined />}
            style={{ marginBottom: 16 }}
            title={`Last session on ${manaStatus.interface || selectedInterface}`}
            description={
              <Space wrap size={[12, 4]}>
                <span><b>{manaStatus.historical_clients?.length ?? 0}</b> historical clients</span>
                <span><b>{manaStatus.captured_data?.handshakes_captured ?? 0}</b> handshakes</span>
                <span><b>{manaStatus.captured_data?.credentials_captured ?? 0}</b> credentials</span>
                <span><b>{manaStatus.captured_data?.probed_ssids?.length ?? 0}</b> probed SSIDs</span>
                {lastEventTime && (
                  <span>last event at <Text code>{dayjs(lastEventTime).format('HH:mm:ss')}</Text></span>
                )}
              </Space>
            }
          />
        )}

        {/* Overview Cards — [C2] responsive column spans so they stack cleanly on mobile */}
        <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
          <Col xs={12} sm={12} md={6}>
            <Card size="small">
              <Statistic title="State"
                value={manaStatus.running ? (manaStatus.state || 'ENABLED') : 'STOPPED'}
                styles={{ content: { color: sc.tone(manaStatus.running ? "good" : "critical"), fontSize: 18 } }}
                prefix={manaStatus.running ? <CheckCircleOutlined /> : <CloseCircleOutlined />}
              />
            </Card>
          </Col>
          <Col xs={12} sm={12} md={6}>
            <Card size="small">
              <Statistic title="Associated / Authenticated"
                value={`${manaStatus.num_sta_associated ?? 0} / ${manaStatus.num_sta_authenticated ?? 0}`}
                prefix={<UserOutlined />}
              />
            </Card>
          </Col>
          <Col xs={12} sm={12} md={6}>
            <Card size="small">
              <Statistic title="Channel / Frequency"
                value={manaStatus.channel ? `${manaStatus.channel} (${manaStatus.frequency || '?'} MHz)` : 'N/A'}
                prefix={<WifiOutlined />}
              />
            </Card>
          </Col>
          <Col xs={12} sm={12} md={6}>
            <Card size="small">
              <Statistic title="Total Clients Seen"
                value={manaStatus.total_clients_seen}
                prefix={<UserOutlined />}
              />
            </Card>
          </Col>
        </Row>

        {/* AP Info */}
        <Card title="Access Point Details" size="small" style={{ marginBottom: 16 }}>
          <Descriptions bordered size="small" column={{ xs: 1, sm: 2, md: 3 }}
            items={[
              { key: "ssid", label: "SSID", children: <Text strong>{manaStatus.ssid || 'N/A'}</Text> },
              { key: "bssid", label: "BSSID", children: <Text code>{manaStatus.bssid || 'N/A'}</Text> },
              { key: "security", label: "Security", children: (
                  <Tag color={manaStatus.security === 'open' ? 'default' : 'blue'}>
                    {manaStatus.security?.toUpperCase() || 'N/A'}
                  </Tag>
                ) },
              { key: "karma", label: "Karma", children: (
                  <Tag color={manaStatus.karma_enabled ? 'green' : 'default'}>
                    {manaStatus.karma_enabled ? 'ON' : 'OFF'}
                  </Tag>
                ) },
              { key: "loud_mode", label: "Loud Mode", children: (
                  <Tag color={manaStatus.loud_mode ? 'orange' : 'default'}>
                    {manaStatus.loud_mode ? `ON (${manaStatus.karma_loud_interval ?? 500}ms)` : 'OFF'}
                  </Tag>
                ) },
              ...(manaStatus.karma_enabled ? [{ key: "broadcast_ssids", label: "Broadcast SSIDs", children: (
                  <Tag color={(manaStatus.karma_ssid_count ?? 0) > 0 ? 'blue' : 'default'}>
                    {manaStatus.karma_ssid_count ?? 0}
                  </Tag>
                ) }] : []),
              ...(manaStatus.eap_enabled ? [{ key: "eap", label: "EAP", children: <Tag color="purple">Enabled</Tag> }] : []),
            ]}
          />

          {manaStatus.running && (
            <Space style={{ marginTop: 12 }}>
              {/* [B13] */}
              <Button size="small" onClick={handleEnableAp} aria-label="Enable access point beacon">Enable AP</Button>
              <Button size="small" danger onClick={handleDisableAp} aria-label="Disable access point beacon">Disable AP</Button>
              <Button size="small" danger onClick={handleStopAp} aria-label="Stop access point operation">Stop AP</Button>
            </Space>
          )}
        </Card>

        {/* Karma SSID List */}
        {manaStatus.karma_ssid_list && manaStatus.karma_ssid_list.length > 0 && (
          <Card title="Karma SSID List" size="small" style={{ marginBottom: 16 }}>
            <Space wrap>
              {manaStatus.karma_ssid_list.map((ssid, i) => <Tag key={i} color="blue">{ssid}</Tag>)}
            </Space>
          </Card>
        )}

        {/* [A1] Capture Summary card removed — captured artifacts (handshakes,
            credentials, probed SSIDs) are now consolidated in the
            "Captured Data" tab so users have a single place to review them. */}

        {/* Event Log */}
        {/* [B9] Use named EVENT_LOG_DISPLAY_LIMIT instead of magic 50
            [D10] Header now shows the filtered count and hosts a type filter */}
        <Card
          title={<>
            <FileTextOutlined /> Event Log
            {' '}(last {EVENT_LOG_DISPLAY_LIMIT} of {filteredEventLog.length}
            {eventTypeFilter.length > 0 && ` filtered from ${eventLog.length}`})
          </>}
          size="small"
          extra={
            <Space size={8}>
              {/* [D10] Multi-select filter by event type. Only event types that
                  actually appear in the log are offered, so the dropdown stays
                  relevant as new types come in via the polling refresh. */}
              {availableEventTypes.length > 0 && (
                <Select
                  mode="multiple"
                  allowClear
                  size="small"
                  maxTagCount="responsive"
                  placeholder={<span><FilterOutlined /> Filter types</span>}
                  aria-label="Filter event log by type"
                  style={{ minWidth: 180 }}
                  value={eventTypeFilter}
                  onChange={setEventTypeFilter}
                  options={availableEventTypes.map(t => ({
                    label: <Tag color={eventTypeColor[t] || 'default'} style={{ margin: 0 }}>{t}</Tag>,
                    value: t,
                  }))}
                />
              )}
              {eventLog.length > 0 && (
                <Popconfirm title="Clear all events?" onConfirm={async () => {
                  try { await clearEventLog(selectedInterface, selectedDeviceId); message.success('Event log cleared'); }
                  catch { message.error('Failed to clear event log'); }
                }}>
                  {/* [B13] */}
                  <Button size="small" icon={<DeleteOutlined />} danger aria-label="Clear event log">Clear</Button>
                </Popconfirm>
              )}
            </Space>
          }
          style={{ marginBottom: 16, maxHeight: 400, overflow: 'auto' }}>
          {filteredEventLog.length > 0 ? (
            <Timeline
              items={[...filteredEventLog].reverse().slice(0, EVENT_LOG_DISPLAY_LIMIT).map((ev, i) => ({
                key: i,
                color: eventTypeColor[ev.event_type] || 'gray',
                content: (
                  <div>
                    <Text type="secondary" style={{ fontSize: 11 }}>{dayjs(ev.timestamp).format('HH:mm:ss')}</Text>
                    {' '}
                    <Tag color={eventTypeColor[ev.event_type] || 'default'} style={{ fontSize: 10 }}>{ev.event_type}</Tag>
                    {' '}
                    <Text>{ev.message}</Text>
                    {ev.details && <Text type="secondary" style={{ fontSize: 11 }}> {ev.details}</Text>}
                  </div>
                ),
              }))}
            />
          ) : (
            <Empty
              description={eventTypeFilter.length > 0
                ? "No events match the current filter."
                : "No events yet. Events will appear here when clients interact with the AP."}
              image={Empty.PRESENTED_IMAGE_SIMPLE}
            />
          )}
        </Card>
      </>
    ) : (
      // [C5]
      <RogueApEmptyState
        title={`No Rogue AP running on ${selectedInterface}`}
        description="Start a Rogue AP from the Configuration tab to stream live status, clients, and captured credentials here."
        onNavigateToConfig={onNavigateToConfig}
      />
    )}
  </>
  );
};
