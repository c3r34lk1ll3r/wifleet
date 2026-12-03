// [M1] The Attacks page's running list + local history merged into one row
// model (pure, tested): the agent's active operations are the truth for what
// runs; the browser's history adds what ran before and what failed.

import type { ActiveAttack } from "../../types/attack";
import type { AttackHistoryEntry } from "../../utils/attackHistory";

/** Rogue AP / DHCP processes: managed on /rogue-ap, kept out of history. */
export const ROGUE_AP_FAMILY: ReadonlySet<string> = new Set(["mana", "evil_twin", "dhcp_server"]);

export interface UnifiedRow {
  rowKey: string;
  type: string;
  status: AttackHistoryEntry["status"];
  deviceId?: number;
  deviceName?: string;
  target?: string;
  startedAt: string;
  stoppedAt?: string;
  attackId?: string;
  /** Running rows: the agent's interface (some types stop by interface). */
  iface?: string | null;
}

const describeParams = (p: Record<string, unknown> | undefined): string | undefined => {
  if (!p) return undefined;
  const parts = [p.bssid, p.ssid, p.interface, p.channel ? `ch${p.channel}` : undefined].filter(Boolean).map(String);
  return parts.length > 0 ? parts.join(" · ") : undefined;
};

export const buildUnifiedRows = (active: ActiveAttack[], history: AttackHistoryEntry[]): UnifiedRow[] => {
  const historyByAttackId = new Map<string, AttackHistoryEntry>();
  for (const h of history) if (h.attackId) historyByAttackId.set(h.attackId, h);

  const rows: UnifiedRow[] = [];
  const seen = new Set<string>();

  // Running: every operation the agents report (rogue-AP ones too, so the
  // strip matches the header's count), with device / target from history.
  for (const a of active) {
    seen.add(a.id);
    const match = historyByAttackId.get(a.id);
    rows.push({
      rowKey: `live-${a.id}`,
      type: a.attack_type,
      status: "running",
      deviceId: a._device_id ?? match?.deviceId,
      deviceName: a._device_name ?? match?.deviceName,
      target: a.target ?? describeParams(match?.params as Record<string, unknown> | undefined),
      startedAt: match?.startedAt ?? a.started_at,
      attackId: a.id,
      iface: a.interface,
    });
  }

  // History: stopped / failed, and "running" entries the agent hasn't listed
  // yet (the page reconciles those).
  for (const h of history) {
    if (ROGUE_AP_FAMILY.has(String(h.type))) continue;
    if (h.attackId && seen.has(h.attackId)) continue;
    rows.push({
      rowKey: `hist-${h.id}`,
      type: String(h.type),
      status: h.status,
      deviceId: h.deviceId,
      deviceName: h.deviceName,
      target: describeParams(h.params as Record<string, unknown> | undefined),
      startedAt: h.startedAt,
      stoppedAt: h.stoppedAt,
      attackId: h.attackId,
    });
  }

  return rows.sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime());
};

/** "42s", "3m 5s", "1h 12m". */
export const formatElapsed = (startedAt: string, stoppedAt?: string, now = Date.now()): string => {
  const end = stoppedAt ? new Date(stoppedAt).getTime() : now;
  const secs = Math.max(0, Math.floor((end - new Date(startedAt).getTime()) / 1000));
  if (secs < 60) return `${secs}s`;
  if (secs < 3600) return `${Math.floor(secs / 60)}m ${secs % 60}s`;
  return `${Math.floor(secs / 3600)}h ${Math.floor((secs % 3600) / 60)}m`;
};
