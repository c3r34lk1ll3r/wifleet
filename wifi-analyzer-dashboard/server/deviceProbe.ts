/**
 * [U4] Probe a capture agent: is it reachable, and what is it?
 *
 * Shared by the device ping (GET /api/devices/:id/ping, polled by the header)
 * and "Test connection" in the Add/Edit Device dialog (POST /api/devices/test),
 * which checks a URL and key before they are saved. Failures come back as a
 * short `error` plus a `hint` that says what to change — the usual mistakes
 * are a URL without the agent's /api prefix and a missing or wrong API key.
 *
 * Pure apart from the injected fetch, so it is unit-tested (deviceProbe.test.ts).
 */
import { getErrorMessage } from './errors.js';

export const PROBE_TIMEOUT_MS = 5000;

export interface ProbeResult {
  online: boolean;
  latency_ms: number;
  error?: string;
  hint?: string;
  /** From the agent's GET /api/info (agents before 0.1.0 + U4 don't send it). */
  agent_version?: string;
  hostname?: string;
  /** Interfaces in monitor mode (capture needs at least one). */
  monitor_interfaces?: number;
  interfaces?: number;
}

/** `${api_url}/info`, tolerating a trailing slash. */
export const infoUrl = (apiUrl: string): string =>
  apiUrl.endsWith('/') ? `${apiUrl}info` : `${apiUrl}/info`;

/** What a failed probe means, and what to do about it. */
export function describeFailure(status: number | undefined, networkError?: string): { error: string; hint: string } {
  if (status === 401 || status === 403) {
    return {
      error: 'API key rejected',
      hint: 'A network-exposed agent requires its API key: the agent prints it on start, and stores it in data/api_key.',
    };
  }
  if (status === 404) {
    return {
      error: 'No agent API at this URL',
      hint: "The URL must include the agent's /api prefix, e.g. http://192.168.1.100:8080/api",
    };
  }
  if (status !== undefined) {
    return { error: `Agent error (HTTP ${status})`, hint: 'The agent answered but failed; check its log.' };
  }
  const msg = networkError ?? '';
  if (/timeout|aborted/i.test(msg)) {
    return {
      error: `No answer within ${PROBE_TIMEOUT_MS / 1000} s`,
      hint: 'Check the host and port, and that a firewall allows this server to reach the agent.',
    };
  }
  if (/ECONNREFUSED|refused/i.test(msg)) {
    return {
      error: 'Connection refused',
      hint: 'Nothing is listening there. Is the agent running, and bound to an address this server can reach (AGENT_BIND; it defaults to 127.0.0.1)?',
    };
  }
  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(msg)) {
    return { error: 'Host not found', hint: 'Check the hostname or use the IP address.' };
  }
  return { error: 'Connection failed', hint: msg || 'Check the URL and that the agent is running.' };
}

/** The useful bits of the agent's /info answer. */
export function summarizeInfo(info: unknown): Pick<ProbeResult, 'agent_version' | 'hostname' | 'monitor_interfaces' | 'interfaces'> {
  if (!info || typeof info !== 'object') return {};
  const i = info as { agent_version?: unknown; hostname?: unknown; interfaces?: unknown };
  const ifaces = Array.isArray(i.interfaces) ? (i.interfaces as { mode?: unknown }[]) : undefined;
  return {
    ...(typeof i.agent_version === 'string' ? { agent_version: i.agent_version } : {}),
    ...(typeof i.hostname === 'string' && i.hostname ? { hostname: i.hostname } : {}),
    ...(ifaces
      ? { interfaces: ifaces.length, monitor_interfaces: ifaces.filter((x) => x?.mode === 'monitor').length }
      : {}),
  };
}

/** The error's message plus its `cause` (Node's fetch hides ECONNREFUSED there). */
const errorText = (err: unknown): string => {
  const cause = (err as { cause?: { code?: string; message?: string } })?.cause;
  return [getErrorMessage(err, ''), cause?.code, cause?.message].filter(Boolean).join(' ');
};

export async function probeAgent(
  apiUrl: string,
  apiKey: string | null | undefined,
  fetchImpl: typeof fetch = fetch,
  now: () => number = Date.now,
): Promise<ProbeResult> {
  const headers: Record<string, string> = {};
  if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
  const start = now();
  try {
    const r = await fetchImpl(infoUrl(apiUrl), { headers, signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
    const latency_ms = now() - start;
    if (!r.ok) return { online: false, latency_ms, ...describeFailure(r.status) };
    const info = await r.json().catch(() => undefined);
    return { online: true, latency_ms, ...summarizeInfo(info) };
  } catch (err: unknown) {
    return { online: false, latency_ms: now() - start, ...describeFailure(undefined, errorText(err)) };
  }
}
