// [W1] Links that open an action page pre-filled for a target, and on the
// device that should act (the sensor that saw it). Pages read them once and
// then clear the query string (Offensive Tools, Rogue AP).

export interface TargetAp {
  bssid: string;
  ssid?: string;
  channel?: number;
  security?: string;
}

const qs = (params: Record<string, string | number | undefined | null>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  return p.toString();
};

/** Offensive Tools with an attack tab pre-filled (deauth by default). */
export const attackLink = (
  ap: TargetAp,
  opts: { attack?: string; client?: string; deviceId?: number } = {},
) =>
  `/offensive-tools?${qs({
    attack: opts.attack ?? "deauth",
    bssid: ap.bssid,
    ssid: ap.ssid,
    channel: ap.channel && ap.channel > 0 ? ap.channel : undefined,
    client: opts.client,
    device_id: opts.deviceId,
  })}`;

/** Rogue AP configured as a clone of `ap` (SSID, channel, security). */
export const cloneAsRogueApLink = (ap: TargetAp, deviceId?: number) =>
  `/rogue-ap?${qs({
    bssid: ap.bssid,
    ssid: ap.ssid,
    channel: ap.channel && ap.channel > 0 ? ap.channel : undefined,
    security: ap.security,
    device_id: deviceId,
  })}`;

/** Handshakes list filtered to one AP. */
export const handshakesForApLink = (bssid: string) => `/handshakes?${qs({ bssid })}`;

/** Read a positive integer device id from a query string. */
export const deviceIdParam = (params: URLSearchParams): number | undefined => {
  const n = Number(params.get("device_id"));
  return Number.isInteger(n) && n > 0 ? n : undefined;
};

/** Map agent security strings ("WPA2", "WPA3-SAE", "Open", …) to the Rogue AP
 *  form's security values. Unknown → undefined. */
export const mapApSecurityToFormValue = (raw: string | undefined | null): string | undefined => {
  if (!raw) return undefined;
  const s = raw.toLowerCase();
  if (s.includes("eap") || s.includes("enterprise") || s.includes("802.1x")) return "wpa-enterprise";
  if (s.includes("wpa3") || s.includes("sae")) return "wpa3";
  if (s.includes("wpa2")) return "wpa2";
  if (s.includes("wpa")) return "wpa";
  if (s.includes("wep")) return "wep";
  if (s.includes("open") || s === "none" || s === "") return "open";
  return undefined;
};
