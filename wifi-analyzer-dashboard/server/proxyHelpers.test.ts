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
import { extractDeviceId, stripDeviceId, buildWarnings, classifyLookup, DeviceResult } from './proxyHelpers.js';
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

// [U2] Single-entity lookups (AP / client detail) must tell "nobody has it"
// apart from "nobody answered" — the page shows different guidance for each.
test('classifyLookup: found when any device returns the entity', () => {
  const results: DeviceResult<any>[] = [
    { device: device(1, 'A'), ok: false, error: 'timeout' },
    { device: device(2, 'B'), ok: true, data: { access_point: { bssid: 'x' } } },
  ];
  assert.equal(classifyLookup(results, (d) => !!d?.access_point), 'found');
});

test('classifyLookup: not_found when some device answered without it', () => {
  const results: DeviceResult<any>[] = [
    { device: device(1, 'A'), ok: false, error: 'timeout' },
    { device: device(2, 'B'), ok: true, data: {} },
  ];
  assert.equal(classifyLookup(results, (d) => !!d?.access_point), 'not_found');
});

test('classifyLookup: unreachable when no device answered at all', () => {
  const results: DeviceResult<any>[] = [
    { device: device(1, 'A'), ok: false, error: 'ECONNREFUSED' },
    { device: device(2, 'B'), ok: false, error: 'timeout' },
  ];
  assert.equal(classifyLookup(results, (d) => !!d?.access_point), 'unreachable');
});

test('classifyLookup: an agent answering 404 counts as not_found, not unreachable', () => {
  // The agent returns HTTP 404 for an unknown BSSID; fanOut marks that ok:false.
  const results: DeviceResult<any>[] = [
    { device: device(1, 'A'), ok: false, status: 404, error: 'HTTP 404 Not Found' },
  ];
  assert.equal(classifyLookup(results, (d) => !!d?.access_point), 'not_found');
});

test('classifyLookup: auth or server errors still count as unreachable', () => {
  const results: DeviceResult<any>[] = [
    { device: device(1, 'A'), ok: false, status: 401, error: 'HTTP 401 Unauthorized' },
    { device: device(2, 'B'), ok: false, status: 500, error: 'HTTP 500' },
  ];
  assert.equal(classifyLookup(results, (d) => !!d?.access_point), 'unreachable');
});
