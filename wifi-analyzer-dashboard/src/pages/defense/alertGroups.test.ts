import { describe, expect, it } from "vitest";
import type { RogueAlert } from "../../services/rogueDetectionApi";
import { consolidateAlerts, findAlertGroup, relatedAlertGroups } from "./alertGroups";

const A = { id: 1, name: "Sensor A" };
const B = { id: 2, name: "Sensor B" };

const raw = (over: Partial<RogueAlert>): RogueAlert =>
  ({
    id: "x",
    alert_type: "evil_twin",
    bssid: "AA:AA:AA:AA:AA:01",
    ssid: "Corp",
    severity: "medium",
    timestamp: "2026-12-03T10:00:00Z",
    dismissed: false,
    details: "",
    ...over,
  }) as RogueAlert;

describe("consolidateAlerts", () => {
  it("groups the same attack on the same BSSID across sensors", () => {
    const groups = consolidateAlerts([
      { device: A, alerts: [raw({ id: "a1" })] },
      { device: B, alerts: [raw({ id: "b1" }), raw({ id: "b2", alert_type: "deauth_flood" })] },
    ]);
    expect(groups).toHaveLength(2);
    const twin = groups.find(g => g.alert_type === "evil_twin")!;
    expect(twin._device_names).toEqual(["Sensor A", "Sensor B"]);
    expect(twin._source_alerts.map(s => `${s.device_id}:${s.id}`)).toEqual(["1:a1", "2:b1"]);
  });

  it("keeps the latest time, the highest severity and the first extra", () => {
    const [g] = consolidateAlerts([
      { device: A, alerts: [raw({ id: "a1", severity: "low", timestamp: "2026-12-03T10:00:00Z" })] },
      {
        device: B,
        alerts: [raw({ id: "b1", severity: "high", timestamp: "2026-12-03T11:00:00Z", extra: { channel: 6 } })],
      },
    ]);
    expect(g.severity).toBe("high");
    expect(g.timestamp).toBe("2026-12-03T11:00:00Z");
    expect(g.extra).toEqual({ channel: 6 });
  });

  it("is dismissed only when every source is", () => {
    const mixed = consolidateAlerts([
      { device: A, alerts: [raw({ id: "a1", dismissed: true })] },
      { device: B, alerts: [raw({ id: "b1", dismissed: false })] },
    ]);
    expect(mixed[0].dismissed).toBe(false);
    const all = consolidateAlerts([
      { device: A, alerts: [raw({ id: "a1", dismissed: true })] },
      { device: B, alerts: [raw({ id: "b1", dismissed: true })] },
    ]);
    expect(all[0].dismissed).toBe(true);
  });

  it("counts a device once even when it reports the attack twice", () => {
    const [g] = consolidateAlerts([{ device: A, alerts: [raw({ id: "a1" }), raw({ id: "a2" })] }]);
    expect(g._device_ids).toEqual([1]);
    expect(g._source_alerts).toHaveLength(2);
  });
});

describe("findAlertGroup / relatedAlertGroups", () => {
  const groups = consolidateAlerts([
    { device: A, alerts: [raw({ id: "a1" }), raw({ id: "a2", alert_type: "deauth_flood" }), raw({ id: "a3", bssid: "BB:BB:BB:BB:BB:02" })] },
    { device: B, alerts: [raw({ id: "b1" })] },
  ]);

  it("finds a group by any of its sources' ids", () => {
    expect(findAlertGroup(groups, "b1")?.alert_type).toBe("evil_twin");
    expect(findAlertGroup(groups, "nope")).toBeUndefined();
  });

  it("lists the other attacks on the same BSSID", () => {
    const twin = findAlertGroup(groups, "a1")!;
    expect(relatedAlertGroups(groups, twin).map(g => g.alert_type)).toEqual(["deauth_flood"]);
  });
});
