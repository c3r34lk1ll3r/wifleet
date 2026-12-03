import React, { useState, useEffect, useCallback } from "react";
import { useGetIdentity } from "@refinedev/core";
import {
  Card,
  Typography,
  message,
  Button,
  Tag,
  Switch,
  Collapse,
} from "antd";
import {
  ReloadOutlined,
  SaveOutlined,
} from "@ant-design/icons";
import { AuthUser } from "../../services/authProvider";
import {
  getDetectionConfig,
  updateDetectionConfig,
  RogueDetectionConfig,
} from "../../services/rogueDetectionApi";

import { useSemanticColors } from "../../theme/semantic";
import { NO_DEVICES, useDevices } from "../../hooks/queries";
import { CATEGORIES, DEFAULT_CONFIG, DetectionRow, type DetectionCategory } from "./detectionCatalog";

// [M1] Defense Config → Detection Settings tab (split out of config.tsx): the
// detectors by category, their thresholds, and saving to one or all devices.

const { Text } = Typography;

export const DetectionTab: React.FC = () => {
  const sc = useSemanticColors();
  const { data: user } = useGetIdentity<AuthUser>();
  // [F5] Shared device list.
  const { data: allDevices = NO_DEVICES } = useDevices();

  // Config — device selection is per-tab (detection settings)
  const [configDeviceId, setConfigDeviceId] = useState<number | "all" | undefined>(undefined);
  const [config, setConfig] = useState<RogueDetectionConfig>(DEFAULT_CONFIG);
  const [configLoading, setConfigLoading] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);

  useEffect(() => {
    if (allDevices.length > 0) setConfigDeviceId(prev => prev ?? "all");
  }, [allDevices]);

  const loadConfig = useCallback(async () => {
    if (!user) return;
    setConfigLoading(true);
    try {
      const deviceId = configDeviceId === "all"
        ? allDevices.find(d => d.enabled)?.id
        : configDeviceId;
      const cfg = await getDetectionConfig(deviceId);
      setConfig({ ...DEFAULT_CONFIG, ...cfg });
    } catch (err) {
      message.error((err as Error).message || "Failed to load detection config");
    } finally {
      setConfigLoading(false);
    }
  }, [user?.id, configDeviceId, allDevices]);

  useEffect(() => { loadConfig(); }, [loadConfig]);

  // Config actions

  const handleSaveConfig = async () => {
    if (!user) return;
    setSavingConfig(true);
    try {
      if (configDeviceId === "all") {
        const enabledDevices = allDevices.filter(d => d.enabled);
        const results = await Promise.allSettled(
          enabledDevices.map(d => updateDetectionConfig(config, d.id))
        );
        const failed = results.filter(r => r.status === "rejected").length;
        if (failed > 0) {
          message.warning(`Saved to ${enabledDevices.length - failed}/${enabledDevices.length} devices`);
        } else {
          message.success(`Configuration saved to all ${enabledDevices.length} devices`);
        }
      } else {
        const updated = await updateDetectionConfig(config, configDeviceId);
        setConfig({ ...DEFAULT_CONFIG, ...updated });
        message.success("Configuration saved");
      }
    } catch (err) {
      message.error((err as Error).message || "Failed to save config");
    } finally {
      setSavingConfig(false);
    }
  };

  const updateConfigField = (key: keyof RogueDetectionConfig, value: any) => {
    setConfig(c => ({ ...c, [key]: value }));
  };

  // Compute enabled counts per category
  const getCategoryCounts = (cat: DetectionCategory) => {
    const total = cat.items.length;
    const enabled = cat.items.filter(i => config[i.key] as boolean).length;
    return { total, enabled };
  };

  // Toggle all detections in a category on or off
  const toggleCategory = (cat: DetectionCategory, enable: boolean) => {
    setConfig(c => {
      const updates: Partial<RogueDetectionConfig> = {};
      for (const item of cat.items) {
        (updates as any)[item.key] = enable;
      }
      return { ...c, ...updates };
    });
  };

  return (
      <div>
        {/* Device selector for detection config */}
        <div style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          background: sc.token.colorFillQuaternary,
          borderRadius: 8,
          padding: "10px 16px",
          border: `1px solid ${sc.token.colorBorderSecondary}`,
          marginBottom: 16,
        }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Text type="secondary" style={{ fontSize: 13 }}>Configure for:</Text>
            <Tag
              color={configDeviceId === "all" ? "blue" : "default"}
              style={{ cursor: "pointer", fontSize: 12, margin: 0 }}
              onClick={() => setConfigDeviceId("all")}
            >
              All devices
            </Tag>
            {allDevices.filter(d => d.enabled).map(d => (
              <Tag
                key={d.id}
                color={configDeviceId === d.id ? "blue" : "default"}
                style={{ cursor: "pointer", fontSize: 12, margin: 0 }}
                onClick={() => setConfigDeviceId(d.id)}
              >
                {d.name}
              </Tag>
            ))}
          </div>
          <Button
            icon={<ReloadOutlined />}
            size="small"
            onClick={loadConfig}
            loading={configLoading}
          >
            Refresh
          </Button>
        </div>

        {/* Unknown SSID toggle */}
        <Card size="small" style={{ marginBottom: 16 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <Text strong>Alert on Unknown SSIDs</Text>
              <br />
              <Text type="secondary" style={{ fontSize: 12 }}>
                When enabled and the whitelist is non-empty, any SSID not in the whitelist
                triggers an <Tag color="gold" style={{ margin: 0, fontSize: 10 }}>unknown_ssid</Tag> alert.
              </Text>
            </div>
            <Switch
              checked={config.alert_unknown_ssids}
              onChange={(val) => updateConfigField("alert_unknown_ssids", val)}
            />
          </div>
        </Card>

        {/* Detection categories */}
        <Collapse
          defaultActiveKey={CATEGORIES.map(c => c.key)}
          style={{ background: "transparent", border: "none" }}
          items={CATEGORIES.map((cat) => {
            const { total, enabled } = getCategoryCounts(cat);
            return {
              key: cat.key,
              style: { marginBottom: 12, borderRadius: 8, border: `1px solid ${sc.token.colorBorderSecondary}`, overflow: "hidden" },
              label: (
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <span style={{ color: sc.accent(cat.accent), fontSize: 16 }}>{cat.icon}</span>
                  <div>
                    <Text strong>{cat.label}</Text>
                    <Text type="secondary" style={{ fontSize: 12, marginLeft: 8 }}>
                      {cat.description}
                    </Text>
                  </div>
                  <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 8 }}>
                    <Tag
                      color={enabled === total ? "green" : enabled === 0 ? "default" : "blue"}
                      style={{ borderRadius: 10, fontSize: 11, margin: 0 }}
                    >
                      {enabled}/{total} active
                    </Tag>
                    <Switch
                      size="small"
                      checked={enabled > 0}
                      onChange={(checked, e) => {
                        e.stopPropagation();
                        toggleCategory(cat, checked);
                      }}
                    />
                  </div>
                </div>
              ),
              children: (
                <div>
                  {cat.items.map((item) => (
                    <DetectionRow
                      key={item.key}
                      item={item}
                      config={config}
                      updateConfig={updateConfigField}
                    />
                  ))}
                </div>
              ),
            };
          })}
        />

        {/* Sticky save bar */}
        <div style={{
          position: "sticky",
          bottom: 0,
          background: sc.token.colorBgContainer,
          padding: "12px 0",
          borderTop: `1px solid ${sc.token.colorBorderSecondary}`,
          marginTop: 16,
          zIndex: 10,
        }}>
          <Button
            type="primary"
            icon={<SaveOutlined />}
            onClick={handleSaveConfig}
            loading={savingConfig}
            size="large"
          >
            Save Configuration
          </Button>
          <Text type="secondary" style={{ marginLeft: 12, fontSize: 12 }}>
            Saving to: <Text strong style={{ fontSize: 12 }}>{configDeviceId === "all" ? "All devices" : allDevices.find(d => d.id === configDeviceId)?.name || "selected device"}</Text>
          </Text>
        </div>
      </div>
  );
};
