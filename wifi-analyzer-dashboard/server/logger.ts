// Debug-gated logging for the backend — the server-side mirror of
// src/utils/debug.ts. The multi-device proxy traces every upstream request;
// that is useful while developing but noise in production, so these helpers
// no-op unless debug logging is explicitly enabled.
//
// Enabled when NODE_ENV is not "production", or when DEBUG is set truthy.
export const DEBUG_ENABLED: boolean =
  process.env.NODE_ENV !== "production" ||
  /^(1|true|yes)$/i.test(process.env.DEBUG ?? "");

export function debugLog(...args: unknown[]): void {
  if (DEBUG_ENABLED) console.log(...args);
}
