// [M1] The dashboard's derived data (split out of index.tsx): pure functions
// over the shared AP / handshake / alert lists, unit-tested in
// dashboardData.test.ts.

import type { AccessPoint } from "../../types/accessPoint";
import type { Handshake } from "../../types/handshake";
import type { RogueAlert } from "../../services/rogueDetectionApi";
import { classifySecurity, SECURITY_LEVELS, type SecurityLevel } from "../../theme/semantic";
import { bandOf, type Band } from "../../utils/formatters";

export const ALERT_TYPE_LABEL: Record<string, string> = {
  evil_twin: "Evil Twin",
  downgrade_attack: "Downgrade",
  suspicious_channel: "Susp. Channel",
  unknown_ssid: "Unknown SSID",
  karma_attack: "Karma/MANA",
};

export interface ActivityItem {
  key: string;
  type: "ap" | "handshake" | "alert";
  text: string;
  timestamp: string;
}

/** APs per channel, ascending by channel. */
export const channelDistribution = (aps: AccessPoint[]) => {
  const counts: Record<number, number> = {};
  aps.forEach(ap => { counts[ap.channel] = (counts[ap.channel] || 0) + 1; });
  return Object.entries(counts)
    .map(([ch, count]) => ({ channel: Number(ch), count }))
    .sort((a, b) => a.channel - b.channel);
};

/**
 * [F2] APs per security level in a fixed strongest→weakest order, levels with
 * no AP left out; `label` is "count (percent%)".
 */
export const securityBreakdown = (aps: AccessPoint[]) => {
  if (aps.length === 0) return [];
  const counts = {} as Record<SecurityLevel, number>;
  aps.forEach(ap => {
    const level = classifySecurity(ap.security);
    counts[level] = (counts[level] || 0) + 1;
  });
  return SECURITY_LEVELS.filter(level => counts[level] > 0).map(level => ({
    type: level,
    count: counts[level],
    label: `${counts[level]} (${Math.round((counts[level] / aps.length) * 100)}%)`,
  }));
};

/** The `n` strongest APs. */
export const strongestAps = (aps: AccessPoint[], n = 5) =>
  [...aps].sort((a, b) => b.signal_strength - a.signal_strength).slice(0, n);

/** APs per band (6 GHz is its own band, not 5 GHz). */
export const bandCounts = (aps: AccessPoint[]): Record<Band, number> => {
  const out: Record<Band, number> = { "2.4": 0, "5": 0, "6": 0 };
  for (const ap of aps) {
    const b = bandOf(ap.frequency);
    if (b) out[b] += 1;
  }
  return out;
};

const newestFirst = (a: { t: string }, b: { t: string }) => new Date(b.t).getTime() - new Date(a.t).getTime();

/**
 * Recent activity: the 5 latest APs (by last seen), handshakes and alerts,
 * merged newest first, at most `limit` items.
 */
export const buildActivityFeed = (
  aps: AccessPoint[],
  handshakes: Handshake[],
  alerts: RogueAlert[],
  limit = 15,
): ActivityItem[] => {
  const latest = <T>(rows: T[], time: (r: T) => string | undefined) =>
    rows
      .filter(r => Boolean(time(r)))
      .map(r => ({ r, t: time(r)! }))
      .sort(newestFirst)
      .slice(0, 5)
      .map(x => x.r);

  const items: ActivityItem[] = [
    ...latest(aps, ap => ap.last_seen).map(ap => ({
      key: `ap-${ap.bssid}`,
      type: "ap" as const,
      text: `AP: ${ap.ssid || "Hidden Network"} · ${ap.bssid} · Ch ${ap.channel}`,
      timestamp: ap.last_seen!,
    })),
    ...latest(handshakes, hs => hs.timestamp).map(hs => ({
      key: `hs-${hs.id}`,
      type: "handshake" as const,
      text: `Handshake: ${hs.ssid} (${hs.capture_type})`,
      timestamp: hs.timestamp,
    })),
    ...latest(alerts, a => a.timestamp).map(alert => {
      const label = ALERT_TYPE_LABEL[alert.alert_type] || alert.alert_type;
      const target = alert.ssid || alert.bssid;
      return {
        key: `alert-${alert.id}`,
        type: "alert" as const,
        text: target ? `Rogue: ${label} · ${target}` : `Rogue: ${label}`,
        timestamp: alert.timestamp,
      };
    }),
  ];
  return items
    .map(i => ({ i, t: i.timestamp }))
    .sort(newestFirst)
    .slice(0, limit)
    .map(x => x.i);
};
