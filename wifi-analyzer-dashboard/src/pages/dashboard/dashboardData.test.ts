import { describe, expect, it } from "vitest";
import type { AccessPoint } from "../../types/accessPoint";
import type { Handshake } from "../../types/handshake";
import type { RogueAlert } from "../../services/rogueDetectionApi";
import {
  bandCounts,
  buildActivityFeed,
  channelDistribution,
  securityBreakdown,
  strongestAps,
} from "./dashboardData";

const ap = (over: Partial<AccessPoint>): AccessPoint =>
  ({ bssid: "AA:AA:AA:AA:AA:01", ssid: "Net", channel: 6, frequency: 2437, signal_strength: -60, security: "WPA2", ...over }) as AccessPoint;

describe("channelDistribution", () => {
  it("counts APs per channel in channel order", () => {
    const aps = [ap({ channel: 36 }), ap({ channel: 1 }), ap({ channel: 36 })];
    expect(channelDistribution(aps)).toEqual([
      { channel: 1, count: 1 },
      { channel: 36, count: 2 },
    ]);
  });
});

describe("securityBreakdown", () => {
  it("is empty without APs", () => {
    expect(securityBreakdown([])).toEqual([]);
  });
  it("labels counts with a rounded percentage and skips empty levels", () => {
    const rows = securityBreakdown([ap({ security: "Open" }), ap({ security: "WPA2" }), ap({ security: "WPA2" })]);
    expect(rows.map(r => r.count).reduce((a, b) => a + b, 0)).toBe(3);
    expect(rows.every(r => r.count > 0)).toBe(true);
    const twoThirds = rows.find(r => r.count === 2)!;
    expect(twoThirds.label).toBe("2 (67%)");
  });
});

describe("strongestAps", () => {
  it("returns the n strongest without mutating the input", () => {
    const aps = [ap({ bssid: "a", signal_strength: -80 }), ap({ bssid: "b", signal_strength: -40 }), ap({ bssid: "c", signal_strength: -60 })];
    expect(strongestAps(aps, 2).map(a => a.bssid)).toEqual(["b", "c"]);
    expect(aps[0].bssid).toBe("a");
  });
});

describe("bandCounts", () => {
  it("counts 6 GHz on its own, not as 5 GHz", () => {
    const aps = [ap({ frequency: 2412 }), ap({ frequency: 5180 }), ap({ frequency: 5955 }), ap({ frequency: 6115 })];
    expect(bandCounts(aps)).toEqual({ "2.4": 1, "5": 1, "6": 2 });
  });
  it("ignores APs without a frequency", () => {
    expect(bandCounts([ap({ frequency: 0 })])).toEqual({ "2.4": 0, "5": 0, "6": 0 });
  });
});

describe("buildActivityFeed", () => {
  const hs = (id: string, timestamp: string) => ({ id, timestamp, ssid: "Net", capture_type: "full" }) as Handshake;
  const alert = (id: string, timestamp: string, over: Partial<RogueAlert> = {}) =>
    ({ id, timestamp, alert_type: "evil_twin", ssid: "Corp", bssid: "BB:BB:BB:BB:BB:01", ...over }) as RogueAlert;

  it("merges the three sources newest first", () => {
    const feed = buildActivityFeed(
      [ap({ last_seen: "2026-12-03T10:00:00Z" })],
      [hs("h1", "2026-12-03T12:00:00Z")],
      [alert("a1", "2026-12-03T11:00:00Z")],
    );
    expect(feed.map(i => i.type)).toEqual(["handshake", "alert", "ap"]);
    expect(feed[1].text).toBe("Rogue: Evil Twin · Corp");
  });

  it("takes at most 5 per source and skips APs never seen", () => {
    const aps = Array.from({ length: 8 }, (_, i) => ap({ bssid: `ap${i}`, last_seen: `2026-12-03T10:0${i}:00Z` }));
    const feed = buildActivityFeed([...aps, ap({ bssid: "never", last_seen: undefined })], [], []);
    expect(feed).toHaveLength(5);
    expect(feed[0].key).toBe("ap-ap7");
    expect(feed.some(i => i.key === "ap-never")).toBe(false);
  });

  it("falls back to the BSSID and the raw type for unknown alerts", () => {
    const feed = buildActivityFeed([], [], [alert("a2", "2026-12-03T10:00:00Z", { ssid: "", alert_type: "probe_flood" as RogueAlert["alert_type"] })]);
    expect(feed[0].text).toBe("Rogue: probe_flood · BB:BB:BB:BB:BB:01");
  });
});
