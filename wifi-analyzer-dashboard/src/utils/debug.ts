// [P4.3] Debug-gated logging helper.
//
// Polling callbacks (e.g. the rogue-ap [B3] loops that run every few seconds)
// must not spam the production console. These helpers no-op unless debug
// logging is explicitly enabled.
//
// Enabled when either:
//   - the app is running in a Vite dev build (`import.meta.env.DEV`), or
//   - `VITE_DEBUG` is set to a truthy value at build time.
export const DEBUG_ENABLED: boolean =
  import.meta.env.DEV || /^(1|true|yes)$/i.test(String(import.meta.env.VITE_DEBUG ?? ""));

export function debugWarn(...args: unknown[]): void {
  if (DEBUG_ENABLED) console.warn(...args);
}

export function debugLog(...args: unknown[]): void {
  if (DEBUG_ENABLED) console.log(...args);
}
