/**
 * [F3] Profile updates are partial: a field the client didn't send keeps its
 * stored value. Before this, saving only the display name nulled every other
 * profile field and reset the theme.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeProfilePatch, parseThemeMode, DEFAULT_THEME_MODE } from './profileHelpers.js';

const stored = {
  display_name: 'Operator',
  device_ip: '10.0.0.5',
  device_port: 8081,
  api_key: 'k',
  preferred_band: '5GHz' as const,
  auto_scan_on_connect: true,
  theme: 'dark' as const,
};

test('theme-only patch keeps every other stored field', () => {
  const merged = mergeProfilePatch(stored, { theme: 'light' });
  assert.deepEqual(merged, { ...stored, theme: 'light' });
});

test('display-name-only patch keeps the stored theme', () => {
  const merged = mergeProfilePatch(stored, { display_name: 'New name' });
  assert.equal(merged.theme, 'dark');
  assert.equal(merged.device_port, 8081);
  assert.equal(merged.display_name, 'New name');
});

test('explicit null clears a nullable field', () => {
  const merged = mergeProfilePatch(stored, { display_name: null });
  assert.equal(merged.display_name, null);
  assert.equal(merged.api_key, 'k');
});

test('no stored profile falls back to defaults', () => {
  const merged = mergeProfilePatch(null, { display_name: 'A' });
  assert.equal(merged.display_name, 'A');
  assert.equal(merged.device_port, 8080);
  assert.equal(merged.preferred_band, 'all');
  assert.equal(merged.auto_scan_on_connect, false);
  assert.equal(merged.theme, DEFAULT_THEME_MODE);
});

test('parseThemeMode accepts light, dark, system and rejects anything else', () => {
  assert.equal(parseThemeMode('light'), 'light');
  assert.equal(parseThemeMode('dark'), 'dark');
  assert.equal(parseThemeMode('system'), 'system');
  assert.equal(parseThemeMode('neon'), undefined);
  assert.equal(parseThemeMode(undefined), undefined);
  assert.equal(parseThemeMode(1), undefined);
});

test('default theme mode follows the OS', () => {
  assert.equal(DEFAULT_THEME_MODE, 'system');
});
