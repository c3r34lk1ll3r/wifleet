// [U1] UI for the global device scope (contexts/DeviceScopeContext.tsx):
// - DeviceScopeSelect: the header picker ("All devices" / each sensor).
// - ChooseDevice: shown by pages that act on one device while the scope is
//   "All"; picking a device sets the global scope.
// - DevicesTag: names the device(s) a merged row came from.
// - useScopeTargets / runOnDevices / groupByDevice: which devices a write
//   action (delete one / selected / all) goes to in the current scope.

import React from "react";
import { Button, Card, Empty, Select, Space, Tag, Tooltip, Typography } from "antd";
import { ClusterOutlined, SettingOutlined } from "@ant-design/icons";
import { useNavigate } from "react-router-dom";
import { useDeviceScope, type DeviceScope } from "../contexts/DeviceScopeContext";

const { Text } = Typography;

/** Header picker. Hidden with fewer than two enabled devices (nothing to pick). */
export const DeviceScopeSelect: React.FC<{ compact?: boolean }> = ({ compact }) => {
  const { scope, setScope, devices, isMulti } = useDeviceScope();
  if (!isMulti) return null;
  const options = [
    { value: "all", label: compact ? `All (${devices.length})` : `All devices (${devices.length})` },
    ...devices.map((d) => ({ value: String(d.id), label: d.name })),
  ];
  return (
    <Select
      size="small"
      value={String(scope)}
      onChange={(v) => setScope(v === "all" ? "all" : (Number(v) as DeviceScope))}
      options={options}
      aria-label="Device scope: which device the pages show and act on"
      popupMatchSelectWidth={false}
      style={{ width: compact ? 120 : 170, flexShrink: 0 }}
      prefix={compact ? undefined : <ClusterOutlined />}
    />
  );
};

/**
 * For pages that act on one device (attacks, rogue AP, device controls) while
 * the scope is "All". `what` completes "… works on one device at a time".
 */
export const ChooseDevice: React.FC<{ what: string; bare?: boolean }> = ({ what, bare }) => {
  const { devices, setScope, loading } = useDeviceScope();
  const navigate = useNavigate();
  if (!loading && devices.length === 0) {
    return (
      <Card>
        <Empty description="No enabled device. Add or enable one on the Devices page.">
          <Button icon={<SettingOutlined />} onClick={() => navigate("/devices")}>
            Open Devices
          </Button>
        </Empty>
      </Card>
    );
  }
  const body = (
      <Space orientation="vertical" size={12}>
        <Text>
          {what} works on one device at a time. Choose the device; the header's device scope switches to it
          for every page.
        </Text>
        <Space wrap>
          {devices.map((d) => (
            <Button key={d.id} type="primary" ghost onClick={() => setScope(d.id)} loading={loading}>
              {d.name}
            </Button>
          ))}
        </Space>
      </Space>
  );
  return bare ? body : <Card>{body}</Card>;
};

/** The device(s) a merged row was seen by (`_detected_by`, else `_device_id`). */
export const DevicesTag: React.FC<{ ids?: number[] }> = ({ ids }) => {
  const { deviceName } = useDeviceScope();
  if (!ids || ids.length === 0) return <Text type="secondary">—</Text>;
  if (ids.length === 1) return <Tag>{deviceName(ids[0])}</Tag>;
  return (
    <Tooltip title={ids.map(deviceName).join(", ")}>
      <Tag color="blue">{ids.length} devices</Tag>
    </Tooltip>
  );
};

/** Device ids a merged row lives on: delete it from each of them. */
export const rowDevices = (row: { _detected_by?: number[]; _best_device_id?: number; _device_id?: number }): number[] =>
  row._detected_by?.length
    ? Array.from(new Set(row._detected_by))
    : row._best_device_id !== undefined
      ? [row._best_device_id]
      : row._device_id !== undefined
        ? [row._device_id]
        : [];

/**
 * Targets for write actions in the current scope ([U1], [T4]):
 * - a device scope acts on that device only, even for rows other devices saw;
 * - "All" acts on every enabled device (bulk) or every device that saw the row.
 */
export const useScopeTargets = () => {
  const { scope, deviceId, devices, deviceName } = useDeviceScope();
  const all = scope === "all";
  return {
    all,
    /** Devices a "delete all" / bulk action covers. */
    targetIds: all ? devices.map((d) => d.id) : deviceId !== undefined ? [deviceId] : [],
    /** For confirmations: "Sensor A" or "every device (Sensor A, Sensor B)". */
    label: all ? `every device (${devices.map((d) => d.name).join(", ")})` : deviceName(deviceId ?? -1),
    /** Devices to delete one row from. */
    rowTargets: (row: Parameters<typeof rowDevices>[0]) =>
      all ? rowDevices(row) : deviceId !== undefined ? [deviceId] : [],
    deviceName,
  };
};

/** Run `action` on each device in parallel; returns the ids that failed. */
export const runOnDevices = async (ids: number[], action: (id: number) => Promise<unknown>): Promise<number[]> => {
  const results = await Promise.allSettled(ids.map((id) => action(id)));
  return ids.filter((_, i) => results[i].status === "rejected");
};

/** Group rows by the device(s) they should be acted on. */
export const groupByDevice = <T,>(rows: T[], targets: (row: T) => number[]): Map<number, T[]> => {
  const m = new Map<number, T[]>();
  for (const row of rows) for (const id of targets(row)) m.set(id, [...(m.get(id) ?? []), row]);
  return m;
};
