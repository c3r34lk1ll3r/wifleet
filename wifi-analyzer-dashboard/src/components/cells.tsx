// [T3] Table cells that look and behave the same on every list.
//
// - SignalCell: four bars plus "-63 dBm", coloured by the signal scale and
//   labelled (Excellent / Good / Weak / Poor), so colour is never alone.
// - MacCell: the MAC in code style with a copy button, and the vendor (OUI)
//   or "randomized" underneath.
// - BandTag: 2.4 / 5 / 6 GHz.
// Relative times use RelativeTime (absolute time on hover).

import React from "react";
import { Space, Tag, Tooltip, Typography } from "antd";
import { SIGNAL_THRESHOLDS, useSemanticColors } from "../theme/semantic";
import { lookupVendor } from "../utils/oui";
import { BAND_LABEL, bandOf } from "../utils/formatters";

const { Text } = Typography;

/** Bars lit (1–4) and the label for a signal level. */
export const signalLevel = (dbm: number): { bars: number; label: string } => {
  const i = SIGNAL_THRESHOLDS.findIndex((t) => dbm >= t.dbm);
  return i === -1 ? { bars: 1, label: "Poor" } : { bars: 4 - i, label: SIGNAL_THRESHOLDS[i].label };
};

export const SignalCell: React.FC<{ dbm: number | null | undefined }> = ({ dbm }) => {
  const sc = useSemanticColors();
  if (dbm === null || dbm === undefined || Number.isNaN(dbm)) return <Text type="secondary">—</Text>;
  const { bars, label } = signalLevel(dbm);
  const color = sc.signal(dbm);
  return (
    <Tooltip title={`${label} signal`}>
      <span
        role="img"
        aria-label={`${dbm} dBm, ${label.toLowerCase()} signal`}
        style={{ display: "inline-flex", alignItems: "center", gap: 6, whiteSpace: "nowrap" }}
      >
        <span aria-hidden style={{ display: "inline-flex", alignItems: "flex-end", gap: 2, height: 14 }}>
          {[1, 2, 3, 4].map((b) => (
            <span
              key={b}
              style={{
                width: 3,
                height: 3 + b * 2.75,
                borderRadius: 1,
                background: b <= bars ? color : sc.token.colorFillSecondary,
              }}
            />
          ))}
        </span>
        <Text style={{ fontVariantNumeric: "tabular-nums" }}>{dbm} dBm</Text>
      </span>
    </Tooltip>
  );
};

export const MacCell: React.FC<{
  mac: string;
  /** Vendor from the agent; falls back to the bundled OUI table. */
  vendor?: string | null;
  randomized?: boolean;
}> = ({ mac, vendor, randomized }) => {
  const v = vendor && vendor !== "Unknown" ? vendor : lookupVendor(mac);
  return (
    <Space orientation="vertical" size={0}>
      <span onClick={(e) => e.stopPropagation()}>
        <Text code copyable={{ text: mac, tooltips: ["Copy", "Copied"] }} style={{ whiteSpace: "nowrap" }}>
          {mac}
        </Text>
      </span>
      {(v || randomized) && (
        <Text type="secondary" style={{ fontSize: 12 }}>
          {randomized ? "Randomized MAC" : v}
        </Text>
      )}
    </Space>
  );
};

export const BandTag: React.FC<{ mhz: number | null | undefined; showMhz?: boolean }> = ({ mhz, showMhz }) => {
  const band = bandOf(mhz);
  if (!band) return <Text type="secondary">—</Text>;
  const color = band === "2.4" ? "geekblue" : band === "5" ? "purple" : "magenta";
  return (
    <Tooltip title={showMhz ? undefined : `${mhz} MHz`}>
      <Tag color={color} style={{ margin: 0 }}>
        {BAND_LABEL[band]}
        {showMhz ? ` · ${mhz} MHz` : ""}
      </Tag>
    </Tooltip>
  );
};
