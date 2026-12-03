import { describe, expect, it } from "vitest";
import { attackLink, cloneAsRogueApLink, deviceIdParam, handshakesForApLink, mapApSecurityToFormValue } from "./deepLinks";

const params = (url: string) => Object.fromEntries(new URL(url, "http://x").searchParams);

describe("attackLink", () => {
  it("targets the AP on the given device, deauth by default", () => {
    const url = attackLink({ bssid: "AA:BB:CC:DD:EE:FF", ssid: "Home", channel: 6 }, { deviceId: 2 });
    expect(url.startsWith("/attacks?")).toBe(true);
    expect(params(url)).toEqual({ attack: "deauth", bssid: "AA:BB:CC:DD:EE:FF", ssid: "Home", channel: "6", device_id: "2" });
  });
  it("carries a client and drops empty values (no channel 0, no device)", () => {
    expect(params(attackLink({ bssid: "AA", channel: 0 }, { client: "11:22" }))).toEqual({ attack: "deauth", bssid: "AA", client: "11:22" });
  });
});

describe("cloneAsRogueApLink", () => {
  it("opens Rogue AP with the AP's identity and the device", () => {
    const url = cloneAsRogueApLink({ bssid: "AA", ssid: "Office", channel: 11, security: "WPA3" }, 1);
    expect(url.startsWith("/rogue-ap?")).toBe(true);
    expect(params(url)).toEqual({ bssid: "AA", ssid: "Office", channel: "11", security: "WPA3", device_id: "1" });
  });
});

it("handshakesForApLink filters Handshakes by BSSID", () => {
  expect(params(handshakesForApLink("AA:BB"))).toEqual({ bssid: "AA:BB" });
});

describe("deviceIdParam", () => {
  it("accepts positive integers only", () => {
    expect(deviceIdParam(new URLSearchParams("device_id=3"))).toBe(3);
    expect(deviceIdParam(new URLSearchParams("device_id=0"))).toBeUndefined();
    expect(deviceIdParam(new URLSearchParams("device_id=abc"))).toBeUndefined();
    expect(deviceIdParam(new URLSearchParams(""))).toBeUndefined();
  });
});

describe("mapApSecurityToFormValue", () => {
  it.each([
    ["WPA2-Enterprise", "wpa-enterprise"],
    ["WPA3-SAE", "wpa3"],
    ["WPA2-PSK", "wpa2"],
    ["WPA/WPA2", "wpa2"],
    ["WPA", "wpa"],
    ["WEP", "wep"],
    ["Open", "open"],
    ["???", undefined],
  ])("%s → %s", (raw, expected) => {
    expect(mapApSecurityToFormValue(raw)).toBe(expected);
  });
});
