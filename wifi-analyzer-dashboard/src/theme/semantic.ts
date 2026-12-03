// [F2] Semantic colour vocabulary. Every colour that *means* something maps to
// a Tone (or an Accent for pure category identity) and is resolved through
// antd design tokens, so it follows the active theme (light/dark) — never a
// fixed hex.
//
// Status rule (from the dataviz guidance): good/warning/serious/critical are
// reserved for state and always ship with a text label or icon — colour never
// carries the meaning alone. Warning and serious sit below 3:1 on a light
// surface by design; the label is the mitigation.

import { theme, type GlobalToken } from "antd";
import { useMemo } from "react";

export type Tone = "good" | "warning" | "serious" | "critical" | "info" | "neutral";

/** Category identity (stat tiles, activity icons) — not status. */
export type Accent = "blue" | "purple" | "cyan" | "geekblue" | "magenta" | "red" | "volcano";

/** Mark/fill colour for a tone (icons, bars, borders that carry meaning). */
// [R3] Tones are used as text, icons and dots, so they use antd's *Text
// variants, which meet WCAG AA as text (4.5:1) in both themes; the plain
// fills (#52c41a, #faad14, …) fail even the 3:1 non-text minimum on white.
export const toneColor = (tone: Tone, t: GlobalToken): string => {
  switch (tone) {
    case "good": return t.colorSuccessText;
    case "warning": return t.colorWarningText;
    case "serious": return t.orange8;
    case "critical": return t.colorErrorText;
    case "info": return t.colorPrimaryText;
    case "neutral": return t.colorTextSecondary;
  }
};

/** Tinted background for a tone (alert cards, highlighted rows). */
export const toneBg = (tone: Tone, t: GlobalToken): string => {
  switch (tone) {
    case "good": return t.colorSuccessBg;
    case "warning": return t.colorWarningBg;
    case "serious": return t.orange1;
    case "critical": return t.colorErrorBg;
    case "info": return t.colorPrimaryBg;
    case "neutral": return t.colorFillQuaternary;
  }
};

/** Soft border matching toneBg. */
export const toneBorder = (tone: Tone, t: GlobalToken): string => {
  switch (tone) {
    case "good": return t.colorSuccessBorder;
    case "warning": return t.colorWarningBorder;
    case "serious": return t.orange3;
    case "critical": return t.colorErrorBorder;
    case "info": return t.colorPrimaryBorder;
    case "neutral": return t.colorBorder;
  }
};

/** antd Tag/Badge preset for a tone — presets adapt to the theme on their own. */
export const toneTagColor = (tone: Tone): string => {
  switch (tone) {
    case "good": return "success";
    case "warning": return "warning";
    case "serious": return "orange";
    case "critical": return "error";
    case "info": return "processing";
    case "neutral": return "default";
  }
};

// [R3] Accents also colour numbers and labels: in dark mode use one shade
// lighter (the -6 dark shades are 2–3.5:1 on the dark surface).
export const accentColor = (accent: Accent, t: GlobalToken): string => {
  const dark = isDarkToken(t);
  switch (accent) {
    case "blue": return dark ? t.colorPrimaryText : t.colorPrimary;
    case "purple": return dark ? t.purple7 : t.purple6;
    case "cyan": return dark ? t.cyan7 : t.cyan6;
    case "geekblue": return dark ? t.geekblue7 : t.geekblue6;
    case "magenta": return dark ? t.magenta7 : t.magenta6;
    case "red": return dark ? t.red7 : t.red7;
    case "volcano": return dark ? t.volcano7 : t.volcano6;
  }
};

// ── Categorical series (identity: one colour per device / series) ─────────────
//
// Reference palette from the dataviz guidance, validated with its
// validate_palette.js in both modes (adjacent pairs: CVD ΔE ≥ 11.8 light /
// 10.1 dark, normal-vision ≥ 20.5 / 21.1). Fixed order, never cycled: series 9+
// fold to neutral grey. Scatter/map views (any two marks can touch) are only
// validated for the first 3 slots. Light-mode slots 2–5 sit below 3:1 on
// white, so every chart using them must keep a legend or direct labels.
const SERIES_LIGHT = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];
const SERIES_DARK = ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"];

/** True when the active theme has a dark container surface. */
export const isDarkToken = (t: GlobalToken): boolean => {
  const hex = t.colorBgContainer.replace("#", "");
  if (hex.length !== 6) return false;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.5;
};

export const seriesColor = (index: number, t: GlobalToken): string => {
  const palette = isDarkToken(t) ? SERIES_DARK : SERIES_LIGHT;
  return index >= 0 && index < palette.length ? palette[index] : t.colorTextTertiary;
};

// ── Domain mappings ───────────────────────────────────────────────────────────

export type Severity = "high" | "medium" | "low";

export const severityTone = (s: Severity): Tone =>
  s === "high" ? "critical" : s === "medium" ? "serious" : "warning";

export type SecurityLevel = "WPA3" | "WPA2" | "WPA" | "WEP" | "Open";

/** Fixed display order, strongest first. */
export const SECURITY_LEVELS: readonly SecurityLevel[] = ["WPA3", "WPA2", "WPA", "WEP", "Open"];

export const classifySecurity = (security: string): SecurityLevel => {
  const s = (security || "").toUpperCase();
  if (s.includes("WPA3")) return "WPA3";
  if (s.includes("WPA2")) return "WPA2";
  if (s.includes("WPA")) return "WPA";
  if (s.includes("WEP")) return "WEP";
  return "Open";
};

/** Risk reading of an encryption level. WPA3 and WPA2 are both "good"; the
 *  level name is always shown next to the colour. */
export const securityTone = (level: SecurityLevel): Tone => {
  switch (level) {
    case "WPA3":
    case "WPA2": return "good";
    case "WPA": return "warning";
    case "WEP": return "serious";
    case "Open": return "critical";
  }
};

/** Five signal buckets, kept in sync with utils/formatters#getSignalColor
 *  (the antd Tag preset names). Uses step-7 palette tokens so the colour is
 *  readable as text on the surface in both modes. */
export const signalColor = (dbm: number, t: GlobalToken): string => {
  if (dbm >= -60) return t.green7;
  if (dbm >= -70) return t.lime7;
  if (dbm >= -80) return t.gold7;
  if (dbm >= -90) return t.orange7;
  return t.red7;
};

/** Signal-quality reference thresholds drawn on RSSI charts. */
/** Drawn in neutral ink: those charts colour their lines per device
 *  (categorical), so status hues there would collide. The text labels carry
 *  the meaning. */
export const SIGNAL_THRESHOLDS: readonly { dbm: number; label: string }[] = [
  { dbm: -50, label: "Excellent" },
  { dbm: -67, label: "Good" },
  { dbm: -80, label: "Weak" },
];

// ── Hook ─────────────────────────────────────────────────────────────────────

export const useSemanticColors = () => {
  const { token } = theme.useToken();
  return useMemo(
    () => ({
      token,
      tone: (tone: Tone) => toneColor(tone, token),
      toneBg: (tone: Tone) => toneBg(tone, token),
      toneBorder: (tone: Tone) => toneBorder(tone, token),
      accent: (accent: Accent) => accentColor(accent, token),
      severity: (s: Severity) => toneColor(severityTone(s), token),
      severityBg: (s: Severity) => toneBg(severityTone(s), token),
      security: (level: SecurityLevel) => toneColor(securityTone(level), token),
      signal: (dbm: number) => signalColor(dbm, token),
      series: (index: number) => seriesColor(index, token),
    }),
    [token],
  );
};

export type SemanticColors = ReturnType<typeof useSemanticColors>;
