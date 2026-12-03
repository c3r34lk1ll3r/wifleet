import { describe, expect, it } from "vitest";
import { csvField, exportFileName, toCsv } from "./exportRows";

describe("csvField", () => {
  it("leaves plain values alone and blanks null / undefined", () => {
    expect(csvField("WPA2")).toBe("WPA2");
    expect(csvField(-63)).toBe("-63");
    expect(csvField(null)).toBe("");
    expect(csvField(undefined)).toBe("");
  });
  it("quotes commas, quotes and line breaks", () => {
    expect(csvField("a,b")).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField("two\nlines")).toBe('"two\nlines"');
  });
  it("joins arrays with '; ' and JSON-encodes objects", () => {
    expect(csvField(["Sensor A", "Sensor B"])).toBe("Sensor A; Sensor B");
    expect(csvField({ a: 1 })).toBe('"{""a"":1}"');
  });
});

describe("toCsv", () => {
  it("writes a header from the union of keys, in first-seen order", () => {
    const csv = toCsv([{ ssid: "Home", channel: 6 }, { ssid: "Office", band: "5" }]);
    expect(csv.split("\r\n")).toEqual(["ssid,channel,band", "Home,6,", "Office,,5", ""]);
  });
  it("handles no rows", () => {
    expect(toCsv([])).toBe("\r\n");
  });
});

describe("exportFileName", () => {
  it("is sortable and has no colons", () => {
    expect(exportFileName("access-points", new Date("2026-12-03T09:05:41Z"))).toBe("access-points-2026-12-03T09-05");
  });
});
