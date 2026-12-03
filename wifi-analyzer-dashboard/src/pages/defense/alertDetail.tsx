import React, { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { Button, Card, Empty, message, Space, Spin } from "antd";
import { ArrowLeftOutlined } from "@ant-design/icons";
import { useQueryClient } from "@tanstack/react-query";
import { deleteAlert, dismissAlert } from "../../services/rogueDetectionApi";
import { fetchAccessPointDetail } from "../../services/apiService";
import type { AccessPointDetail, AccessPointDetailResponse } from "../../types/accessPoint";
import { ALERT_TYPE_INFO } from "../../data/alertTypeInfo";
import type { Severity } from "../../theme/semantic";
import { NO_DEVICES, useAlertsPerDevice, useDevices } from "../../hooks/queries";
import { consolidateAlerts, findAlertGroup, relatedAlertGroups, type ConsolidatedAlert, type DeviceAlerts } from "./alertGroups";
import { AlertHeader, AttackOverviewCard, MitigationsCard, RelatedAlertsCard } from "./AlertDetailSections";
import { AlertMetrics } from "./alertMetrics";

// [M1] Alert detail: one consolidated alert (same type + BSSID across
// sensors), read from the shared per-device alert queries — the same cache
// Threats uses — so it's fresh whether opened from Threats or a link.
// Sections live in AlertDetailSections.tsx, the metrics in alertMetrics.tsx.

export const AlertDetailPage: React.FC = () => {
  const { alertId } = useParams<{ alertId: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  // Threats passes the alert it showed, so the page renders at once.
  const stateAlert = (location.state as { alert?: ConsolidatedAlert } | null)?.alert ?? null;

  // [F5] Shared device list; every enabled device's alerts, dismissed included.
  const { data: allDevices = NO_DEVICES, isLoading: devicesLoading } = useDevices();
  const enabledDevices = useMemo(() => allDevices.filter(d => d.enabled), [allDevices]);
  const enabledIds = useMemo(() => enabledDevices.map(d => d.id), [enabledDevices]);
  const alertQueries = useAlertsPerDevice(enabledIds, false);
  // Changes only when some device's data does (useQueries returns a new array per render).
  const alertsVersion = alertQueries.map(q => q.dataUpdatedAt).join(",");
  const groups = useMemo(() => {
    const perDevice: DeviceAlerts[] = [];
    enabledDevices.forEach((device, i) => {
      const res = alertQueries[i]?.data;
      if (res) perDevice.push({ device, alerts: res.alerts || [] });
    });
    return consolidateAlerts(perDevice);
    // alertQueries is a new array each render; alertsVersion tracks its data.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabledDevices, alertsVersion]);

  const alert = (alertId ? findAlertGroup(groups, alertId) : undefined) ?? stateAlert;
  const loading = !alert && (devicesLoading || alertQueries.some(q => q.isLoading));
  const relatedAlerts = useMemo(() => (alert ? relatedAlertGroups(groups, alert) : []), [groups, alert]);

  // The AP the alert is about, for channel / security / vendor.
  const [apDetail, setApDetail] = useState<AccessPointDetail | null>(null);
  useEffect(() => {
    setApDetail(null);
    if (!alert?.bssid || !alert.bssid.includes(":")) return;
    fetchAccessPointDetail(alert.bssid)
      .then((data: AccessPointDetailResponse) => setApDetail(data?.access_point ?? null))
      .catch(() => {});
  }, [alert?.bssid]);

  const refreshAlerts = () => void queryClient.invalidateQueries({ queryKey: ["alerts"] });

  // Dismiss / delete act on every sensor's copy of the alert.
  const handleDismiss = async () => {
    if (!alert) return;
    try {
      for (const s of alert._source_alerts) {
        await dismissAlert(s.id, s.device_id);
      }
      message.success("Alert dismissed");
    } catch {
      message.error("Failed to dismiss alert");
    } finally {
      refreshAlerts();
    }
  };

  const handleDelete = async () => {
    if (!alert) return;
    try {
      for (const s of alert._source_alerts) {
        await deleteAlert(s.id, s.device_id);
      }
      message.success("Alert deleted");
      refreshAlerts();
      navigate("/defense/threats");
    } catch {
      message.error("Failed to delete alert");
      refreshAlerts();
    }
  };

  if (loading) {
    return (
      <div style={{ padding: 24, textAlign: "center", paddingTop: 100 }}>
        <Spin size="large" />
      </div>
    );
  }

  if (!alert) {
    return (
      <div style={{ padding: 24 }}>
        <Button
          icon={<ArrowLeftOutlined />}
          onClick={() => navigate("/defense/threats")}
          style={{ marginBottom: 16 }}
        >
          Back to Threats
        </Button>
        <Empty description="Alert not found" />
      </div>
    );
  }

  const typeInfo = ALERT_TYPE_INFO[alert.alert_type];
  const severity: Severity = alert.severity || "low";
  const extra = alert.extra || {};

  return (
    // [F6] Keeps its own severity-accent header (no card) by design; the
    // shell already pads the page, so no extra root padding.
    <div style={{ maxWidth: 1000 }}>
      <AlertHeader alert={alert} typeInfo={typeInfo} severity={severity} onDismiss={handleDismiss} onDelete={handleDelete} />
      <Space orientation="vertical" size="large" style={{ width: "100%" }}>
        <AttackOverviewCard alert={alert} typeInfo={typeInfo} severity={severity} apDetail={apDetail} extra={extra} />
        {Object.keys(extra).length > 0 && (
          <Card title="Attack Metrics" size="small">
            <AlertMetrics alertType={alert.alert_type} extra={extra} typeInfo={typeInfo} />
          </Card>
        )}
        {typeInfo && typeInfo.mitigations.length > 0 && <MitigationsCard typeInfo={typeInfo} />}
        {relatedAlerts.length > 0 && <RelatedAlertsCard relatedAlerts={relatedAlerts} />}
      </Space>
    </div>
  );
};
