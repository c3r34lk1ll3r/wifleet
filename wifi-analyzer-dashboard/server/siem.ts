import { getErrorMessage } from './errors.js';
/**
 * siem.ts — SIEM connector push logic.
 *
 * Formats WiFi security alerts per SIEM platform and pushes via HTTP.
 * Supports Splunk ES, Elastic Defense, and IBM QRadar.
 */

import {
  SiemConnector,
  getEnabledSiemConnectors,
  updateSiemConnectorStatus,
} from './database.js';

interface PushResult {
  ok: boolean;
  status?: number;
  error?: string;
}

// ── Formatters ────────────────────────────────────────────────────────────────

function formatForSplunk(alerts: any[]): { body: string; contentType: string } {
  const events = alerts.map((alert) =>
    JSON.stringify({
      event: alert,
      sourcetype: 'wifi_security_alert',
      source: 'wifi-analyzer',
    })
  );
  return { body: events.join('\n'), contentType: 'application/json' };
}

function formatForElastic(alerts: any[]): { body: string; contentType: string } {
  const lines: string[] = [];
  for (const alert of alerts) {
    lines.push(JSON.stringify({ index: { _index: 'wifi-security-alerts' } }));
    lines.push(JSON.stringify(alert));
  }
  return { body: lines.join('\n') + '\n', contentType: 'application/x-ndjson' };
}

function formatForQRadar(alerts: any[]): { body: string; contentType: string } {
  return { body: JSON.stringify(alerts), contentType: 'application/json' };
}

// ── Push ──────────────────────────────────────────────────────────────────────

function buildHeaders(connector: SiemConnector): Record<string, string> {
  const headers: Record<string, string> = {};
  switch (connector.siem_type) {
    case 'splunk':
      headers['Authorization'] = `Splunk ${connector.auth_token}`;
      break;
    case 'elastic':
      if (connector.auth_type === 'basic') {
        headers['Authorization'] = `Basic ${connector.auth_token}`;
      } else {
        headers['Authorization'] = `ApiKey ${connector.auth_token}`;
      }
      break;
    case 'qradar':
      headers['SEC'] = connector.auth_token;
      break;
  }
  return headers;
}

function buildUrl(connector: SiemConnector): string {
  const base = connector.url.replace(/\/+$/, '');
  switch (connector.siem_type) {
    case 'splunk':
      return `${base}/services/collector/event`;
    case 'elastic':
      return `${base}/_bulk`;
    case 'qradar':
      return `${base}/api/ariel/events`;
    default:
      return base;
  }
}

function formatAlerts(connector: SiemConnector, alerts: any[]): { body: string; contentType: string } {
  switch (connector.siem_type) {
    case 'splunk':
      return formatForSplunk(alerts);
    case 'elastic':
      return formatForElastic(alerts);
    case 'qradar':
      return formatForQRadar(alerts);
    default:
      return { body: JSON.stringify(alerts), contentType: 'application/json' };
  }
}

export async function pushAlertsToSiem(connector: SiemConnector, alerts: any[]): Promise<PushResult> {
  if (alerts.length === 0) return { ok: true, status: 200 };

  const url = buildUrl(connector);
  const headers = buildHeaders(connector);
  const { body, contentType } = formatAlerts(connector, alerts);
  headers['Content-Type'] = contentType;

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body,
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok) {
      return { ok: true, status: res.status };
    }
    const text = await res.text().catch(() => '');
    return { ok: false, status: res.status, error: text || `HTTP ${res.status}` };
  } catch (err: unknown) {
    return { ok: false, error: getErrorMessage(err, 'Connection failed') };
  }
}

export async function testSiemConnection(connector: SiemConnector): Promise<PushResult> {
  const testAlert = {
    id: 'test',
    type: 'connection_test',
    severity: 'low',
    message: 'WiFi Analyzer SIEM connectivity test',
    timestamp: new Date().toISOString(),
    source: 'wifi-analyzer',
  };
  return pushAlertsToSiem(connector, [testAlert]);
}

export async function forwardNewAlerts(userId: number, alerts: any[]): Promise<void> {
  if (!alerts || alerts.length === 0) return;

  const connectors = getEnabledSiemConnectors(userId);
  if (connectors.length === 0) return;

  for (const connector of connectors) {
    // Filter alerts newer than last push
    const newAlerts = connector.last_push_alert_ts
      ? alerts.filter((a) => {
          const alertTs = a.detected_at || a.timestamp || a.created_at;
          return alertTs && alertTs > connector.last_push_alert_ts!;
        })
      : alerts;

    if (newAlerts.length === 0) continue;

    const now = new Date().toISOString();
    const result = await pushAlertsToSiem(connector, newAlerts);

    // Determine latest alert timestamp for bookmarking
    const latestTs = newAlerts.reduce((max: string | null, a: any) => {
      const ts = a.detected_at || a.timestamp || a.created_at;
      return ts && (!max || ts > max) ? ts : max;
    }, connector.last_push_alert_ts);

    updateSiemConnectorStatus(
      connector.id,
      now,
      result.ok ? `ok (${newAlerts.length} alerts)` : `error: ${result.error}`,
      latestTs,
    );
  }
}
