import React, { useState, useEffect, useMemo } from "react";
import { useGetIdentity } from "@refinedev/core";
import { useParams, useNavigate } from "react-router-dom";
import {
  Typography,
  message,
  Button,
  Tag,
  Spin,
  Tabs,
} from "antd";
import {
  ReloadOutlined,
  WifiOutlined,
  EyeOutlined,
  SafetyCertificateOutlined,
  ThunderboltOutlined,
} from "@ant-design/icons";
import { fetchAccessPointDetail } from "../../services/apiService";
import { addWhitelistEntry, getAlerts, RogueAlert } from "../../services/rogueDetectionApi";
import { AuthUser } from "../../services/authProvider";
import { AccessPointDetail, AccessPointDetailResponse } from "../../types/accessPoint";
import { getSignalColor } from "../../utils/formatters";
import { useSemanticColors } from "../../theme/semantic";
import { attackLink } from "../../utils/deepLinks";
import { NO_HANDSHAKES, useHandshakes } from "../../hooks/queries";
import { PageContainer, PageHeader } from "../../components/layout/PageContainer";
import { DetailLoadError } from "../../components/DetailLoadError";
import { getErrorMessage } from "../../utils/errors";
import { NO_DEVICES, useDevices } from "../../hooks/queries";
import { ApOverviewTab } from "./ApOverviewTab";
import { ApSignalTab } from "./ApSignalTab";
import { ApAlertsTab, ApCapabilitiesTab, ApClientsTab, ApHandshakesTab } from "./ApRelatedTabs";

// [M1] AP detail: header, data loading and tabs; each tab's view lives in
// ApOverviewTab.tsx, ApSignalTab.tsx and ApRelatedTabs.tsx.

const { Text } = Typography;

export const AccessPointDetailPage: React.FC = () => {
  const sc = useSemanticColors();
  const { bssid } = useParams<{ bssid: string }>();
  const navigate = useNavigate();
  const { data: user } = useGetIdentity<AuthUser>();
  const [loading, setLoading] = useState(false);
  const [apDetail, setApDetail] = useState<AccessPointDetail | null>(null);
  // [U2] Last load failure; shown as an error state when there's no data yet.
  const [loadError, setLoadError] = useState<unknown>(null);
  // [F5] Shared device list.
  const { data: allDevices = NO_DEVICES } = useDevices();
  const [detectedBy, setDetectedBy] = useState<number[]>([]);
  const [addingToWhitelist, setAddingToWhitelist] = useState(false);
  const [relatedAlerts, setRelatedAlerts] = useState<RogueAlert[]>([]);
  // [W5] Handshakes from this AP, from the shared fan-out list.
  const allHandshakes = useHandshakes().data ?? NO_HANDSHAKES;
  const apHandshakes = useMemo(
    () => allHandshakes.filter((h) => h.ap_mac?.toLowerCase() === bssid?.toLowerCase()),
    [allHandshakes, bssid],
  );
  const [alertsLoading, setAlertsLoading] = useState(false);

  const loadAccessPointDetail = async () => {
    if (!user || !bssid) {
      message.error("User not authenticated or BSSID missing");
      return;
    }

    setLoading(true);
    try {
      const response: AccessPointDetailResponse = await fetchAccessPointDetail(bssid);
      setApDetail(response.access_point);
      setDetectedBy(response._detected_by ?? []);
      setLoadError(null);
    } catch (error) {
      setLoadError(error);
      // A failed refresh keeps the data already on screen; say so in a toast.
      // With nothing loaded yet, the page shows the error state instead.
      if (apDetail) message.error(getErrorMessage(error) || "Failed to refresh access point details");
    } finally {
      setLoading(false);
    }
  };

  const loadRelatedAlerts = async () => {
    if (!bssid) return;
    setAlertsLoading(true);
    try {
      // include dismissed so the tab reflects the AP's full history
      const res = await getAlerts(false);
      const target = bssid.toLowerCase();
      setRelatedAlerts((res.alerts ?? []).filter((a) => a.bssid?.toLowerCase() === target));
    } catch {
      setRelatedAlerts([]);
    } finally {
      setAlertsLoading(false);
    }
  };

  useEffect(() => {
    loadAccessPointDetail();
    loadRelatedAlerts();
  }, [user, bssid]);

  // [W1] Carry the sensor that hears the AP best, so the attack runs there.
  const handleLaunchAttack = () => {
    if (!apDetail) return;
    const best = (apDetail as { _best_device_id?: number })._best_device_id;
    navigate(attackLink({ bssid: apDetail.bssid, ssid: apDetail.ssid, channel: apDetail.channel }, { deviceId: best }));
  };

  const handleAddToWhitelist = async () => {
    if (!user || !apDetail) return;
    setAddingToWhitelist(true);
    try {
      await addWhitelistEntry({
        ssid: apDetail.ssid,
        bssid: apDetail.bssid,
        security: apDetail.security || undefined,
        channel: apDetail.channel || undefined,
      });
      message.success(`"${apDetail.ssid || apDetail.bssid}" added to rogue detection whitelist`);
    } catch (error) {
      message.error((error as Error).message || "Failed to add to whitelist");
    } finally {
      setAddingToWhitelist(false);
    }
  };

  const getDeviceName = (deviceId: number) => {
    const dev = allDevices.find(d => d.id === deviceId);
    return dev ? dev.name : `Device #${deviceId}`;
  };

  if (!apDetail) {
    if (loadError && !loading) {
      return (
        <DetailLoadError
          entity="access point"
          id={bssid ?? ""}
          icon={<WifiOutlined />}
          error={loadError}
          onRetry={loadAccessPointDetail}
          back={{ label: "Access points", onClick: () => navigate("/access-points") }}
        />
      );
    }
    return (
      <div style={{ padding: 24, textAlign: "center" }}>
        <Spin size="large" />
      </div>
    );
  }

  return (
    <PageContainer>
        <PageHeader
          breadcrumb={[{ title: "Access points", to: "/access-points" }, { title: apDetail.ssid || apDetail.bssid }]}
          icon={<WifiOutlined />}
          title={<>
            {apDetail.ssid || <Text type="secondary" italic>Hidden Network</Text>}
            {apDetail.ssid_hidden && (
              <Tag color="orange" icon={<EyeOutlined />} style={{ marginLeft: 12, verticalAlign: 'middle', fontSize: 12 }}>Hidden SSID</Tag>
            )}
          </>}
          subtitle={<>
            <Text code style={{ fontSize: 16 }}>{apDetail.bssid}</Text>
            <Tag color={getSignalColor(apDetail.signal_strength)} style={{ marginLeft: 12 }}>
              {apDetail.signal_strength} dBm
            </Tag>
            {apDetail.ssid_discovered_via && (
              <Tag color="cyan" style={{ marginLeft: 8 }}>
                Discovered via {apDetail.ssid_discovered_via}
              </Tag>
            )}
          </>}
          extra={<>
            <Button
              type="primary"
              icon={<ReloadOutlined />}
              onClick={loadAccessPointDetail}
              loading={loading}
            >
              Refresh
            </Button>
            <Button
              icon={<SafetyCertificateOutlined />}
              onClick={handleAddToWhitelist}
              loading={addingToWhitelist}
              style={{ color: sc.token.colorSuccessText, borderColor: sc.tone("good") }}
            >
              Add to Whitelist
            </Button>
            <Button
              danger
              icon={<ThunderboltOutlined />}
              onClick={handleLaunchAttack}
            >
              Launch Attack
            </Button>
          </>}
        />

        <Tabs defaultActiveKey="overview" items={[
          { key: "overview", label: "Overview", children: <ApOverviewTab apDetail={apDetail} detectedBy={detectedBy} deviceName={getDeviceName} /> },
          { key: "signal", label: "Signal Analysis", children: <ApSignalTab apDetail={apDetail} deviceName={getDeviceName} /> },
          { key: "alerts", label: (
            <span>
              Rogue Alerts {relatedAlerts.length > 0 && (
                <Tag color="red" style={{ marginLeft: 4 }}>{relatedAlerts.length}</Tag>
              )}
            </span>
          ), children: <ApAlertsTab bssid={apDetail.bssid} alerts={relatedAlerts} loading={alertsLoading} onRefresh={loadRelatedAlerts} /> },
          { key: "handshakes", label: (
            <span>
              Handshakes {apHandshakes.length > 0 && <Tag color="green" style={{ marginLeft: 4 }}>{apHandshakes.length}</Tag>}
            </span>
          ), children: <ApHandshakesTab bssid={apDetail.bssid} handshakes={apHandshakes} /> },
          { key: "clients", label: "Connected Clients", children: <ApClientsTab apDetail={apDetail} /> },
          { key: "capabilities", label: "Capabilities", children: <ApCapabilitiesTab apDetail={apDetail} /> },
        ]} />
    </PageContainer>
  );
};
