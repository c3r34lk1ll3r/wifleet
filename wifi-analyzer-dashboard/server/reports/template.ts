/**
 * reports/template.ts — render a ReportData into a self-contained HTML
 * document. Inline CSS only (the PDF renderer loads from a string), with
 * print-optimised page breaks and tables. No external network calls.
 */

import { ReportData, ReportSection, Finding } from './types.js';

const SECTION_TITLES: Record<ReportSection, string> = {
  summary: 'Executive Summary',
  access_points: 'Access Points',
  clients: 'Stations / Clients',
  handshakes: 'Captured Handshakes',
  probes: 'Probe Requests (PNL Leakage)',
  rogue_alerts: 'Rogue AP / Threat Alerts',
  attacks: 'Attack Activity Log',
  findings: 'Findings & Recommendations',
};

const SEVERITY_COLOUR: Record<Finding['severity'], string> = {
  critical: '#7f1d1d',
  high: '#b91c1c',
  medium: '#b45309',
  low: '#1d4ed8',
  info: '#374151',
};

function escapeHtml(s: unknown): string {
  if (s === null || s === undefined) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDate(s: string | null | undefined): string {
  if (!s) return '—';
  try {
    const d = new Date(s);
    if (Number.isNaN(d.getTime())) return escapeHtml(s);
    return d.toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
  } catch {
    return escapeHtml(s);
  }
}

function safe(v: unknown, fallback = '—'): string {
  if (v === null || v === undefined || v === '') return fallback;
  return escapeHtml(v);
}

function devicePill(record: any, devicesById: Map<number, string>): string {
  const id = record._device_id;
  const name = record._device_name ?? (id !== undefined ? devicesById.get(id) : null);
  if (!name) return '';
  return `<span class="dev-pill">${escapeHtml(name)}</span>`;
}

// ── Section renderers ───────────────────────────────────────────────────────

function renderCover(d: ReportData): string {
  const range = d.meta.time_from || d.meta.time_to
    ? `${formatDate(d.meta.time_from)} → ${formatDate(d.meta.time_to)}`
    : 'Full retained capture window';
  return `
  <section class="cover">
    <div class="cover-mark">CONFIDENTIAL</div>
    <h1>${escapeHtml(d.meta.title)}</h1>
    <p class="cover-sub">Wireless Penetration Test Report</p>
    <table class="cover-meta">
      <tr><th>Operator</th><td>${safe(d.meta.operator)}</td></tr>
      <tr><th>Engagement Window</th><td>${range}</td></tr>
      <tr><th>Generated</th><td>${formatDate(d.meta.created_at)}</td></tr>
      <tr><th>Sensors</th><td>${d.meta.devices.map((dv) =>
        `${escapeHtml(dv.name)} <span class="muted">#${dv.id}${dv.online ? '' : ' offline'}</span>`,
      ).join(', ') || '—'}</td></tr>
      <tr><th>Scope</th><td>${safe(d.meta.scope, 'Not specified')}</td></tr>
    </table>
    <p class="cover-disclaimer">
      This report contains the technical findings of an authorised wireless security assessment.
      Distribution is restricted to the engagement stakeholders. Reproduction or disclosure
      outside this group is prohibited.
    </p>
  </section>`;
}

function renderSummary(d: ReportData): string {
  const s = d.summary;
  const card = (label: string, value: number | string, klass = '') =>
    `<div class="kpi ${klass}"><div class="kpi-v">${value}</div><div class="kpi-l">${label}</div></div>`;
  const fc = s.finding_counts;
  const findingsRow = (Object.keys(fc) as Finding['severity'][])
    .filter((k) => fc[k] > 0)
    .map((k) =>
      `<span class="sev sev-${k}">${k.toUpperCase()}: ${fc[k]}</span>`,
    ).join(' ');
  return `
  <section class="page-break">
    <h2>${SECTION_TITLES.summary}</h2>
    <div class="kpi-grid">
      ${card('Access Points', s.ap_count)}
      ${card('Stations', s.client_count)}
      ${card('Handshakes', s.handshake_count, s.handshake_count > 0 ? 'kpi-warn' : '')}
      ${card('Probe Requests', s.probe_count)}
      ${card('Active Alerts', s.active_alerts, s.active_alerts > 0 ? 'kpi-warn' : '')}
      ${card('Open APs', s.open_aps, s.open_aps > 0 ? 'kpi-warn' : '')}
      ${card('WEP APs', s.wep_aps, s.wep_aps > 0 ? 'kpi-bad' : '')}
      ${card('WPS Enabled', s.wps_enabled, s.wps_enabled > 0 ? 'kpi-warn' : '')}
    </div>
    ${findingsRow ? `<p class="findings-summary">Findings by severity: ${findingsRow}</p>` : ''}
    <h3>Encryption Posture</h3>
    <table class="data">
      <thead><tr><th>Posture</th><th>Count</th></tr></thead>
      <tbody>
        <tr><td>Open</td><td>${s.open_aps}</td></tr>
        <tr><td>WEP</td><td>${s.wep_aps}</td></tr>
        <tr><td>WPA / WPA2 Personal</td><td>${s.wpa_personal}</td></tr>
        <tr><td>WPA Enterprise (802.1X)</td><td>${s.wpa_enterprise}</td></tr>
        <tr><td>WPA3 / SAE</td><td>${s.wpa3_aps}</td></tr>
        <tr><td>WPS Advertised</td><td>${s.wps_enabled}</td></tr>
      </tbody>
    </table>
  </section>`;
}

function renderAccessPoints(d: ReportData, devicesById: Map<number, string>): string {
  if (d.access_points.length === 0) {
    return `<section class="page-break"><h2>${SECTION_TITLES.access_points}</h2><p class="empty">No access points captured.</p></section>`;
  }
  const rows = d.access_points
    .slice()
    .sort((a, b) => (b.signal_strength ?? -200) - (a.signal_strength ?? -200))
    .map((ap) => `
      <tr>
        <td><code>${safe(ap.bssid)}</code></td>
        <td>${safe(ap.ssid, '<span class="muted">&lt;hidden&gt;</span>')}</td>
        <td>${safe(ap.vendor)}</td>
        <td>${safe(ap.channel)}</td>
        <td>${safe(ap.signal_strength)}</td>
        <td>${safe(ap.encryption ?? ap.security)}</td>
        <td>${ap.wps_enabled || ap.wps ? 'Yes' : ''}</td>
        <td>${formatDate(ap.first_seen)}</td>
        <td>${formatDate(ap.last_seen)}</td>
        <td>${devicePill(ap, devicesById)}</td>
      </tr>`).join('');
  return `
  <section class="page-break">
    <h2>${SECTION_TITLES.access_points} <span class="count">(${d.access_points.length})</span></h2>
    <table class="data">
      <thead><tr>
        <th>BSSID</th><th>SSID</th><th>Vendor</th><th>Ch</th><th>RSSI</th>
        <th>Encryption</th><th>WPS</th><th>First Seen</th><th>Last Seen</th><th>Sensor</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </section>`;
}

function renderClients(d: ReportData, devicesById: Map<number, string>): string {
  if (d.clients.length === 0) {
    return `<section class="page-break"><h2>${SECTION_TITLES.clients}</h2><p class="empty">No stations captured.</p></section>`;
  }
  const rows = d.clients.map((c) => {
    const mac = c.client_mac ?? c.mac_address ?? c.mac;
    const aps = Array.isArray(c.associated_aps) ? c.associated_aps.join(', ') : (c.associated_ap ?? '');
    const probes = Array.isArray(c.probed_ssids) ? c.probed_ssids.join(', ') : '';
    return `
      <tr>
        <td><code>${safe(mac)}</code></td>
        <td>${safe(c.vendor)}</td>
        <td>${safe(aps, '<span class="muted">unassociated</span>')}</td>
        <td>${safe(c.signal_strength ?? c.avg_signal_strength)}</td>
        <td class="wrap">${safe(probes)}</td>
        <td>${formatDate(c.first_seen)}</td>
        <td>${formatDate(c.last_seen)}</td>
        <td>${devicePill(c, devicesById)}</td>
      </tr>`;
  }).join('');
  return `
  <section class="page-break">
    <h2>${SECTION_TITLES.clients} <span class="count">(${d.clients.length})</span></h2>
    <table class="data">
      <thead><tr>
        <th>MAC</th><th>Vendor</th><th>Associated AP(s)</th>
        <th>RSSI</th><th>PNL / Probed SSIDs</th><th>First Seen</th><th>Last Seen</th><th>Sensor</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </section>`;
}

function renderHandshakes(d: ReportData, devicesById: Map<number, string>): string {
  if (d.handshakes.length === 0) {
    return `<section class="page-break"><h2>${SECTION_TITLES.handshakes}</h2><p class="empty">No handshakes captured during the engagement window.</p></section>`;
  }
  const rows = d.handshakes.map((h) => `
    <tr>
      <td>${safe(h.ssid ?? h.essid)}</td>
      <td><code>${safe(h.ap_mac ?? h.bssid)}</code></td>
      <td><code>${safe(h.client_mac)}</code></td>
      <td>${safe(h.handshake_type ?? h.type ?? (h.is_pmkid ? 'PMKID' : '4-way'))}</td>
      <td>${formatDate(h.timestamp ?? h.captured_at)}</td>
      <td>${safe(h.filename ?? h.pcap_filename)}</td>
      <td>${devicePill(h, devicesById)}</td>
    </tr>`).join('');
  return `
  <section class="page-break">
    <h2>${SECTION_TITLES.handshakes} <span class="count">(${d.handshakes.length})</span></h2>
    <p class="note">Captured material is suitable for offline cracking via hashcat / aircrack-ng. PCAP files are not embedded in this report — refer to the agent's <code>captures/</code> directory using the filenames below.</p>
    <table class="data">
      <thead><tr>
        <th>SSID</th><th>AP MAC</th><th>Client MAC</th><th>Type</th>
        <th>Captured</th><th>PCAP File</th><th>Sensor</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </section>`;
}

function renderProbes(d: ReportData, devicesById: Map<number, string>): string {
  if (d.probes.length === 0) {
    return `<section class="page-break"><h2>${SECTION_TITLES.probes}</h2><p class="empty">No directed probe requests captured.</p></section>`;
  }
  const rows = d.probes.slice(0, 500).map((p) => `
    <tr>
      <td><code>${safe(p.client_mac ?? p.mac)}</code></td>
      <td>${safe(p.ssid, '<span class="muted">&lt;broadcast&gt;</span>')}</td>
      <td>${safe(p.signal_strength)}</td>
      <td>${formatDate(p.timestamp ?? p.last_seen)}</td>
      <td>${devicePill(p, devicesById)}</td>
    </tr>`).join('');
  const truncated = d.probes.length > 500 ? `<p class="note">Showing first 500 of ${d.probes.length} probe requests.</p>` : '';
  return `
  <section class="page-break">
    <h2>${SECTION_TITLES.probes} <span class="count">(${d.probes.length})</span></h2>
    <p class="note">Directed probes leak entries from a client's Preferred Network List, enabling Karma/MANA attacks.</p>
    ${truncated}
    <table class="data">
      <thead><tr><th>Client MAC</th><th>SSID</th><th>RSSI</th><th>Last Seen</th><th>Sensor</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </section>`;
}

function renderAlerts(d: ReportData, devicesById: Map<number, string>): string {
  if (d.rogue_alerts.length === 0) {
    return `<section class="page-break"><h2>${SECTION_TITLES.rogue_alerts}</h2><p class="empty">No rogue / threat alerts in scope.</p></section>`;
  }
  const rows = d.rogue_alerts.map((a) => `
    <tr class="${a.dismissed ? 'dim' : ''}">
      <td><strong>${safe(a.alert_type ?? a.type)}</strong></td>
      <td>${safe(a.severity ?? '')}</td>
      <td>${safe(a.ssid)}</td>
      <td><code>${safe(a.bssid)}</code></td>
      <td>${formatDate(a.timestamp)}</td>
      <td>${a.dismissed ? 'dismissed' : 'active'}</td>
      <td class="wrap">${safe(a.description ?? a.details)}</td>
      <td>${devicePill(a, devicesById)}</td>
    </tr>`).join('');
  return `
  <section class="page-break">
    <h2>${SECTION_TITLES.rogue_alerts} <span class="count">(${d.rogue_alerts.length})</span></h2>
    <table class="data">
      <thead><tr>
        <th>Type</th><th>Sev</th><th>SSID</th><th>BSSID</th>
        <th>Timestamp</th><th>State</th><th>Details</th><th>Sensor</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </section>`;
}

function renderAttacks(d: ReportData, devicesById: Map<number, string>): string {
  if (d.attacks.length === 0) {
    return `<section class="page-break"><h2>${SECTION_TITLES.attacks}</h2><p class="empty">No active attack processes recorded at report generation.</p></section>`;
  }
  const rows = d.attacks.map((a) => `
    <tr>
      <td>${safe(a.attack_type ?? a.type)}</td>
      <td>${safe(a.target_bssid ?? a.bssid)}</td>
      <td>${safe(a.interface)}</td>
      <td>${safe(a.attack_id ?? a.id)}</td>
      <td>${formatDate(a.start_time ?? a.started_at)}</td>
      <td>${devicePill(a, devicesById)}</td>
    </tr>`).join('');
  return `
  <section class="page-break">
    <h2>${SECTION_TITLES.attacks} <span class="count">(${d.attacks.length})</span></h2>
    <p class="note">Attacks active at the time of report generation. Historical attack timeline is not retained server-side.</p>
    <table class="data">
      <thead><tr><th>Type</th><th>Target</th><th>Interface</th><th>ID</th><th>Started</th><th>Sensor</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </section>`;
}

function renderFindings(d: ReportData): string {
  if (d.findings.length === 0) {
    return `<section class="page-break"><h2>${SECTION_TITLES.findings}</h2><p class="empty">No findings derived from the captured data.</p></section>`;
  }
  const order: Finding['severity'][] = ['critical', 'high', 'medium', 'low', 'info'];
  const sorted = d.findings.slice().sort(
    (a, b) => order.indexOf(a.severity) - order.indexOf(b.severity),
  );
  const blocks = sorted.map((f, i) => `
    <article class="finding">
      <header>
        <span class="sev sev-${f.severity}" style="background:${SEVERITY_COLOUR[f.severity]}">
          ${f.severity.toUpperCase()}
        </span>
        <h3>F-${(i + 1).toString().padStart(3, '0')} · ${escapeHtml(f.title)}</h3>
        <span class="finding-cat">${escapeHtml(f.category)}</span>
      </header>
      <p>${escapeHtml(f.description)}</p>
      ${f.evidence.length > 0 ? `
        <h4>Evidence</h4>
        <ul class="evidence">${f.evidence.map((e) => `<li><code>${escapeHtml(e)}</code></li>`).join('')}</ul>
      ` : ''}
      <h4>Recommendation</h4>
      <p>${escapeHtml(f.recommendation)}</p>
    </article>`).join('');
  return `
  <section class="page-break">
    <h2>${SECTION_TITLES.findings} <span class="count">(${sorted.length})</span></h2>
    ${blocks}
  </section>`;
}

// ── CSS ─────────────────────────────────────────────────────────────────────

const STYLES = `
@page { size: A4; margin: 18mm 14mm 22mm 14mm; }
* { box-sizing: border-box; }
html, body {
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
  font-size: 10pt; line-height: 1.4; color: #111827; background: #fff; margin: 0;
}
code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 9pt; background: #f3f4f6; padding: 1px 4px; border-radius: 3px; }
.muted { color: #6b7280; }
.empty { color: #6b7280; font-style: italic; }
.note { color: #374151; background: #f9fafb; border-left: 3px solid #9ca3af; padding: 6px 10px; margin: 8px 0; font-size: 9pt; }
.count { color: #6b7280; font-weight: 400; font-size: 0.8em; }
.dev-pill { display: inline-block; padding: 1px 6px; background: #e5e7eb; color: #1f2937; border-radius: 3px; font-size: 8pt; font-family: ui-monospace, monospace; }
.page-break { page-break-before: always; }
section { padding: 0; margin: 0; }
h1 { font-size: 28pt; margin: 0 0 4mm; letter-spacing: -0.02em; }
h2 { font-size: 16pt; margin: 0 0 6mm; padding-bottom: 3mm; border-bottom: 1.5pt solid #111827; }
h3 { font-size: 12pt; margin: 6mm 0 3mm; }
h4 { font-size: 10pt; margin: 4mm 0 1mm; color: #374151; text-transform: uppercase; letter-spacing: 0.04em; font-weight: 600; }

/* Cover */
.cover { display: flex; flex-direction: column; height: 100vh; padding-top: 30mm; page-break-after: always; }
.cover-mark { font-size: 9pt; letter-spacing: 0.3em; color: #b91c1c; font-weight: 700; margin-bottom: 8mm; }
.cover-sub { font-size: 13pt; color: #4b5563; margin: 0 0 14mm; }
.cover-meta { width: 100%; border-collapse: collapse; margin-bottom: auto; }
.cover-meta th, .cover-meta td { text-align: left; padding: 4px 8px; border-bottom: 0.5pt solid #d1d5db; vertical-align: top; }
.cover-meta th { width: 35%; color: #6b7280; font-weight: 500; }
.cover-disclaimer { font-size: 8pt; color: #6b7280; line-height: 1.6; border-top: 0.5pt solid #d1d5db; padding-top: 6mm; margin-top: 10mm; }

/* KPI grid (summary) */
.kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 4mm; margin: 4mm 0 8mm; }
.kpi { padding: 3mm; border: 0.5pt solid #d1d5db; border-radius: 4px; text-align: center; background: #fff; }
.kpi-v { font-size: 18pt; font-weight: 700; color: #111827; }
.kpi-l { font-size: 8pt; color: #6b7280; text-transform: uppercase; letter-spacing: 0.05em; margin-top: 1mm; }
.kpi-warn { background: #fffbeb; border-color: #fbbf24; }
.kpi-warn .kpi-v { color: #b45309; }
.kpi-bad { background: #fef2f2; border-color: #f87171; }
.kpi-bad .kpi-v { color: #b91c1c; }
.findings-summary { font-size: 9pt; }

/* Severity tags */
.sev { display: inline-block; padding: 1px 8px; border-radius: 3px; color: #fff; font-size: 8pt; font-weight: 700; letter-spacing: 0.05em; margin-right: 4px; }
.sev-critical { background: #7f1d1d; }
.sev-high { background: #b91c1c; }
.sev-medium { background: #b45309; }
.sev-low { background: #1d4ed8; }
.sev-info { background: #374151; }

/* Tables */
table.data { width: 100%; border-collapse: collapse; font-size: 8.5pt; margin: 2mm 0 4mm; }
table.data thead { display: table-header-group; }
table.data tr { page-break-inside: avoid; }
table.data th, table.data td { padding: 4px 6px; text-align: left; vertical-align: top; border-bottom: 0.25pt solid #e5e7eb; }
table.data th { background: #111827; color: #fff; font-weight: 600; font-size: 8pt; text-transform: uppercase; letter-spacing: 0.04em; }
table.data tbody tr:nth-child(even) { background: #fafafa; }
table.data tr.dim td { color: #9ca3af; }
table.data td.wrap { word-break: break-word; max-width: 280px; }

/* Findings */
.finding { border: 0.5pt solid #d1d5db; border-radius: 4px; padding: 4mm; margin-bottom: 4mm; page-break-inside: avoid; }
.finding header { display: flex; align-items: baseline; gap: 6px; margin-bottom: 2mm; flex-wrap: wrap; }
.finding header h3 { margin: 0; flex: 1; font-size: 11pt; }
.finding-cat { font-size: 8pt; color: #6b7280; text-transform: uppercase; letter-spacing: 0.05em; }
.finding ul.evidence { margin: 1mm 0 2mm; padding-left: 6mm; font-size: 9pt; }
.finding ul.evidence li { margin-bottom: 1mm; }
`;

// ── Public API ──────────────────────────────────────────────────────────────

export function renderReportHtml(data: ReportData): string {
  const sections = new Set<ReportSection>(data.meta.sections);
  const devicesById = new Map(data.meta.devices.map((d) => [d.id, d.name]));

  const parts: string[] = [];
  parts.push(renderCover(data));
  if (sections.has('summary')) parts.push(renderSummary(data));
  if (sections.has('findings')) parts.push(renderFindings(data));
  if (sections.has('access_points')) parts.push(renderAccessPoints(data, devicesById));
  if (sections.has('clients')) parts.push(renderClients(data, devicesById));
  if (sections.has('handshakes')) parts.push(renderHandshakes(data, devicesById));
  if (sections.has('probes')) parts.push(renderProbes(data, devicesById));
  if (sections.has('rogue_alerts')) parts.push(renderAlerts(data, devicesById));
  if (sections.has('attacks')) parts.push(renderAttacks(data, devicesById));

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escapeHtml(data.meta.title)}</title>
<style>${STYLES}</style>
</head>
<body>
${parts.join('\n')}
</body>
</html>`;
}
