import { describe, expect, it } from "vitest";
import { startSummary } from "./startSummary";
import { buildUnifiedRows, formatElapsed } from "./history";
import type { ActiveAttack } from "../../types/attack";
import type { AttackHistoryEntry } from "../../utils/attackHistory";

const APS = [{ bssid: "AA:BB:CC:DD:EE:01", ssid: "OfficeWiFi", channel: 6 }];
const asMap = (rows: [string, string][]) => Object.fromEntries(rows);

describe("startSummary", () => {
  it("names the AP and client of a deauth, with the AP's channel", () => {
    const s = asMap(startSummary("deauth", { interface: "wlan0mon", bssid: "aa:bb:cc:dd:ee:01", client_mac: "02:C1" }, APS, "Sensor B"));
    expect(s).toEqual({
      Device: "Sensor B",
      Interface: "wlan0mon",
      Target: "OfficeWiFi · aa:bb:cc:dd:ee:01 → client 02:C1",
      Channel: "6",
      Duration: "Continuous, until you stop it",
    });
  });
  it("broadcast deauth with a packet count", () => {
    const s = asMap(startSummary("deauth", { interface: "w", bssid: "11:22", count: 64 }, APS, "A"));
    expect(s.Target).toBe("11:22 → every client");
    expect(s.Duration).toBe("64 packets");
    expect(s.Channel).toBe("The interface's current channel");
  });
  it("beacon flood describes the fake networks", () => {
    expect(asMap(startSummary("beacon_flood", { interface: "w", count: 20, ssid: "Free" }, APS, "A")).Target).toBe('20 fake APs named "Free"');
    expect(asMap(startSummary("beacon_flood", { interface: "w" }, APS, "A")).Target).toBe("50 fake APs with random names");
  });
  it("auth flood with no BSSID targets every AP; WPS runs until the PIN", () => {
    expect(asMap(startSummary("auth_flood", { interface: "w" }, APS, "A")).Target).toBe("Every AP in range");
    expect(asMap(startSummary("wps", { interface: "w", bssid: "x" }, APS, "A")).Duration).toBe("Until the PIN is found, or you stop it");
  });
});

const active = (over: Partial<ActiveAttack>): ActiveAttack => ({ id: "op1", attack_type: "deauth", started_at: "2026-12-03T10:00:00Z", ...over });
const hist = (over: Partial<AttackHistoryEntry>): AttackHistoryEntry => ({
  id: "h1", type: "deauth", params: {}, startedAt: "2026-12-03T09:00:00Z", status: "stopped", ...over,
});

describe("buildUnifiedRows", () => {
  it("running rows come from the agent, enriched by matching history", () => {
    const rows = buildUnifiedRows(
      [active({ id: "op1", _device_id: 2, interface: "wlan0mon" })],
      [hist({ id: "h1", attackId: "op1", status: "running", deviceName: "Sensor B", params: { bssid: "AA", channel: 6 }, startedAt: "2026-12-03T09:59:00Z" })],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "running", deviceId: 2, deviceName: "Sensor B", target: "AA · ch6", iface: "wlan0mon", startedAt: "2026-12-03T09:59:00Z" });
  });
  it("lists rogue-AP operations while running, but never in history", () => {
    const rows = buildUnifiedRows([active({ id: "m", attack_type: "mana" })], [hist({ id: "h", type: "dhcp_server" })]);
    expect(rows.map((r) => r.type)).toEqual(["mana"]);
  });
  it("keeps finished attacks, newest first", () => {
    const rows = buildUnifiedRows([], [
      hist({ id: "old", startedAt: "2026-12-01T00:00:00Z" }),
      hist({ id: "new", startedAt: "2026-12-02T00:00:00Z", status: "failed" }),
    ]);
    expect(rows.map((r) => r.rowKey)).toEqual(["hist-new", "hist-old"]);
  });
});

describe("formatElapsed", () => {
  const t0 = "2026-12-03T10:00:00Z";
  it.each([
    ["2026-12-03T10:00:42Z", "42s"],
    ["2026-12-03T10:03:05Z", "3m 5s"],
    ["2026-12-03T11:12:00Z", "1h 12m"],
  ])("until %s → %s", (stop, label) => {
    expect(formatElapsed(t0, stop)).toBe(label);
  });
});
