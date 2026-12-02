// NAT tunnel + live packet-capture sections, folded into the rogue-AP
// Configuration card (below the DHCP section). Self-contained: it owns its own
// polling and service calls, keyed on the selected AP interface + device.
//
// - NAT tunnel reuses the existing D13 forwarding backend (/network/forward/*):
//   forward traffic from the AP interface to a user-selected egress interface so
//   associated clients get upstream connectivity.
// - Capture starts/stops a tcpdump on the AP interface and downloads the pcap.
import React, { useState, useEffect, useCallback } from "react";
import {
  Divider, Typography, Form, Select, Input, Button, Space, Tag, Row, Col, message,
} from "antd";
import { PlayCircleOutlined, StopOutlined, DownloadOutlined } from "@ant-design/icons";
import {
  startForwarding, stopForwarding, getForwardingStatus,
  startTcpdump, stopTcpdump, getTcpdumpStatus, tcpdumpDownloadUrl,
} from "../../../services/attackApi";
import { listInterfaces, NetInterface } from "../../../services/apiService";
import { formatBytes } from "../../../utils/formatters";
import { debugWarn } from "../../../utils/debug";

const { Title, Text } = Typography;
const { Option } = Select;

const CONFIG_POLL_MS = 5000;

interface NatCaptureSectionProps {
  selectedInterface: string;
  deviceId?: number;
  deviceOnline: boolean;
}

export const NatCaptureSection: React.FC<NatCaptureSectionProps> = ({
  selectedInterface, deviceId, deviceOnline,
}) => {
  const [interfaces, setInterfaces] = useState<NetInterface[]>([]);
  const [egress, setEgress] = useState<string | undefined>(undefined);
  const [natActive, setNatActive] = useState(false);
  const [natWan, setNatWan] = useState<string | null>(null);
  const [captureActive, setCaptureActive] = useState(false);
  const [captureSize, setCaptureSize] = useState(0);
  const [captureHasFile, setCaptureHasFile] = useState(false);
  const [bpfFilter, setBpfFilter] = useState("");
  const [loading, setLoading] = useState<string | null>(null);

  const loadInterfaces = useCallback(async () => {
    try {
      const res = await listInterfaces(deviceId);
      setInterfaces(res.interfaces ?? []);
    } catch {
      debugWarn("[nat] failed to load interfaces");
    }
  }, [deviceId]);

  const loadNatStatus = useCallback(async () => {
    if (!selectedInterface) return;
    try {
      const status = await getForwardingStatus(deviceId);
      const pair = status.active_pairs?.find((p) => p.ap_interface === selectedInterface);
      setNatActive(!!pair);
      setNatWan(pair?.wan_interface ?? null);
    } catch {
      setNatActive(false);
      setNatWan(null);
      debugWarn("[nat] failed to load forwarding status");
    }
  }, [selectedInterface, deviceId]);

  const loadCaptureStatus = useCallback(async () => {
    if (!selectedInterface) return;
    try {
      const status = await getTcpdumpStatus(selectedInterface, deviceId);
      setCaptureActive(status.active);
      setCaptureSize(status.size_bytes ?? 0);
      setCaptureHasFile(!!status.file);
    } catch {
      setCaptureActive(false);
      debugWarn("[nat] failed to load capture status");
    }
  }, [selectedInterface, deviceId]);

  useEffect(() => {
    loadInterfaces();
    loadNatStatus();
    loadCaptureStatus();
    const t = setInterval(() => {
      loadNatStatus();
      loadCaptureStatus();
    }, CONFIG_POLL_MS);
    return () => clearInterval(t);
  }, [loadInterfaces, loadNatStatus, loadCaptureStatus]);

  const handleStartNat = async () => {
    if (!selectedInterface || !egress) return;
    setLoading("nat-start");
    try {
      const r = await startForwarding({ ap_interface: selectedInterface, wan_interface: egress }, deviceId);
      if (r.success) message.success(r.message);
      else message.error(r.message);
      await loadNatStatus();
    } catch (e) {
      message.error(`Failed to start NAT tunnel: ${(e as Error).message}`);
    } finally {
      setLoading(null);
    }
  };

  const handleStopNat = async () => {
    setLoading("nat-stop");
    try {
      const r = await stopForwarding(selectedInterface, deviceId);
      if (r.success) message.success(r.message);
      else message.error(r.message);
      await loadNatStatus();
    } catch (e) {
      message.error(`Failed to stop NAT tunnel: ${(e as Error).message}`);
    } finally {
      setLoading(null);
    }
  };

  const handleStartCapture = async () => {
    if (!selectedInterface) return;
    setLoading("cap-start");
    try {
      const r = await startTcpdump(
        { interface: selectedInterface, filter: bpfFilter.trim() || undefined },
        deviceId,
      );
      if (r.success) message.success(r.message);
      else message.error(r.message);
      await loadCaptureStatus();
    } catch (e) {
      message.error(`Failed to start capture: ${(e as Error).message}`);
    } finally {
      setLoading(null);
    }
  };

  const handleStopCapture = async () => {
    setLoading("cap-stop");
    try {
      const r = await stopTcpdump(selectedInterface, deviceId);
      if (r.success) message.success(r.message);
      else message.error(r.message);
      await loadCaptureStatus();
    } catch (e) {
      message.error(`Failed to stop capture: ${(e as Error).message}`);
    } finally {
      setLoading(null);
    }
  };

  const noInterface = !selectedInterface;

  return (
    <>
      {/* ── NAT Tunnel ─────────────────────────────────────────────── */}
      <Divider />
      <Title level={4} style={{ marginTop: 0 }}>NAT Tunnel</Title>
      <Text type="secondary">
        Forward traffic from the rogue-AP interface to an upstream interface so
        associated clients get full internet access (a complete tunnel).
      </Text>
      <div style={{ marginTop: 8, marginBottom: 12 }}>
        {natActive ? (
          <Tag color="green">Active: {selectedInterface} → {natWan}</Tag>
        ) : (
          <Tag color="default">Inactive</Tag>
        )}
      </div>
      <Row gutter={16}>
        <Col xs={24} md={10}>
          <Form.Item label="Egress (upstream) interface">
            <Select
              placeholder="Select egress interface"
              value={egress}
              onChange={setEgress}
              disabled={natActive}
              aria-label="NAT egress interface"
              showSearch
              optionFilterProp="children"
            >
              {interfaces
                .filter((i) => i.name !== selectedInterface && i.name !== "lo")
                .map((i) => (
                  <Option key={i.name} value={i.name}>
                    {i.name} ({i.kind}{i.up ? "" : ", down"})
                  </Option>
                ))}
            </Select>
          </Form.Item>
        </Col>
      </Row>
      <Space wrap>
        <Button type="primary" danger icon={<PlayCircleOutlined />} loading={loading === "nat-start"}
          onClick={handleStartNat} disabled={natActive || noInterface || !egress || !deviceOnline}
          aria-label="Start NAT tunnel">Start NAT</Button>
        <Button danger icon={<StopOutlined />} loading={loading === "nat-stop"}
          onClick={handleStopNat} disabled={!natActive || !deviceOnline}
          aria-label="Stop NAT tunnel">Stop NAT</Button>
      </Space>

      {/* ── Packet Capture ─────────────────────────────────────────── */}
      <Divider />
      <Title level={4}>Packet Capture</Title>
      <Text type="secondary">
        Run tcpdump on the rogue-AP interface and download the captured pcap.
      </Text>
      <div style={{ marginTop: 8, marginBottom: 12 }}>
        {captureActive ? (
          <Tag color="green">Capturing on {selectedInterface} · {formatBytes(captureSize)}</Tag>
        ) : (
          <Tag color="default">Not capturing{captureHasFile ? ` · last capture ${formatBytes(captureSize)}` : ""}</Tag>
        )}
      </div>
      <Row gutter={16}>
        <Col xs={24} md={14}>
          <Form.Item label="BPF filter (optional)">
            <Input
              placeholder="e.g. tcp port 80"
              value={bpfFilter}
              onChange={(e) => setBpfFilter(e.target.value)}
              disabled={captureActive}
              aria-label="tcpdump BPF filter"
            />
          </Form.Item>
        </Col>
      </Row>
      <Space wrap>
        <Button type="primary" danger icon={<PlayCircleOutlined />} loading={loading === "cap-start"}
          onClick={handleStartCapture} disabled={captureActive || noInterface || !deviceOnline}
          aria-label="Start packet capture">Start Capture</Button>
        <Button danger icon={<StopOutlined />} loading={loading === "cap-stop"}
          onClick={handleStopCapture} disabled={!captureActive || !deviceOnline}
          aria-label="Stop packet capture">Stop Capture</Button>
        <Button icon={<DownloadOutlined />}
          onClick={() => window.open(tcpdumpDownloadUrl(selectedInterface, deviceId), "_blank")}
          disabled={!captureHasFile || noInterface}
          aria-label="Download capture pcap">Download pcap</Button>
      </Space>
    </>
  );
};
