// [F2] App theme — the single place colours are defined.
//
// Pages must not hard-code colours. Use, in order of preference:
//   1. antd's own semantics (Tag/Badge `color` presets, Typography `type`,
//      Button `danger`, Alert `type`) — these adapt to light/dark for free;
//   2. `useSemanticColors()` (./semantic) for domain meaning — severity,
//      Wi-Fi security, signal, congestion, status tones, category accents;
//   3. `theme.useToken()` for neutrals (borders, fills, secondary text).
// The only hex values in src/ should live in this directory.

import type { ThemeConfig } from "antd";

/** Brand blue — antd 6's default primary (the code previously mixed in
 *  antd 4's #1890ff). */
export const BRAND_PRIMARY = "#1677ff";

/** Decorative background for the login / signup screens. */
export const AUTH_BACKGROUND = "linear-gradient(135deg, #667eea 0%, #764ba2 100%)";

/** Raw log / credential output is shown terminal-style in both modes. */
export const TERMINAL_BG = "#1f1f1f";
export const TERMINAL_FG = "#e6e6e6";

// ── [R3] WCAG 2.1 AA contrast ───────────────────────────────────────────────
// Measured in the browser (every visible text element against its real
// background, both themes). antd's defaults miss AA in places: secondary /
// description grey (3.35:1), #1677ff as text or behind white text (4.1:1),
// #ff4d4f behind white numbers (3.27:1), success / warning text, placeholders,
// the unchecked Switch track (also fails 1.4.11 non-text, 1.8:1), and several
// Tag presets' text (-7 shades on -1 fills). These overrides fix them per mode.

/** Light mode: darker seeds and text tokens (antd palette -7 / -8 shades). */
export const LIGHT_A11Y: ThemeConfig = {
  token: {
    colorPrimary: "#0958d9", // blue-7: 5.9:1 on white, and white on it
    colorInfo: "#0958d9",
    colorLink: "#0958d9",
    colorError: "#cf1322", // red-7
    colorSuccessText: "#237804", // green-8
    colorWarningText: "#ad6800", // gold-8
    colorTextDescription: "rgba(0, 0, 0, 0.65)",
    colorTextTertiary: "rgba(0, 0, 0, 0.6)", // used as text in places (labels, chart ticks)
    colorTextPlaceholder: "rgba(0, 0, 0, 0.55)",
  },
  components: {
    Switch: { colorTextQuaternary: "rgba(0, 0, 0, 0.55)", colorTextTertiary: "rgba(0, 0, 0, 0.65)" },
    // A table's empty-state text ("No data") is drawn in the disabled grey.
    Table: { colorTextDisabled: "rgba(0, 0, 0, 0.55)" },
  },
};

/** Dark mode. One blue or red can't serve both as a fill under white text and
 *  as text on near-black (#1668dc is 5.2:1 under white but 3.55:1 as text),
 *  so fills keep the darker shade and text-like uses get a lighter one
 *  (antd dark palette; ratios measured on #141414). */
const DARK_BLUE_TEXT = "#65a9f3"; // 7.5:1
export const DARK_A11Y: ThemeConfig = {
  token: {
    colorPrimary: "#1668dc", // fill: white on it 5.2:1
    colorInfo: "#1668dc",
    colorLink: DARK_BLUE_TEXT,
    colorLinkHover: "#8dc5f8",
    colorPrimaryText: DARK_BLUE_TEXT,
    colorError: "#d32029", // fill: white on it 5.2:1 (badges, solid danger buttons)
    colorErrorText: "#f37370", // text: 6.6:1
    colorTextDescription: "rgba(255, 255, 255, 0.65)",
    colorTextTertiary: "rgba(255, 255, 255, 0.6)",
    colorTextPlaceholder: "rgba(255, 255, 255, 0.5)",
  },
  components: {
    // Track dark enough for white labels (≥4.5:1), light enough to show on the page (≥3:1).
    Switch: { colorTextQuaternary: "rgba(255, 255, 255, 0.36)", colorTextTertiary: "rgba(255, 255, 255, 0.46)" },
    Table: { colorTextDisabled: "rgba(255, 255, 255, 0.5)" },
    // These draw colorPrimary as text on the dark surface.
    Menu: { colorPrimary: DARK_BLUE_TEXT },
    Tabs: { colorPrimary: DARK_BLUE_TEXT },
    Radio: { colorPrimary: DARK_BLUE_TEXT },
    Pagination: { colorPrimary: DARK_BLUE_TEXT },
  },
};

/** Primary / danger buttons that draw their fill colour as text (outlined,
 *  ghost, text, link variants) get the lighter shade in dark mode (index.css). */
export const DARK_DANGER_TEXT = "#f37370";
export const DARK_PRIMARY_TEXT = DARK_BLUE_TEXT;

/** Tag preset text colours that pass on their light fills (palette -8). Set
 *  as `--wf-tag-<preset>` by ThemeDocumentSync in light mode (index.css). */
export const TAG_TEXT_LIGHT: Record<string, string> = {
  green: "#237804",
  cyan: "#006d75",
  orange: "#ad4e00",
  gold: "#ad6800",
  volcano: "#ad2102",
  lime: "#3f6600",
  success: "#237804",
  warning: "#ad6800",
};

/** Dark mode: tag presets whose default text (dark palette -6) is under
 *  4.5:1 on its tinted fill get the lighter -7 shade. */
export const TAG_TEXT_DARK: Record<string, string> = {
  blue: DARK_BLUE_TEXT,
  processing: DARK_BLUE_TEXT,
  geekblue: "#7f9ef3",
  purple: "#ab7ae0",
  red: "#f37370",
  error: "#f37370",
  magenta: "#f37fb7",
  volcano: "#e87040",
};

export const appTheme: ThemeConfig = {
  token: {
    colorPrimary: BRAND_PRIMARY,
    colorInfo: BRAND_PRIMARY,
  },
  components: {
    // The header follows the theme (light surface in light mode) instead of
    // antd's fixed navy, so header and sider are one colour scheme.
    Layout: {
      headerHeight: 56,
      headerPadding: "0 16px",
    },
  },
};
