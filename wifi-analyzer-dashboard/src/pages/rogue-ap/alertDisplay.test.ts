import { describe, expect, it } from "vitest";
import type { RogueAlert } from "../../services/rogueDetectionApi";
import { alertTypeLabel, orderAlerts } from "./alertDisplay";

const raw = (over: Partial<RogueAlert>): RogueAlert =>
  ({
    id: "x",
    alert_type: "signal_anomaly",
    bssid: "AA:AA:AA:AA:AA:01",
    ssid: "Corp",
    severity: "medium",
    timestamp: "2026-12-03T10:00:00Z",
    dismissed: false,
    details: "",
    ...over,
  }) as RogueAlert;

describe("alertTypeLabel", () => {
  it("maps known types to readable labels", () => {
    expect(alertTypeLabel("evil_twin")).toBe("Evil Twin");
    expect(alertTypeLabel("karma_attack")).toBe("Karma/MANA");
  });

  it("falls back to the raw type for anything unmapped", () => {
    expect(alertTypeLabel("totally_unknown" as RogueAlert["alert_type"])).toBe("totally_unknown");
  });
});

describe("orderAlerts", () => {
  it("surfaces priority threat types first", () => {
    const ordered = orderAlerts([
      raw({ id: "a", alert_type: "signal_anomaly" }),
      raw({ id: "b", alert_type: "evil_twin" }),
      raw({ id: "c", alert_type: "auth_flood" }),
    ]);
    expect(ordered.map(a => a.id)).toEqual(["b", "c", "a"]);
  });

  it("sorts newest-first within the same priority rank", () => {
    const ordered = orderAlerts([
      raw({ id: "old", alert_type: "evil_twin", timestamp: "2026-12-03T10:00:00Z" }),
      raw({ id: "new", alert_type: "evil_twin", timestamp: "2026-12-03T12:00:00Z" }),
    ]);
    expect(ordered.map(a => a.id)).toEqual(["new", "old"]);
  });

  it("does not mutate the input array", () => {
    const input = [raw({ id: "a" }), raw({ id: "b", alert_type: "evil_twin" })];
    const copy = [...input];
    orderAlerts(input);
    expect(input).toEqual(copy);
  });
});
