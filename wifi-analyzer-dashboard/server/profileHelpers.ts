/**
 * [F3] DB-free profile helpers (kept out of database.ts so they're unit-testable,
 * like proxyHelpers.ts).
 */

export type ThemeMode = 'light' | 'dark' | 'system';

/** Follow the operating system until the user picks a mode. */
export const DEFAULT_THEME_MODE: ThemeMode = 'system';

export const parseThemeMode = (value: unknown): ThemeMode | undefined =>
  value === 'light' || value === 'dark' || value === 'system' ? value : undefined;

export interface ProfileFields {
  display_name: string | null;
  device_ip: string | null;
  device_port: number;
  api_key: string | null;
  preferred_band: 'all' | '2.4GHz' | '5GHz';
  auto_scan_on_connect: boolean;
  theme: ThemeMode;
}

const DEFAULTS: ProfileFields = {
  display_name: null,
  device_ip: null,
  device_port: 8080,
  api_key: null,
  preferred_band: 'all',
  auto_scan_on_connect: false,
  theme: DEFAULT_THEME_MODE,
};

/**
 * Apply a partial update. A key that is absent (or `undefined`) keeps the
 * stored value; an explicit `null` clears a nullable field.
 */
export const mergeProfilePatch = (
  stored: ProfileFields | null,
  patch: Partial<ProfileFields>,
): ProfileFields => {
  const base = stored ?? DEFAULTS;
  const merged = { ...base };
  for (const key of Object.keys(DEFAULTS) as (keyof ProfileFields)[]) {
    if (patch[key] !== undefined) {
      (merged as Record<string, unknown>)[key] = patch[key];
    }
  }
  return merged;
};
