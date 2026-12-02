import { getToken } from './authApi';

export const API_BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:3001/api';

export const authHeaders = (): HeadersInit => {
  const token = getToken();
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
};

/** [U2] Non-2xx response. Carries the status and the server's `error` text
 *  (the proxy distinguishes 404 "not found" from 502 "no device reachable"). */
export class HttpError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = 'HttpError';
  }
}

async function toHttpError(res: Response): Promise<HttpError> {
  let detail: string | undefined;
  try {
    const body = await res.json();
    if (body && typeof body.error === 'string') detail = body.error;
  } catch {
    // non-JSON error body
  }
  return new HttpError(res.status, detail ?? `Request failed: ${res.status} ${res.statusText}`);
}

export function buildProxyUrl(path: string, deviceId?: number): string {
  return deviceId ? `${API_BASE}${path}?device_id=${deviceId}` : `${API_BASE}${path}`;
}

export async function getJson<T = any>(path: string): Promise<T> {
  const res = await fetch(path, { headers: authHeaders() });
  if (!res.ok) throw await toHttpError(res);
  return res.json();
}

export async function postJson<T = any>(path: string, body: object): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(body),
  });
  if (!res.ok) throw await toHttpError(res);
  return res.json();
}

export async function putJson<T = any>(path: string, body: object): Promise<T> {
  const res = await fetch(path, {
    method: 'PUT',
    headers: authHeaders(),
    body: JSON.stringify(body),
  });
  if (!res.ok) throw await toHttpError(res);
  return res.json();
}

export async function deleteJson(path: string, body?: object): Promise<void> {
  const res = await fetch(path, {
    method: 'DELETE',
    headers: authHeaders(),
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok && res.status !== 404) throw await toHttpError(res);
}
