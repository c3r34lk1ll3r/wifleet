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
