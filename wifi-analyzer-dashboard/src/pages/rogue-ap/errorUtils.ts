// [B12] Unified helpers for API/proxy response error handling.
// The agent and the proxy return errors in several shapes:
//   { success: false, message: '...' }
//   { success: false, error: '...' }
//   { error: '...' }           (some proxy 4xx/5xx paths)
//   { _offline: true, ... }    (B7 — proxy fallback when the device is unreachable)
// These helpers let callers stop re-implementing the same check each time.

export interface ApiResponseShape {
  success?: boolean;
  message?: string;
  error?: string;
  _offline?: boolean;
  [key: string]: unknown;
}

export const isErrorResponse = (resp: unknown): boolean => {
  if (!resp || typeof resp !== 'object') return false;
  const r = resp as ApiResponseShape;
  if (r.success === false) return true;
  if (r._offline === true) return true;
  if (typeof r.error === 'string' && r.error.length > 0) return true;
  return false;
};

export const getErrorMessage = (resp: unknown, fallback = 'Operation failed'): string => {
  if (!resp || typeof resp !== 'object') return fallback;
  const r = resp as ApiResponseShape;
  if (r._offline) return 'Device is offline — cannot reach agent';
  if (typeof r.message === 'string' && r.message.length > 0) return r.message;
  if (typeof r.error === 'string' && r.error.length > 0) return r.error;
  return fallback;
};
