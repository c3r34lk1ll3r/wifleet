/**
 * reports/collector.ts — fan-out data collection across enabled devices.
 *
 * For each selected device, hits the agent's read endpoints in parallel,
 * tags every record with its source device, applies the time filter, and
 * derives offensive-security findings via simple heuristics. The Rust agent
 * is NOT modified — we work with whatever the existing endpoints return.
 *
 * Endpoints consumed (per device, all GET):
 *   /info          → system / interface info
 *   /ap            → access points
 *   /client        → stations
 *   /handshakes    → captured 4-way / PMKID handshakes
 *   /probes        → directed probe requests (PNL leakage)
 *   /rogue/alerts  → rogue-AP detection alerts
 *   /attack/active → active attack processes
 */

import { Device, getEnabledDevices, getDevice } from '../database.js';
import {
  ReportRequest,
  ReportData,
  ReportSection,
  DeviceEntry,
  Finding,
  ReportSummary,
} from './types.js';

const FETCH_TIMEOUT_MS = 8000;

// ── Per-device fetch ────────────────────────────────────────────────────────

async function deviceFetch(device: Device, path: string): Promise<any | null> {
  const url = device.api_url.endsWith('/')
    ? `${device.api_url}${path.startsWith('/') ? path.slice(1) : path}`
    : `${device.api_url}${path.startsWith('/') ? path : '/' + path}`;
  const headers: HeadersInit = {};
  if (device.api_key) headers['Authorization'] = `Bearer ${device.api_key}`;
  try {
    const r = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  }
}

// ── Time filter helpers ─────────────────────────────────────────────────────

function inRange(ts: string | null | undefined, from: number, to: number): boolean {
  if (!ts) return true; // missing timestamp → keep (no information to exclude)
  const t = new Date(ts).getTime();
  if (Number.isNaN(t)) return true;
  return t >= from && t <= to;
}

function rangeOverlaps(
  first: string | null | undefined,
  last: string | null | undefined,
  from: number,
  to: number,
): boolean {
  // Keep if activity window [first, last] intersects [from, to]
  const f = first ? new Date(first).getTime() : null;
  const l = last ? new Date(last).getTime() : null;
  if (f === null && l === null) return true;
  const start = f ?? l ?? 0;
  const end = l ?? f ?? Number.MAX_SAFE_INTEGER;
  return start <= to && end >= from;
}

// ── Merge/dedup utilities ───────────────────────────────────────────────────

function tag(record: any, device: Device): any {
  return { ...record, _device_id: device.id, _device_name: device.name };
}

function dedupBy<T>(items: T[], key: (x: T) => string): T[] {
  const map = new Map<string, T>();
  for (const it of items) {
    const k = key(it);
    if (!k) continue;
    if (!map.has(k)) map.set(k, it);
  }
  return [...map.values()];
}

// ── Findings (offensive heuristics) ─────────────────────────────────────────

function deriveFindings(data: {
  access_points: any[];
  clients: any[];
  handshakes: any[];
  probes: any[];
  rogue_alerts: any[];
}): Finding[] {
  const findings: Finding[] = [];

  // Open networks
  const openAps = data.access_points.filter((ap) =>
    /open|none/i.test(String(ap.encryption ?? ap.security ?? '')) ||
    (Array.isArray(ap.security) && ap.security.length === 0),
  );
  if (openAps.length > 0) {
    findings.push({
      severity: 'high',
      category: 'Encryption',
      title: `${openAps.length} open access point(s) detected`,
      description:
        'Networks transmitting management/data frames without encryption expose all client traffic to passive eavesdropping and credential harvesting via rogue twins.',
      evidence: openAps.slice(0, 25).map((ap) => `${ap.ssid || '<hidden>'} (${ap.bssid}) ch ${ap.channel ?? '?'}`),
      recommendation:
        'Disable open SSIDs or place them on an isolated VLAN with captive-portal egress filtering. Migrate guest networks to WPA2/WPA3-Personal at minimum.',
    });
  }

  // WEP
  const wepAps = data.access_points.filter((ap) =>
    /wep/i.test(String(ap.encryption ?? ap.security ?? '')),
  );
  if (wepAps.length > 0) {
    findings.push({
      severity: 'critical',
      category: 'Encryption',
      title: `${wepAps.length} WEP-encrypted access point(s) detected`,
      description:
        'WEP keys can be recovered in minutes with publicly available tooling (aircrack-ng, hashcat). Any device on these networks is fully exposed.',
      evidence: wepAps.slice(0, 25).map((ap) => `${ap.ssid || '<hidden>'} (${ap.bssid})`),
      recommendation: 'Decommission immediately. Migrate all clients to WPA2/WPA3.',
    });
  }

  // WPS enabled
  const wpsAps = data.access_points.filter((ap) =>
    Boolean(ap.wps_enabled ?? ap.wps) ||
    /wps/i.test(String(ap.capabilities ?? '')),
  );
  if (wpsAps.length > 0) {
    findings.push({
      severity: 'high',
      category: 'Protocol',
      title: `${wpsAps.length} access point(s) advertising WPS`,
      description:
        'WPS PIN authentication is vulnerable to online brute-force (Pixie Dust, Reaver). A weak PIN can disclose the WPA2 PSK.',
      evidence: wpsAps.slice(0, 25).map((ap) => `${ap.ssid || '<hidden>'} (${ap.bssid})`),
      recommendation: 'Disable WPS on the AP. If required for onboarding, restrict to push-button mode and rotate the PSK after use.',
    });
  }

  // Captured handshakes → offline crack risk
  if (data.handshakes.length > 0) {
    findings.push({
      severity: 'high',
      category: 'Credential Exposure',
      title: `${data.handshakes.length} WPA handshake(s) captured`,
      description:
        'Captured 4-way / PMKID material can be cracked offline against wordlists or rule-based attacks. A weak PSK means full network compromise.',
      evidence: data.handshakes.slice(0, 25).map((h) =>
        `${h.ssid ?? h.essid ?? '<unknown>'} (${h.ap_mac ?? h.bssid ?? '?'}) — client ${h.client_mac ?? '?'}`,
      ),
      recommendation:
        'Audit PSK strength (≥ 20 random characters), rotate the key, and consider migration to WPA3-SAE which resists offline cracking.',
    });
  }

  // PNL leakage / hidden-network probing
  const hiddenSsidProbes = data.probes.filter((p) => p.ssid && String(p.ssid).trim().length > 0);
  if (hiddenSsidProbes.length > 0) {
    const uniqueSsids = new Set(hiddenSsidProbes.map((p) => p.ssid));
    findings.push({
      severity: 'medium',
      category: 'Client Privacy',
      title: `${uniqueSsids.size} unique SSID(s) leaked via directed probe requests`,
      description:
        'Clients broadcasting SSIDs from their Preferred Network List enable Karma/MANA-style evil-twin attacks: an attacker can impersonate any of these networks to harvest credentials or pivot.',
      evidence: [...uniqueSsids].slice(0, 25).map((s) => String(s)),
      recommendation:
        'Enable "Auto-join only when in range" / disable hidden-network auto-probing on managed devices. Remove unused saved networks.',
    });
  }

  // Active rogue alerts
  const activeAlerts = data.rogue_alerts.filter((a) => !a.dismissed);
  if (activeAlerts.length > 0) {
    findings.push({
      severity: 'high',
      category: 'Active Threat',
      title: `${activeAlerts.length} active rogue / evil-twin alert(s)`,
      description:
        'The detection engine flagged anomalous AP behavior (impersonation, beacon flood, karma response) during the engagement window.',
      evidence: activeAlerts.slice(0, 25).map((a) =>
        `${a.alert_type ?? a.type ?? 'unknown'} — ${a.ssid ?? ''} ${a.bssid ?? ''} @ ${a.timestamp ?? '?'}`,
      ),
      recommendation:
        'Investigate each alert. Confirm whether the BSSID belongs to a sanctioned AP. Triangulate physical location via signal strength across sensors.',
    });
  }

  // WPA-Personal heavy environment (informational)
  const wpaPersonal = data.access_points.filter((ap) => {
    const s = String(ap.encryption ?? ap.security ?? '').toLowerCase();
    return (s.includes('wpa') && !s.includes('eap') && !s.includes('enterprise')) || s.includes('psk');
  });
  if (wpaPersonal.length > 0 && data.handshakes.length === 0) {
    findings.push({
      severity: 'info',
      category: 'Posture',
      title: `${wpaPersonal.length} WPA-Personal network(s) in scope`,
      description:
        'No handshakes captured for these networks during the engagement, but they remain crackable if a 4-way or PMKID is later obtained.',
      evidence: [],
      recommendation:
        'Consider WPA2-Enterprise (802.1X) for corporate networks; rotate PSKs on shared networks regularly.',
    });
  }

  return findings;
}

// ── Summary ─────────────────────────────────────────────────────────────────

function summarise(data: {
  access_points: any[];
  clients: any[];
  handshakes: any[];
  probes: any[];
  rogue_alerts: any[];
  attacks: any[];
  findings: Finding[];
}): ReportSummary {
  const isOpen = (ap: any) =>
    /open|none/i.test(String(ap.encryption ?? ap.security ?? '')) ||
    (Array.isArray(ap.security) && ap.security.length === 0);
  const isWep = (ap: any) => /wep/i.test(String(ap.encryption ?? ap.security ?? ''));
  const enc = (ap: any) => String(ap.encryption ?? ap.security ?? '').toLowerCase();
  const isEnt = (ap: any) => enc(ap).includes('eap') || enc(ap).includes('enterprise');
  const isWpa3 = (ap: any) => enc(ap).includes('wpa3') || enc(ap).includes('sae');
  const isWpaPersonal = (ap: any) =>
    !isOpen(ap) && !isWep(ap) && !isEnt(ap) && (enc(ap).includes('wpa') || enc(ap).includes('psk'));
  const isWps = (ap: any) =>
    Boolean(ap.wps_enabled ?? ap.wps) || /wps/i.test(String(ap.capabilities ?? ''));

  const findingCounts: Record<Finding['severity'], number> = {
    critical: 0, high: 0, medium: 0, low: 0, info: 0,
  };
  for (const f of data.findings) findingCounts[f.severity]++;

  return {
    ap_count: data.access_points.length,
    client_count: data.clients.length,
    handshake_count: data.handshakes.length,
    probe_count: data.probes.length,
    alert_count: data.rogue_alerts.length,
    active_alerts: data.rogue_alerts.filter((a) => !a.dismissed).length,
    attack_count: data.attacks.length,
    open_aps: data.access_points.filter(isOpen).length,
    wep_aps: data.access_points.filter(isWep).length,
    wpa_personal: data.access_points.filter(isWpaPersonal).length,
    wpa_enterprise: data.access_points.filter(isEnt).length,
    wpa3_aps: data.access_points.filter(isWpa3).length,
    wps_enabled: data.access_points.filter(isWps).length,
    hidden_ssid_probes: data.probes.filter((p) => p.ssid && String(p.ssid).trim().length > 0).length,
    finding_counts: findingCounts,
  };
}

// ── Public API ──────────────────────────────────────────────────────────────

export async function collectReportData(
  userId: number,
  req: ReportRequest,
): Promise<ReportData> {
  const sections = new Set<ReportSection>(req.sections);

  // Resolve target devices
  const allEnabled = getEnabledDevices(userId);
  let devices: Device[];
  if (req.device_ids && req.device_ids.length > 0) {
    devices = req.device_ids
      .map((id) => getDevice(userId, id))
      .filter((d): d is Device => !!d && d.enabled);
  } else {
    devices = allEnabled;
  }

  // Time window in epoch-ms (open-ended on either side if not provided)
  const fromMs = req.time_from ? new Date(req.time_from).getTime() : 0;
  const toMs = req.time_to ? new Date(req.time_to).getTime() : Date.now() + 24 * 3600_000;

  const wantsApSection =
    sections.has('access_points') || sections.has('summary') || sections.has('findings');
  const wantsClients = sections.has('clients') || sections.has('summary');
  const wantsHandshakes =
    sections.has('handshakes') || sections.has('summary') || sections.has('findings');
  const wantsProbes =
    sections.has('probes') || sections.has('summary') || sections.has('findings');
  const wantsAlerts =
    sections.has('rogue_alerts') || sections.has('summary') || sections.has('findings');
  const wantsAttacks = sections.has('attacks') || sections.has('summary');

  const deviceEntries: DeviceEntry[] = [];
  const allAps: any[] = [];
  const allClients: any[] = [];
  const allHandshakes: any[] = [];
  const allProbes: any[] = [];
  const allAlerts: any[] = [];
  const allAttacks: any[] = [];

  await Promise.all(
    devices.map(async (device) => {
      const [info, aps, clients, handshakes, probes, alerts, attacks] = await Promise.all([
        deviceFetch(device, '/info'),
        wantsApSection ? deviceFetch(device, '/ap') : Promise.resolve(null),
        wantsClients ? deviceFetch(device, '/client') : Promise.resolve(null),
        wantsHandshakes ? deviceFetch(device, '/handshakes') : Promise.resolve(null),
        wantsProbes ? deviceFetch(device, '/probes') : Promise.resolve(null),
        wantsAlerts ? deviceFetch(device, '/rogue/alerts') : Promise.resolve(null),
        wantsAttacks ? deviceFetch(device, '/attack/active') : Promise.resolve(null),
      ]);

      const online = info !== null;
      deviceEntries.push({
        id: device.id,
        name: device.name,
        online,
        info: info ?? undefined,
        error: online ? undefined : 'Connection failed or timeout',
      });

      const apList = Array.isArray(aps) ? aps : aps?.access_points ?? aps?.aps ?? [];
      for (const ap of apList ?? []) {
        if (rangeOverlaps(ap.first_seen, ap.last_seen, fromMs, toMs)) {
          allAps.push(tag(ap, device));
        }
      }

      const clientList = Array.isArray(clients) ? clients : clients?.clients ?? [];
      for (const c of clientList ?? []) {
        if (rangeOverlaps(c.first_seen, c.last_seen, fromMs, toMs)) {
          allClients.push(tag(c, device));
        }
      }

      const hsList = Array.isArray(handshakes) ? handshakes : handshakes?.handshakes ?? [];
      for (const h of hsList ?? []) {
        if (inRange(h.timestamp ?? h.captured_at, fromMs, toMs)) {
          allHandshakes.push(tag(h, device));
        }
      }

      const probeList = Array.isArray(probes) ? probes : probes?.probes ?? [];
      for (const p of probeList ?? []) {
        if (inRange(p.timestamp ?? p.last_seen, fromMs, toMs)) {
          allProbes.push(tag(p, device));
        }
      }

      const alertList = Array.isArray(alerts) ? alerts : alerts?.alerts ?? [];
      for (const a of alertList ?? []) {
        if (inRange(a.timestamp, fromMs, toMs)) {
          allAlerts.push(tag(a, device));
        }
      }

      const attackList = Array.isArray(attacks) ? attacks : attacks?.attacks ?? attacks?.active_attacks ?? [];
      for (const a of attackList ?? []) {
        allAttacks.push(tag(a, device));
      }
    }),
  );

  // Dedup across devices (same BSSID/MAC may appear on multiple sensors)
  const dedupedAps = dedupBy(allAps, (ap) => `${(ap.bssid ?? '').toLowerCase()}::${ap.channel ?? ''}`);
  const dedupedClients = dedupBy(allClients, (c) =>
    String(c.client_mac ?? c.mac_address ?? c.mac ?? '').toLowerCase(),
  );
  const dedupedHandshakes = dedupBy(allHandshakes, (h) => {
    const ap = String(h.ap_mac ?? h.bssid ?? '').toLowerCase();
    const cl = String(h.client_mac ?? '').toLowerCase();
    const ts = Math.floor(new Date(h.timestamp ?? 0).getTime() / 5000);
    return `${ap}::${cl}::${ts}`;
  });
  const dedupedProbes = dedupBy(allProbes, (p) => {
    const mac = String(p.client_mac ?? p.mac ?? '').toLowerCase();
    return `${mac}::${p.ssid ?? ''}`;
  });
  const dedupedAlerts = dedupBy(allAlerts, (a) => {
    const ts = Math.floor(new Date(a.timestamp ?? 0).getTime() / 10000);
    return `${(a.bssid ?? '').toLowerCase()}::${a.alert_type ?? a.type ?? ''}::${ts}`;
  });

  const findings = sections.has('findings')
    ? deriveFindings({
        access_points: dedupedAps,
        clients: dedupedClients,
        handshakes: dedupedHandshakes,
        probes: dedupedProbes,
        rogue_alerts: dedupedAlerts,
      })
    : [];

  const summary = summarise({
    access_points: dedupedAps,
    clients: dedupedClients,
    handshakes: dedupedHandshakes,
    probes: dedupedProbes,
    rogue_alerts: dedupedAlerts,
    attacks: allAttacks,
    findings,
  });

  // Sort device entries by id for stable ordering
  deviceEntries.sort((a, b) => a.id - b.id);

  return {
    meta: {
      title: req.title,
      operator: req.operator,
      scope: req.scope,
      created_at: new Date().toISOString(),
      time_from: req.time_from,
      time_to: req.time_to,
      sections: req.sections,
      devices: deviceEntries,
    },
    summary,
    access_points: sections.has('access_points') ? dedupedAps : [],
    clients: sections.has('clients') ? dedupedClients : [],
    handshakes: sections.has('handshakes') ? dedupedHandshakes : [],
    probes: sections.has('probes') ? dedupedProbes : [],
    rogue_alerts: sections.has('rogue_alerts') ? dedupedAlerts : [],
    attacks: sections.has('attacks') ? allAttacks : [],
    findings,
  };
}
