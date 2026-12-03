import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COALESCE_MS, createCoalescer, keysForEvent } from "./invalidation";

describe("keysForEvent", () => {
  it("a new AP refreshes APs and clients for the device and 'all', plus counts", () => {
    expect(keysForEvent("new_access_point", 3)).toEqual([
      ["aps", 3], ["aps", "all"], ["clients", 3], ["clients", "all"], ["stats", 3], ["stats", "all"],
    ]);
  });
  it("handshakes and alerts refresh their own lists", () => {
    expect(keysForEvent("new_handshake", 1)).toContainEqual(["handshakes", 1]);
    expect(keysForEvent("rogue_alert_detected", 1)).toContainEqual(["alerts", "all"]);
  });
  it("other events refresh nothing", () => {
    expect(keysForEvent("rogue_ap_client_connected", 1)).toEqual([]);
  });
});

describe("createCoalescer", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("runs at once, then once more at the end of a burst", () => {
    const run = vi.fn();
    const c = createCoalescer(run);
    for (let i = 0; i < 30; i++) c.trigger(["aps", 1]);
    expect(run).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(COALESCE_MS);
    expect(run).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(COALESCE_MS * 3);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("keeps keys independent", () => {
    const run = vi.fn();
    const c = createCoalescer(run);
    c.trigger(["aps", 1]);
    c.trigger(["aps", 2]);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("a lone trigger runs once; dispose cancels a pending trailing run", () => {
    const run = vi.fn();
    const c = createCoalescer(run);
    c.trigger(["aps", 1]);
    vi.advanceTimersByTime(COALESCE_MS * 2);
    expect(run).toHaveBeenCalledTimes(1);
    c.trigger(["aps", 1]);
    c.trigger(["aps", 1]);
    c.dispose();
    vi.advanceTimersByTime(COALESCE_MS * 2);
    expect(run).toHaveBeenCalledTimes(2);
  });
});
