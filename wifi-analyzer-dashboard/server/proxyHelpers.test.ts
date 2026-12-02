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
import {
  extractDeviceId,
  stripDeviceId,
  buildWarnings,
  classifyLookup,
  DeviceResult,
  scopeDevices,
  mergeStats,
  statsFromLists,
  type AgentStats,
} from './proxyHelpers.js';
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

// ── [F5] Read scope ──────────────────────────────────────────────────────────

test('scopeDevices: no device_id covers every enabled device', () => {
  const all = [device(1, 'A'), device(2, 'B')];
  assert.deepEqual(scopeDevices(null, all), all);
});

test('scopeDevices: device_id narrows to that device only', () => {
  const all = [device(1, 'A'), device(2, 'B')];
  assert.deepEqual(scopeDevices(2, all), [all[1]]);
});

test('scopeDevices: an unknown or disabled (not enabled-listed) id is not_found', () => {
  assert.equal(scopeDevices(9, [device(1, 'A')]), 'not_found');
});

// ── [F5] Stats merge ─────────────────────────────────────────────────────────

const stats = (over: Partial<AgentStats> = {}): AgentStats => ({
  access_points: 0, clients: 0, probes: 0, handshakes: 0, alerts_total: 0, alerts_active: 0, ...over,
});

test('mergeStats: one device passes its counts through', () => {
  const m = mergeStats([{ device: device(1, 'A'), ok: true, data: stats({ access_points: 5, clients: 3, probes: 7, handshakes: 1, alerts_total: 2, alerts_active: 1 }) }]);
  assert.deepEqual(
    [m.access_points, m.clients, m.probes, m.handshakes, m.alerts_total, m.alerts_active],
    [5, 3, 7, 1, 2, 1],
  );
  assert.deepEqual(m.devices, [{ device_id: 1, device_name: 'A', online: true, access_points: 5, clients: 3, probes: 7, handshakes: 1, alerts_total: 2, alerts_active: 1 }]);
});

test('mergeStats: two devices seeing the same AP / client / probe count it once', () => {
  const a = stats({
    access_points: 2, clients: 2, probes: 2, handshakes: 1, alerts_total: 1, alerts_active: 1,
    keys: {
      access_points: [['AA:00:00:00:00:01', 6], ['AA:00:00:00:00:02', 11]],
      clients: ['CC:00:00:00:00:01', 'CC:00:00:00:00:02'],
      probes: [['CC:00:00:00:00:01', 'home'], ['CC:00:00:00:00:02', '']],
    },
  });
  const b = stats({
    access_points: 2, clients: 1, probes: 2, handshakes: 2, alerts_total: 3, alerts_active: 0,
    keys: {
      // AP ...02 on the same channel is the same AP; ...01 on another channel is not.
      access_points: [['AA:00:00:00:00:02', 11], ['AA:00:00:00:00:01', 1]],
      // Same client, other case.
      clients: ['cc:00:00:00:00:01'],
      probes: [['cc:00:00:00:00:01', 'home'], ['cc:00:00:00:00:01', 'work']],
    },
  });
  const m = mergeStats([
    { device: device(1, 'A'), ok: true, data: a },
    { device: device(2, 'B'), ok: true, data: b },
  ]);
  assert.equal(m.access_points, 3);
  assert.equal(m.clients, 2);
  assert.equal(m.probes, 3);
  // Handshakes and alerts are summed.
  assert.equal(m.handshakes, 3);
  assert.deepEqual([m.alerts_total, m.alerts_active], [4, 1]);
});

test('mergeStats: an offline device is listed with its error and adds nothing', () => {
  const m = mergeStats([
    { device: device(1, 'A'), ok: true, data: stats({ clients: 4, keys: { access_points: [], clients: ['a', 'b', 'c', 'd'], probes: [] } }) },
    { device: device(2, 'B'), ok: false, error: 'timeout' },
  ]);
  assert.equal(m.clients, 4);
  assert.deepEqual(m.devices[1], { device_id: 2, device_name: 'B', online: false, error: 'timeout' });
});

test('mergeStats: without keys from every device, counts are summed', () => {
  const m = mergeStats([
    { device: device(1, 'A'), ok: true, data: stats({ clients: 4, keys: { access_points: [], clients: ['a'], probes: [] } }) },
    { device: device(2, 'B'), ok: true, data: stats({ clients: 3 }) },
  ]);
  assert.equal(m.clients, 7);
});

test('mergeStats: no devices gives zeros', () => {
  const m = mergeStats([]);
  assert.deepEqual([m.access_points, m.clients, m.probes, m.devices.length], [0, 0, 0, 0]);
});

test('statsFromLists: an old agent\'s lists give the same counts and keys', () => {
  const s = statsFromLists({
    aps: { access_points: [{ bssid: 'AA:00:00:00:00:01', channel: 6 }] },
    clients: { clients: [{ client_mac: 'CC:00:00:00:00:01' }, { client_mac: 'CC:00:00:00:00:02' }] },
    probes: { probes: [{ client_mac: 'CC:00:00:00:00:01', ssid: 'home' }] },
    handshakes: { handshakes: [{}, {}] },
    alerts: { total: 5, active: 2 },
  });
  assert.deepEqual(
    [s.access_points, s.clients, s.probes, s.handshakes, s.alerts_total, s.alerts_active],
    [1, 2, 1, 2, 5, 2],
  );
  assert.deepEqual(s.keys, {
    access_points: [['AA:00:00:00:00:01', 6]],
    clients: ['CC:00:00:00:00:01', 'CC:00:00:00:00:02'],
    probes: [['CC:00:00:00:00:01', 'home']],
  });
});
