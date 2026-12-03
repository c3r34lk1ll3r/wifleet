/**
 * [U4] Tests for the agent probe behind device ping and "Test connection".
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeFailure, infoUrl, probeAgent, summarizeInfo } from './deviceProbe.js';

const clock = () => {
  let t = 1000;
  return () => (t += 7);
};

const respond = (status: number, body?: unknown): typeof fetch =>
  (async () => new Response(body === undefined ? null : JSON.stringify(body), { status })) as typeof fetch;

test('infoUrl appends /info with or without a trailing slash', () => {
  assert.equal(infoUrl('http://h:8080/api'), 'http://h:8080/api/info');
  assert.equal(infoUrl('http://h:8080/api/'), 'http://h:8080/api/info');
});

test('probeAgent: a reachable agent reports version, hostname and monitor interfaces', async () => {
  let seen: { url?: string; auth?: string } = {};
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    seen = { url, auth: (init?.headers as Record<string, string>)?.Authorization };
    return new Response(
      JSON.stringify({
        agent_version: '0.1.0',
        hostname: 'pi-sensor',
        interfaces: [{ mode: 'monitor' }, { mode: 'managed' }],
      }),
      { status: 200 },
    );
  }) as typeof fetch;

  const r = await probeAgent('http://10.0.0.5:8080/api', 'k3y', fetchImpl, clock());

  assert.deepEqual(seen, { url: 'http://10.0.0.5:8080/api/info', auth: 'Bearer k3y' });
  assert.deepEqual(r, {
    online: true,
    latency_ms: 7,
    agent_version: '0.1.0',
    hostname: 'pi-sensor',
    interfaces: 2,
    monitor_interfaces: 1,
  });
});

test('probeAgent: no key sends no Authorization header', async () => {
  let auth: string | undefined = 'unset';
  const fetchImpl = (async (_url: string, init?: RequestInit) => {
    auth = (init?.headers as Record<string, string>)?.Authorization;
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  await probeAgent('http://h/api', null, fetchImpl, clock());
  assert.equal(auth, undefined);
});

test('probeAgent: 404 means the URL lacks the /api prefix', async () => {
  const r = await probeAgent('http://h:8080', null, respond(404), clock());
  assert.equal(r.online, false);
  assert.equal(r.error, 'No agent API at this URL');
  assert.match(r.hint!, /\/api/);
});

test('probeAgent: 401 means the API key is missing or wrong', async () => {
  const r = await probeAgent('http://h/api', 'bad', respond(401), clock());
  assert.equal(r.error, 'API key rejected');
});

test('probeAgent: connection refused is reported with a hint about AGENT_BIND', async () => {
  const refused = (async () => {
    throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED', message: 'connect ECONNREFUSED 10.0.0.5:8080' } });
  }) as typeof fetch;
  const r = await probeAgent('http://10.0.0.5:8080/api', null, refused, clock());
  assert.equal(r.online, false);
  assert.equal(r.error, 'Connection refused');
  assert.match(r.hint!, /AGENT_BIND/);
});

test('describeFailure: timeouts, unknown hosts, server errors', () => {
  assert.match(describeFailure(undefined, 'The operation was aborted due to timeout').error, /No answer within 5 s/);
  assert.equal(describeFailure(undefined, 'getaddrinfo ENOTFOUND sensor.lan').error, 'Host not found');
  assert.equal(describeFailure(500).error, 'Agent error (HTTP 500)');
});

test('summarizeInfo ignores missing or malformed fields (older agents)', () => {
  assert.deepEqual(summarizeInfo(undefined), {});
  assert.deepEqual(summarizeInfo({ interfaces: 'nope', hostname: '' }), {});
  assert.deepEqual(summarizeInfo({ interfaces: [] }), { interfaces: 0, monitor_interfaces: 0 });
});
