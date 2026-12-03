// [F3] Light / dark / system theme mode.
//
// - The choice is cached in localStorage so the right theme renders on first
//   paint (including the login page), and saved to the user's profile so it
//   follows them across browsers. ThemeProfileSync adopts the profile value
//   after login.
// - "system" follows the OS (prefers-color-scheme) live.
// - ThemeDocumentSync mirrors a few tokens onto <html> as --wf-* CSS variables
//   for things antd doesn't style (recharts axes/grid/tooltip, scrollbars,
//   page background), see index.css.

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { ConfigProvider, theme } from "antd";
import { DARK_A11Y, DARK_DANGER_TEXT, DARK_PRIMARY_TEXT, LIGHT_A11Y, TAG_TEXT_DARK, TAG_TEXT_LIGHT, appTheme } from ".";
import { getToken, getProfileApi, saveProfileApi } from "../services/authApi";

export type ThemeMode = "light" | "dark" | "system";
type ResolvedMode = "light" | "dark";

const STORAGE_KEY = "wifleet.theme";

const isThemeMode = (v: unknown): v is ThemeMode => v === "light" || v === "dark" || v === "system";

const readStoredMode = (): ThemeMode => {
  const v = localStorage.getItem(STORAGE_KEY);
  return isThemeMode(v) ? v : "system";
};

const systemPrefersDark = () =>
  typeof window !== "undefined" && !!window.matchMedia?.("(prefers-color-scheme: dark)").matches;

interface ThemeModeState {
  /** What the user picked. */
  mode: ThemeMode;
  /** What is actually shown. */
  resolved: ResolvedMode;
  /** User action: apply, cache locally, and save to the profile when signed in. */
  setMode: (mode: ThemeMode) => void;
  /** Apply a mode loaded from the profile (no save back). */
  adoptMode: (mode: ThemeMode) => void;
}

const ThemeModeContext = createContext<ThemeModeState>({
  mode: "system",
  resolved: "light",
  setMode: () => undefined,
  adoptMode: () => undefined,
});

export const useThemeMode = () => useContext(ThemeModeContext);

/** Publishes the active tokens the global CSS needs, and the colour scheme. */
const ThemeDocumentSync: React.FC<{ resolved: ResolvedMode }> = ({ resolved }) => {
  const { token } = theme.useToken();
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = resolved;
    root.style.colorScheme = resolved;
    const vars: Record<string, string> = {
      "--wf-bg-layout": token.colorBgLayout,
      "--wf-bg-elevated": token.colorBgElevated,
      "--wf-text": token.colorText,
      "--wf-text-secondary": token.colorTextSecondary,
      "--wf-border": token.colorBorder,
      "--wf-border-secondary": token.colorBorderSecondary,
      "--wf-fill": token.colorFillTertiary,
      "--wf-shadow": token.boxShadowSecondary,
    };
    for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
    // [R3] Tag preset text that passes AA on its fill, per mode (index.css
    // scopes the rules by [data-theme], so only the active map is set).
    for (const preset of new Set([...Object.keys(TAG_TEXT_LIGHT), ...Object.keys(TAG_TEXT_DARK)])) {
      const color = (resolved === "light" ? TAG_TEXT_LIGHT : TAG_TEXT_DARK)[preset];
      if (color) root.style.setProperty(`--wf-tag-${preset}`, color);
      else root.style.removeProperty(`--wf-tag-${preset}`);
    }
    root.style.setProperty("--wf-danger-text", DARK_DANGER_TEXT);
    root.style.setProperty("--wf-primary-text", DARK_PRIMARY_TEXT);
  }, [resolved, token]);
  return null;
};

export const ThemeModeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [mode, setModeState] = useState<ThemeMode>(readStoredMode);
  const [systemDark, setSystemDark] = useState<boolean>(systemPrefersDark);

  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!mq) return;
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const adoptMode = useCallback((next: ThemeMode) => {
    setModeState(next);
    localStorage.setItem(STORAGE_KEY, next);
  }, []);

  const setMode = useCallback(
    (next: ThemeMode) => {
      adoptMode(next);
      // Best effort: the local choice already applies even if this fails.
      if (getToken()) saveProfileApi({ theme: next }).catch(() => undefined);
    },
    [adoptMode],
  );

  const resolved: ResolvedMode = mode === "system" ? (systemDark ? "dark" : "light") : mode;

  // [R3] Per-mode contrast overrides on top of the app theme.
  const themeConfig = useMemo(() => {
    const a11y = resolved === "dark" ? DARK_A11Y : LIGHT_A11Y;
    return {
      ...appTheme,
      token: { ...appTheme.token, ...a11y.token },
      components: { ...appTheme.components, ...a11y.components },
      algorithm: resolved === "dark" ? theme.darkAlgorithm : theme.defaultAlgorithm,
    };
  }, [resolved]);

  // The app calls antd's static message.* API (~180 call sites). Static calls
  // render outside the React tree, so they don't see this ConfigProvider and
  // would stay light in dark mode. holderRender wraps them in the same theme.
  // Set during render (not in an effect) because child effects run first and
  // a page may toast while mounting.
  useMemo(() => {
    ConfigProvider.config({
      holderRender: (children) => <ConfigProvider theme={themeConfig}>{children}</ConfigProvider>,
    });
  }, [themeConfig]);

  const value = useMemo(() => ({ mode, resolved, setMode, adoptMode }), [mode, resolved, setMode, adoptMode]);

  return (
    <ThemeModeContext.Provider value={value}>
      <ConfigProvider theme={themeConfig}>
        <ThemeDocumentSync resolved={resolved} />
        {children}
      </ConfigProvider>
    </ThemeModeContext.Provider>
  );
};

/** Mount inside the authenticated area: adopts the theme saved in the profile. */
export const ThemeProfileSync: React.FC<{ userId?: number }> = ({ userId }) => {
  const { adoptMode } = useThemeMode();
  useEffect(() => {
    if (userId === undefined) return;
    let cancelled = false;
    getProfileApi()
      .then((p) => {
        if (!cancelled && isThemeMode(p.theme)) adoptMode(p.theme);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [userId, adoptMode]);
  return null;
};
