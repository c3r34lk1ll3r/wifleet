// [U2] Telling "offline" apart from "empty".
//
// - useScopeHealth(): reachability of the devices in the current scope (one
//   device, or every enabled one), from the header's shared ping / info polls.
// - DeviceHealthBanner: "Sensor A unreachable · last seen 3 min ago [Retry]
//   [Edit device]", rendered by PageContainer on every page.
// - offlineEmptyText(): what an empty table should say when the reason is an
//   unreachable device rather than nothing captured yet.

import React from "react";
import { Alert, Button, Space, Typography } from "antd";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { useDeviceScope } from "../contexts/DeviceScopeContext";
import { APP_QUERY_ROOTS, qk, useDevicesHealth, type DeviceHealth } from "../hooks/queries";
import type { DevicePublic } from "../services/deviceApi";
import { RelativeTime } from "./RelativeTime";

const { Text } = Typography;

export interface ScopeHealth {
  /** In-scope devices with their health. */
  items: (DeviceHealth & { device: DevicePublic })[];
  offline: DevicePublic[];
  /** Every in-scope device is known to be offline (and there is at least one). */
  allOffline: boolean;
  /** Some, but not all, in-scope devices are offline: totals are partial. */
  partial: boolean;
}

export const useScopeHealth = (): ScopeHealth => {
  const { devices, deviceId } = useDeviceScope();
  const inScope = deviceId === undefined ? devices : devices.filter((d) => d.id === deviceId);
  const health = useDevicesHealth(inScope.map((d) => d.id));
  const items = inScope.map((device, i) => ({ ...health[i], device }));
  const offline = items.filter((h) => h.online === false).map((h) => h.device);
  return {
    items,
    offline,
    allOffline: items.length > 0 && offline.length === items.length,
    partial: offline.length > 0 && offline.length < items.length,
  };
};

/** Empty-table text when unreachable devices explain the emptiness, else null. */
export const offlineEmptyText = (health: ScopeHealth, what: string): string | null => {
  if (!health.allOffline) return null;
  const names = health.offline.map((d) => d.name).join(", ");
  return `Can't load ${what}: ${names} ${health.offline.length > 1 ? "are" : "is"} offline.`;
};

export const DeviceHealthBanner: React.FC = () => {
  const health = useScopeHealth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [retrying, setRetrying] = React.useState(false);
  if (health.offline.length === 0) return null;

  const offlineItems = health.items.filter((h) => h.online === false);
  const retry = async () => {
    setRetrying(true);
    try {
      // Re-check the devices, then refresh whatever data they feed.
      await Promise.all(offlineItems.map((h) => queryClient.refetchQueries({ queryKey: qk.device(h.id) })));
      await queryClient.invalidateQueries({
        predicate: (q) => APP_QUERY_ROOTS.has(q.queryKey[0]) && q.queryKey[0] !== "device",
      });
    } finally {
      setRetrying(false);
    }
  };

  return (
    <Alert
      type={health.allOffline ? "error" : "warning"}
      showIcon
      role="status"
      title={
        health.allOffline
          ? offlineItems.length === 1
            ? `${offlineItems[0].device.name} is unreachable`
            : "No device in scope is reachable"
          : "Some devices are unreachable: totals and lists only include the devices that answered"
      }
      description={
        <Space orientation="vertical" size={2}>
          {offlineItems.map((h) => (
            <Text key={h.id}>
              <strong>{h.device.name}</strong> unreachable ·{" "}
              {h.lastSeen ? (
                <>last seen <RelativeTime value={h.lastSeen} /></>
              ) : (
                "not reached since this page opened"
              )}
            </Text>
          ))}
        </Space>
      }
      action={
        <Space orientation="vertical">
          <Button size="small" onClick={retry} loading={retrying}>
            Retry
          </Button>
          <Button
            size="small"
            type="text"
            onClick={() => navigate(offlineItems.length === 1 ? `/devices/${offlineItems[0].id}` : "/devices")}
          >
            {offlineItems.length === 1 ? "Open device" : "Devices"}
          </Button>
        </Space>
      }
    />
  );
};
