// [W2 / M1] What the start confirmation says: device, interface, target,
// channel and duration of an attack, from the form values. Pure (tested).

import type { AttackType } from "../../types/attack";

export interface SummaryAp {
  bssid: string;
  ssid?: string;
  channel?: number;
}

export const startSummary = (
  attackType: AttackType,
  values: Record<string, unknown>,
  accessPoints: SummaryAp[],
  deviceName: string | undefined,
): [label: string, value: string][] => {
  const bssid = (values.bssid || values.target_bssid || undefined) as string | undefined;
  const ap = bssid ? accessPoints.find((a) => a.bssid.toLowerCase() === String(bssid).toLowerCase()) : undefined;
  const target =
    attackType === "beacon_flood"
      ? `${values.count ?? 50} fake APs${values.ssid ? ` named "${values.ssid}"` : " with random names"}`
      : bssid
        ? `${ap?.ssid ? `${ap.ssid} · ` : ""}${bssid}${
            attackType === "deauth" ? (values.client_mac ? ` → client ${values.client_mac}` : " → every client") : ""
          }`
        : "Every AP in range";
  const channel = (values.channel as number | undefined) ?? ap?.channel;
  const duration =
    attackType === "deauth" && values.count
      ? `${values.count} packets`
      : attackType === "wps"
        ? "Until the PIN is found, or you stop it"
        : "Continuous, until you stop it";
  return [
    ["Device", deviceName ?? "—"],
    ["Interface", String(values.interface ?? "—")],
    ["Target", target],
    ["Channel", channel ? String(channel) : "The interface's current channel"],
    ["Duration", duration],
  ];
};
