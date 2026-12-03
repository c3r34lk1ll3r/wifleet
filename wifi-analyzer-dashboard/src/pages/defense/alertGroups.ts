// [M1] One attack seen by several sensors is one alert: raw per-device alerts
// grouped by (alert_type, bssid). Shared by Threats and the alert detail page
// (they used to keep diverging copies), unit-tested in alertGroups.test.ts.

import type { RogueAlert } from "../../services/rogueDetectionApi";

export interface SourceAlert {
  id: string;
  device_id: number;
  device_name: string;
}

export interface ConsolidatedAlert extends RogueAlert {
  _device_names: string[];
  _device_ids: number[];
  /** The raw alerts behind this one, one per device report (dismiss / delete each). */
  _source_alerts: SourceAlert[];
}

export interface DeviceAlerts {
  device: { id: number; name: string };
  alerts: RogueAlert[];
}

const SEVERITY_RANK: Record<string, number> = { high: 3, medium: 2, low: 1 };

/**
 * Groups raw alerts by (alert_type, bssid). A group takes the latest
 * timestamp, the highest severity, the first non-empty `extra`, and is
 * dismissed only when every source is.
 */
export const consolidateAlerts = (perDevice: DeviceAlerts[]): ConsolidatedAlert[] => {
  const groups = new Map<string, ConsolidatedAlert>();
  for (const { device, alerts } of perDevice) {
    for (const a of alerts) {
      const source = { id: a.id, device_id: device.id, device_name: device.name };
      const key = `${a.alert_type}::${a.bssid}`;
      const g = groups.get(key);
      if (!g) {
        groups.set(key, { ...a, _device_names: [device.name], _device_ids: [device.id], _source_alerts: [source] });
        continue;
      }
      if (!g._device_ids.includes(device.id)) {
        g._device_ids.push(device.id);
        g._device_names.push(device.name);
      }
      g._source_alerts.push(source);
      if (new Date(a.timestamp) > new Date(g.timestamp)) g.timestamp = a.timestamp;
      if ((SEVERITY_RANK[a.severity] || 0) > (SEVERITY_RANK[g.severity] || 0)) g.severity = a.severity;
      if (!a.dismissed) g.dismissed = false;
      if (!g.extra && a.extra) g.extra = a.extra;
    }
  }
  return Array.from(groups.values());
};

/** The group holding the alert with this id (a group's own id or any source's). */
export const findAlertGroup = (groups: ConsolidatedAlert[], id: string) =>
  groups.find(g => g.id === id || g._source_alerts.some(s => s.id === id));

/** Other groups about the same BSSID. */
export const relatedAlertGroups = (groups: ConsolidatedAlert[], alert: ConsolidatedAlert) =>
  groups.filter(g => g.bssid === alert.bssid && g.alert_type !== alert.alert_type);
