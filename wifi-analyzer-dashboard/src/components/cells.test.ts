import { describe, expect, it } from "vitest";
import { signalLevel } from "./cells";
import { bandOf } from "../utils/formatters";

describe("signalLevel", () => {
  it.each([
    [-40, 4, "Excellent"],
    [-50, 4, "Excellent"],
    [-60, 3, "Good"],
    [-75, 2, "Weak"],
    [-90, 1, "Poor"],
  ])("%d dBm → %d bars, %s", (dbm, bars, label) => {
    expect(signalLevel(dbm)).toEqual({ bars, label });
  });
});

describe("bandOf", () => {
  it.each([
    [2437, "2.4"],
    [5180, "5"],
    [5955, "6"],
    [0, undefined],
  ])("%d MHz → %s", (mhz, band) => {
    expect(bandOf(mhz)).toBe(band);
  });
});
