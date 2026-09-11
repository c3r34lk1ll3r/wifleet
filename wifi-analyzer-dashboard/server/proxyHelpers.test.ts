/**
 * [P4.5] Smoke tests for the multi-device proxy routing primitives.
 *
 * Run with:  npm test   (which invokes `tsx --test server/**\/*.test.ts`)
 *
 * Uses Node's built-in test runner (node:test) + assert — no extra dependency.
 * These cover the device-id resolution logic that every action route relies on
 * to forward to the correct agent.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractDeviceId, stripDeviceId, buildWarnings, DeviceResult } from './proxyHelpers.js';
import type { Device } from './database.js';

const device = (id: number, name: string): Device => ({
  id,
  user_id: 1,
  name,
  api_url: `http://10.0.0.${id}:8080`,
  api_key: null,
  enabled: true,
  created_at: '2026-06-18T00:00:00Z',
});

test('extractDeviceId reads device_id from the body', () => {
  assert.equal(extractDeviceId({ body: { device_id: 3 } }), 3);
  assert.equal(extractDeviceId({ body: { device_id: '7' } }), 7);
});

test('extractDeviceId reads device_id from the query string', () => {
  assert.equal(extractDeviceId({ query: { device_id: '5' } }), 5);
});

test('extractDeviceId prefers the body over the query', () => {
  assert.equal(extractDeviceId({ body: { device_id: 2 }, query: { device_id: '9' } }), 2);
});

test('extractDeviceId returns null when no device_id is present', () => {
  assert.equal(extractDeviceId({}), null);
  assert.equal(extractDeviceId({ body: {}, query: {} }), null);
});

test('extractDeviceId rejects non-numeric, zero, and negative ids', () => {
  assert.equal(extractDeviceId({ query: { device_id: 'abc' } }), null);
  assert.equal(extractDeviceId({ body: { device_id: 0 } }), null);
  assert.equal(extractDeviceId({ body: { device_id: -4 } }), null);
});

test('stripDeviceId removes device_id but keeps every other field', () => {
  assert.deepEqual(stripDeviceId({ device_id: 3, interface: 'wlan0', channel: 6 }), {
    interface: 'wlan0',
    channel: 6,
  });
});

test('stripDeviceId is a no-op when device_id is absent', () => {
  assert.deepEqual(stripDeviceId({ interface: 'wlan0' }), { interface: 'wlan0' });
});

test('stripDeviceId tolerates an undefined body', () => {
  assert.deepEqual(stripDeviceId(undefined), {});
});

test('buildWarnings reports only failed devices, tagged by name and id', () => {
  const results: DeviceResult<unknown>[] = [
    { device: device(1, 'roof'), ok: true, data: {} },
    { device: device(2, 'lab'), ok: false, error: 'timeout' },
    { device: device(3, 'van'), ok: false },
  ];
  assert.deepEqual(buildWarnings(results), [
    'Device "lab" (2): timeout',
    'Device "van" (3): offline',
  ]);
});

test('buildWarnings is empty when all devices succeed', () => {
  const results: DeviceResult<unknown>[] = [{ device: device(1, 'roof'), ok: true, data: {} }];
  assert.deepEqual(buildWarnings(results), []);
});
