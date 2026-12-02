import { getErrorMessage } from "../../../utils/errors";
// [B4] Extracted from rogue-ap/index.tsx
// [A1] This tab is now the single consolidated "Captured Data" view: it
// renders connected/historical clients, captured WPA handshakes, EAP
// credentials, raw mana_creds.txt lines, the SSID probe-response timeline,
// and a probed-network summary — all of the post-attack artifacts the
// rogue AP produces, in one place.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert, Badge, Button, Card, Col, Empty, Popconfirm, Row, Space, Statistic,
  Table, Tag, Tooltip, Typography, message,
} from "antd";
import {
  CopyOutlined, DeleteOutlined, DownloadOutlined, FileTextOutlined, KeyOutlined, ReloadOutlined,
  SafetyCertificateOutlined, UserOutlined, WifiOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import {
  clearHistoricalClients, clearEapCredentials, getManaLogs, downloadManaHandshakes,
} from "../../../services/attackApi";
import type { ClientsTabProps } from "./types";
import type { ManaLogsResponse, ManaHandshake, SsidProbeLogEntry } from "../../../types/attack";
import { RogueApEmptyState } from "./RogueApEmptyState";
import { ROGUE_AP_POLL_INTERVAL_MS } from "../constants";
import { useSemanticColors } from "../../../theme/semantic";
import { TERMINAL_BG, TERMINAL_FG } from "../../../theme";

const { Text, Paragraph } = Typography;

const formatBytes = (bytes?: number | null): string => {
  if (bytes == null) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
};

export const ClientsTab: React.FC<ClientsTabProps> = ({
  manaStatus, allClients, eapCredentials, hostapdAlive, clientColumns,
  selectedInterface, selectedDeviceId, onNavigateToConfig,
}) => {
  const sc = useSemanticColors();
  // [A1] Pull the rich logs payload (handshakes parsed from mana_wpa.hccapx,
  // raw mana_creds.txt lines, SSID probe-response timeline) from the new
  // /api/attack/mana/{iface}/logs endpoint. We still rely on manaStatus for
  // client lists / EAP creds since those are already polled elsewhere.
  const [logs, setLogs] = useState<ManaLogsResponse | null>(null);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsError, setLogsError] = useState<string | null>(null);

  const fetchLogs = useCallback(async () => {
    if (!selectedInterface) return;
    setLogsLoading(true);
    try {
      const data = await getManaLogs(selectedInterface, selectedDeviceId);
      setLogs(data);
      setLogsError(data._offline ? "Device offline — showing last cached snapshot" : null);
    } catch (e: unknown) {
      setLogsError(getErrorMessage(e) || "Failed to load captured logs");
    } finally {
      setLogsLoading(false);
    }
  }, [selectedInterface, selectedDeviceId]);

  useEffect(() => {
    setLogs(null);
    if (selectedInterface) fetchLogs();
  }, [fetchLogs, selectedInterface]);

  // Auto-refresh while the AP is alive so handshake / probe-log tables
  // update without a manual click. Cadence is half the page poll rate to
  // avoid duplicate work — manaStatus already polls every interval.
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(() => {
    if (intervalRef.current) { clearInterval(intervalRef.current); intervalRef.current = null; }
    if (!selectedInterface || !hostapdAlive) return;
    intervalRef.current = setInterval(fetchLogs, ROGUE_AP_POLL_INTERVAL_MS * 2);
    return () => {
      if (intervalRef.current) { clearInterval(intervalRef.current); intervalRef.current = null; }
    };
  }, [fetchLogs, hostapdAlive, selectedInterface]);

  // Prefer the freshly-parsed logs.handshakes (correct deduped list) over
  // captured_data.handshakes; fall back to status if the logs call hasn't
  // returned yet so the tab isn't blank on first paint.
  const handshakes: ManaHandshake[] = useMemo(() => {
    if (logs?.handshakes && logs.handshakes.length > 0) return logs.handshakes;
    return manaStatus?.captured_data?.handshakes || [];
  }, [logs, manaStatus]);

  const ssidProbeLog: SsidProbeLogEntry[] = useMemo(() =>
    [...(logs?.ssid_probe_log || [])].reverse(),
    [logs]);

  const rawCreds: string[] = logs?.raw_credentials || [];

  // [D7] Cross-reference probed SSIDs with karma probe events so the table
  // shows which client MAC(s) probed each name and how often.
  const probedSsidRows = useMemo(() => {
    const ssids = manaStatus?.captured_data?.probed_ssids || [];
    if (ssids.length === 0) return [];
    const events = manaStatus?.event_log || [];
    const probeEvents = events.filter(e =>
      e.event_type === 'karma_probe_resp' || e.event_type === 'karma_probe_req'
    );
    const macRe = /([0-9a-f]{2}(?::[0-9a-f]{2}){5})/i;
    return ssids.map(ssid => {
      const related = probeEvents.filter(e =>
        (getErrorMessage(e) || '').includes(ssid) || (e.details || '').includes(ssid)
      );
      const macs = new Set<string>();
      related.forEach(e => {
        const m = (e.details || getErrorMessage(e) || '').match(macRe);
        if (m) macs.add(m[1].toLowerCase());
      });
      return { ssid, probe_count: related.length, client_macs: Array.from(macs) };
    });
  }, [manaStatus?.captured_data?.probed_ssids, manaStatus?.event_log]);

  const handleCopyRawCreds = useCallback(async () => {
    if (!rawCreds.length) return;
    try {
      await navigator.clipboard.writeText(rawCreds.join("\n"));
      message.success(`Copied ${rawCreds.length} lines to clipboard`);
    } catch {
      message.error("Clipboard write failed");
    }
  }, [rawCreds]);

  // [A2] Download .hccapx capture. Without filters → entire file; with bssid +
  // optional clientMac → only matching lines. Disabled per-row when the row
  // wasn't surfaced from the freshly-parsed `logs.handshakes` (i.e. came only
  // from the older captured_data path) since we can't guarantee the agent's
  // file still contains a matching line.
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const handleDownloadAll = useCallback(async () => {
    if (!selectedInterface) return;
    setDownloadingKey('__all__');
    try {
      const r = await downloadManaHandshakes(selectedInterface, { deviceId: selectedDeviceId });
      message.success(`Downloaded ${r.filename}`);
    } catch (e: unknown) {
      message.error(getErrorMessage(e) || 'Download failed');
    } finally {
      setDownloadingKey(null);
    }
  }, [selectedInterface, selectedDeviceId]);
  const handleDownloadOne = useCallback(async (h: ManaHandshake) => {
    if (!selectedInterface) return;
    const key = `${h.bssid}-${h.client_mac}`;
    setDownloadingKey(key);
    try {
      const r = await downloadManaHandshakes(selectedInterface, {
        bssid: h.bssid, clientMac: h.client_mac, deviceId: selectedDeviceId,
      });
      message.success(`Downloaded ${r.filename}`);
    } catch (e: unknown) {
      message.error(getErrorMessage(e) || 'Download failed');
    } finally {
      setDownloadingKey(null);
    }
  }, [selectedInterface, selectedDeviceId]);

  // ---- Empty states --------------------------------------------------------

  const hasAnything =
    !!manaStatus &&
    (allClients.length > 0 || eapCredentials.length > 0 ||
     handshakes.length > 0 || ssidProbeLog.length > 0 || rawCreds.length > 0);

  if (!hasAnything) {
    return (
      <RogueApEmptyState
        title={hostapdAlive ? "Waiting for activity..." : "No captured data yet"}
        description={hostapdAlive
          ? "The Rogue AP is running. Connected clients, credentials, handshakes, and Karma probe responses will land here."
          : "Start a Rogue AP from the Configuration tab to begin capturing clients, credentials and handshakes."
        }
        onNavigateToConfig={hostapdAlive ? undefined : onNavigateToConfig}
      />
    );
  }

  const connectedClients = allClients.filter(c => c.is_connected);
  const offlineClients = allClients.filter(c => !c.is_connected);

  return (
    <>
      {logsError && (
        <Alert
          type="warning" showIcon closable
          title={logsError}
          style={{ marginBottom: 16 }}
        />
      )}

      {/* ---- Top-line summary (single source of truth for capture stats) ---- */}
      <Card size="small" style={{ marginBottom: 16 }}>
        <Row gutter={[16, 16]} align="middle">
          <Col xs={12} sm={8} md={4}>
            <Statistic
              title="Connected"
              value={connectedClients.length}
              prefix={<UserOutlined style={{ color: sc.tone("good") }} />}
            />
          </Col>
          <Col xs={12} sm={8} md={4}>
            <Statistic
              title="Historical"
              value={offlineClients.length}
              prefix={<UserOutlined style={{ color: sc.tone("neutral") }} />}
            />
          </Col>
          <Col xs={12} sm={8} md={4}>
            <Statistic
              title="Handshakes"
              value={handshakes.length}
              prefix={<SafetyCertificateOutlined style={{ color: sc.accent("purple") }} />}
            />
          </Col>
          <Col xs={12} sm={8} md={4}>
            <Statistic
              title="EAP Creds"
              value={eapCredentials.length}
              prefix={<KeyOutlined style={{ color: sc.accent("volcano") }} />}
            />
          </Col>
          <Col xs={12} sm={8} md={4}>
            <Statistic
              title="Probed SSIDs"
              value={(manaStatus?.captured_data?.probed_ssids || []).length}
              prefix={<WifiOutlined style={{ color: sc.accent("cyan") }} />}
            />
          </Col>
          <Col xs={12} sm={8} md={4}>
            <Statistic
              title="Probe Events"
              value={(logs?.ssid_probe_log || []).length}
              prefix={<WifiOutlined style={{ color: sc.accent("blue") }} />}
            />
          </Col>
        </Row>
        <Space style={{ marginTop: 12 }} wrap>
          <Button icon={<ReloadOutlined />} loading={logsLoading} onClick={fetchLogs}>
            Refresh captures
          </Button>
          {hostapdAlive ? (
            <Badge status="processing" text="Live · auto-refresh" />
          ) : (
            <Badge status="default" text="AP stopped — last-session snapshot" />
          )}
        </Space>
      </Card>

      {/* ---- Connected Clients ---- */}
      {connectedClients.length > 0 && (
        <Card
          title={<><Badge status="success" /> Connected Clients ({connectedClients.length})</>}
          size="small" style={{ marginBottom: 16 }}
        >
          <Table dataSource={connectedClients} rowKey="mac_address"
            size="small" pagination={{ pageSize: 10, hideOnSinglePage: true }}
            columns={clientColumns} locale={{ emptyText: 'No active clients' }} />
        </Card>
      )}

      {/* ---- Historical Clients ---- */}
      {offlineClients.length > 0 && (
        <Card
          title={<><Badge status="default" /> Historical Clients ({offlineClients.length})</>}
          size="small" style={{ marginBottom: 16 }}
          extra={
            <Popconfirm title="Clear historical clients?" onConfirm={async () => {
              try { await clearHistoricalClients(selectedInterface, selectedDeviceId); message.success('Historical clients cleared'); }
              catch { message.error('Failed to clear historical clients'); }
            }}>
              <Button size="small" icon={<DeleteOutlined />} danger>Clear</Button>
            </Popconfirm>
          }
        >
          <Table dataSource={offlineClients} rowKey="mac_address"
            size="small" pagination={{ pageSize: 10, hideOnSinglePage: true }}
            columns={clientColumns} />
        </Card>
      )}

      {/* ---- WPA Handshakes ---- */}
      <Card
        title={<><SafetyCertificateOutlined /> WPA Handshakes ({handshakes.length})</>}
        size="small" style={{ marginBottom: 16 }}
        extra={
          <Space size={8}>
            {logs?.handshake_file && (
              <Tooltip title={logs.handshake_file}>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  hccapx · {formatBytes(logs.handshake_file_size)}
                </Text>
              </Tooltip>
            )}
            <Tooltip title="Download the entire mana_wpa.hccapx capture file">
              <Button
                size="small"
                icon={<DownloadOutlined />}
                disabled={handshakes.length === 0}
                loading={downloadingKey === '__all__'}
                onClick={handleDownloadAll}
              >Download all</Button>
            </Tooltip>
          </Space>
        }
      >
        {handshakes.length > 0 ? (
          <Table
            dataSource={handshakes}
            rowKey={(r, i) => `${r.bssid}-${r.client_mac}-${r.message_pair}-${i}`}
            size="small" pagination={{ pageSize: 10, hideOnSinglePage: true }}
            columns={[
              { title: 'BSSID', dataIndex: 'bssid', key: 'bssid',
                render: (v: string) => <Text code copyable={{ text: v }}>{v}</Text> },
              { title: 'Client', dataIndex: 'client_mac', key: 'client_mac',
                render: (v: string) => <Text code copyable={{ text: v }}>{v}</Text> },
              { title: 'SSID', dataIndex: 'ssid', key: 'ssid', ellipsis: true,
                render: (v: string) => v
                  ? <Text strong>{v}</Text>
                  : <Text type="secondary">&lt;hidden&gt;</Text> },
              { title: 'Type', dataIndex: 'message_pair', key: 'message_pair',
                render: (v: string) => {
                  const color = v.includes('PMKID') ? 'purple' : v.includes('EAPOL') ? 'blue' : 'default';
                  return (
                    <Tooltip title="Hashcat 22000 message-pair classification">
                      <Tag color={color}>{v}</Tag>
                    </Tooltip>
                  );
                } },
              { title: '', key: 'actions', width: 60, align: 'right' as const,
                render: (_: unknown, h: ManaHandshake) => {
                  const key = `${h.bssid}-${h.client_mac}`;
                  return (
                    <Tooltip title="Download just this handshake's hccapx lines">
                      <Button
                        size="small"
                        type="text"
                        icon={<DownloadOutlined />}
                        loading={downloadingKey === key}
                        onClick={() => handleDownloadOne(h)}
                        aria-label={`Download handshake for ${h.client_mac}`}
                      />
                    </Tooltip>
                  );
                },
              },
            ]}
          />
        ) : (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={hostapdAlive
              ? "No handshakes captured yet. Clients joining the AP will trigger a 4-way handshake automatically."
              : "No handshakes recorded for this interface."}
          />
        )}
      </Card>

      {/* ---- EAP Credentials ---- */}
      {eapCredentials.length > 0 && (
        <Card
          title={<><KeyOutlined /> EAP Credentials ({eapCredentials.length})</>}
          size="small" style={{ marginBottom: 16 }}
          extra={
            <Popconfirm title="Clear all EAP credentials?" onConfirm={async () => {
              try { await clearEapCredentials(selectedInterface, selectedDeviceId); message.success('EAP credentials cleared'); }
              catch { message.error('Failed to clear EAP credentials'); }
            }}>
              <Button size="small" icon={<DeleteOutlined />} danger>Clear</Button>
            </Popconfirm>
          }
        >
          <Table dataSource={eapCredentials} rowKey={(r, i) => `${r.identity}-${r.client_mac}-${i}`}
            size="small" pagination={{ pageSize: 20, hideOnSinglePage: true }}
            columns={[
              { title: 'Identity', dataIndex: 'identity', key: 'identity',
                render: (v: string) => <Text strong>{v}</Text> },
              { title: 'Method', dataIndex: 'method', key: 'method',
                render: (v: string) => <Tag color="purple">{v}</Tag> },
              { title: 'Password', dataIndex: 'password', key: 'password',
                render: (v?: string) => v ? <Text code copyable>{v}</Text> : <Text type="secondary">-</Text> },
              { title: 'Challenge', dataIndex: 'challenge', key: 'challenge', ellipsis: true,
                render: (v?: string) => v ? <Text code copyable>{v}</Text> : <Text type="secondary">-</Text> },
              { title: 'Response', dataIndex: 'response', key: 'response', ellipsis: true,
                render: (v?: string) => v ? <Text code copyable>{v}</Text> : <Text type="secondary">-</Text> },
              { title: 'Hashcat', dataIndex: 'hashcat_cmd', key: 'hashcat_cmd', ellipsis: true,
                render: (v?: string) => v ? <Text code copyable>{v}</Text> : <Text type="secondary">-</Text> },
              { title: 'Client', dataIndex: 'client_mac', key: 'client_mac',
                render: (mac: string) => mac ? <Text code>{mac}</Text> : <Text type="secondary">-</Text> },
              { title: 'Time', dataIndex: 'timestamp', key: 'timestamp', width: 100,
                render: (t?: string) => t ? dayjs(t).format('HH:mm:ss') : <Text type="secondary">-</Text> },
            ]} />
        </Card>
      )}

      {/* ---- Probed Networks (cross-referenced with event log) ---- */}
      {probedSsidRows.length > 0 && (
        <Card
          title={<><WifiOutlined /> Probed Networks ({probedSsidRows.length})</>}
          size="small" style={{ marginBottom: 16 }}
        >
          <Table dataSource={probedSsidRows} rowKey="ssid"
            size="small" pagination={{ pageSize: 10, hideOnSinglePage: true }}
            columns={[
              { title: 'SSID', dataIndex: 'ssid', key: 'ssid',
                render: (v: string) => <Tag color="geekblue">{v}</Tag> },
              { title: 'Probes', dataIndex: 'probe_count', key: 'probe_count', width: 90,
                render: (n: number) => n > 0
                  ? <Badge count={n} overflowCount={999} style={{ backgroundColor: sc.token.colorPrimary }} />
                  : <Text type="secondary">-</Text> },
              { title: 'Requesting Clients', dataIndex: 'client_macs', key: 'client_macs',
                render: (macs: string[]) => macs.length > 0 ? (
                  <Space size={4} wrap>
                    {macs.map(m => <Text code copyable={{ text: m }} key={m}>{m}</Text>)}
                  </Space>
                ) : <Text type="secondary">Client MAC not in event log</Text> },
            ]}
          />
        </Card>
      )}

      {/* ---- SSID Probe-Response Timeline ---- */}
      {ssidProbeLog.length > 0 && (
        <Card
          title={<><WifiOutlined /> SSID Probe-Response Timeline ({ssidProbeLog.length})</>}
          size="small" style={{ marginBottom: 16 }}
          extra={<Text type="secondary" style={{ fontSize: 12 }}>
            Karma replies, newest first
          </Text>}
        >
          <Table dataSource={ssidProbeLog}
            rowKey={(r, i) => `${r.timestamp}-${r.client_mac}-${i}`}
            size="small" pagination={{ pageSize: 10, showSizeChanger: false }}
            columns={[
              { title: 'Time', dataIndex: 'timestamp', key: 'timestamp', width: 110,
                render: (ts: string) => (
                  <Tooltip title={ts}>
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      {dayjs(ts).format('HH:mm:ss')}
                    </Text>
                  </Tooltip>
                ) },
              { title: 'Spoofed SSID', dataIndex: 'ssid', key: 'ssid', ellipsis: true,
                render: (s: string) => <Tag color="cyan">{s}</Tag> },
              { title: 'Probing Client', dataIndex: 'client_mac', key: 'client_mac',
                render: (mac: string) => <Text code copyable={{ text: mac }}>{mac}</Text> },
            ]}
          />
        </Card>
      )}

      {/* ---- Raw mana_creds.txt ---- */}
      {rawCreds.length > 0 && (
        <Card
          title={<><FileTextOutlined /> Raw mana_creds.txt</>}
          size="small" style={{ marginBottom: 16 }}
          extra={
            <Space size={8}>
              {logs?.credentials_file && (
                <Tooltip title={logs.credentials_file}>
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    {logs.raw_credentials_count} line{logs.raw_credentials_count === 1 ? '' : 's'}
                    {logs.raw_credentials_truncated && ' · truncated'}
                  </Text>
                </Tooltip>
              )}
              <Button size="small" icon={<CopyOutlined />} onClick={handleCopyRawCreds}>Copy</Button>
            </Space>
          }
        >
          {logs?.raw_credentials_truncated && (
            <Alert
              type="info" showIcon
              style={{ marginBottom: 12 }}
              title={`Showing the most recent ${rawCreds.length} of ${logs.raw_credentials_count} lines.`}
            />
          )}
          <Paragraph style={{ marginBottom: 0 }}>
            <pre style={{
              maxHeight: 320, overflow: 'auto', margin: 0, padding: 12,
              background: TERMINAL_BG, color: TERMINAL_FG, fontSize: 12,
              borderRadius: 4,
            }}>
              {rawCreds.join('\n')}
            </pre>
          </Paragraph>
        </Card>
      )}
    </>
  );
};
