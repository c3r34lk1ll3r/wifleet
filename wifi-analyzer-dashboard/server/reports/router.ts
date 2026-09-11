import { getErrorMessage } from '../errors.js';
/**
 * reports/router.ts — Express routes for the pen-test report generator.
 *
 * Mounted at /api/reports (authMiddleware applied in index.ts).
 *
 *   POST   /                     create a new report (collect → render → store)
 *   GET    /                     list user's reports
 *   GET    /:id                  fetch a single report's metadata
 *   GET    /:id/download         download HTML or PDF (?format=pdf|html)
 *   DELETE /:id                  delete a report and its files
 */

import { Router, Request, Response } from 'express';
import path from 'path';
import fs from 'fs/promises';
import { fileURLToPath } from 'url';
import {
  createReport, listReports, getReport, deleteReport, getDevice,
} from '../database.js';
import { collectReportData } from './collector.js';
import { renderReportHtml } from './template.js';
import { renderPdfFromHtml } from './render.js';
import { ALL_SECTIONS, ReportRequest, ReportSection } from './types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Reports live alongside the SQLite db so they're co-located with state.
const REPORTS_DIR = path.resolve(__dirname, '..', 'reports_storage');

interface AuthenticatedRequest extends Request {
  user?: { id: number; email: string };
}

const router = Router();

async function ensureUserDir(userId: number): Promise<string> {
  const dir = path.join(REPORTS_DIR, String(userId));
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

function sanitizeStr(s: unknown, max: number): string {
  if (typeof s !== 'string') return '';
  return s.replace(/\0/g, '').trim().substring(0, max);
}

function parseRequest(body: any): ReportRequest | { error: string } {
  const title = sanitizeStr(body?.title, 200) || 'Wireless Penetration Test Report';
  const operator = sanitizeStr(body?.operator, 200);
  const scope = sanitizeStr(body?.scope, 2000);

  let device_ids: number[] = [];
  if (Array.isArray(body?.device_ids)) {
    device_ids = body.device_ids
      .map((n: any) => parseInt(String(n), 10))
      .filter((n: number) => Number.isFinite(n) && n > 0);
  }

  let sections: ReportSection[] = [];
  if (Array.isArray(body?.sections) && body.sections.length > 0) {
    sections = body.sections.filter((s: any): s is ReportSection =>
      ALL_SECTIONS.includes(s as ReportSection),
    );
  }
  if (sections.length === 0) sections = [...ALL_SECTIONS];

  const time_from = parseIsoOrNull(body?.time_from);
  const time_to = parseIsoOrNull(body?.time_to);
  if (time_from === 'invalid' || time_to === 'invalid') {
    return { error: 'time_from / time_to must be ISO 8601 strings' };
  }

  const format = body?.format === 'pdf' || body?.format === 'html' || body?.format === 'both'
    ? body.format : 'both';

  return {
    title, operator, scope, device_ids, sections,
    time_from, time_to, format,
  };
}

function parseIsoOrNull(v: unknown): string | null | 'invalid' {
  if (v === null || v === undefined || v === '') return null;
  const s = String(v);
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return 'invalid';
  return d.toISOString();
}

// ── POST / ──────────────────────────────────────────────────────────────────

router.post('/', async (req: AuthenticatedRequest, res: Response) => {
  const userId = req.user!.id;
  const parsed = parseRequest(req.body);
  if ('error' in parsed) {
    res.status(400).json({ error: parsed.error });
    return;
  }

  // P1.2: reject report generation that references devices the caller doesn't own.
  // Without this, any authenticated user can pull WiFi data from any other user's devices.
  for (const dId of parsed.device_ids) {
    if (!getDevice(userId, dId)) {
      res.status(400).json({ error: `Unknown or unauthorized device_id: ${dId}` });
      return;
    }
  }

  try {
    const data = await collectReportData(userId, parsed);
    const html = renderReportHtml(data);

    const dir = await ensureUserDir(userId);
    const stamp = Date.now();
    const baseName = `report-${stamp}`;
    const htmlPath = path.join(dir, `${baseName}.html`);
    let pdfPath: string | null = null;

    await fs.writeFile(htmlPath, html, 'utf-8');

    if (parsed.format === 'pdf' || parsed.format === 'both') {
      try {
        const pdf = await renderPdfFromHtml(html);
        pdfPath = path.join(dir, `${baseName}.pdf`);
        await fs.writeFile(pdfPath, pdf);
      } catch (err: unknown) {
        console.error('[reports] PDF render failed:', getErrorMessage(err));
        // HTML still gets stored — surface the failure but don't 500
        if (parsed.format === 'pdf') {
          // user explicitly requested only PDF — return error
          await fs.unlink(htmlPath).catch(() => {});
          res.status(500).json({ error: `PDF rendering failed: ${getErrorMessage(err)}` });
          return;
        }
      }
    }

    const report = createReport({
      user_id: userId,
      title: parsed.title,
      operator: parsed.operator,
      scope: parsed.scope,
      time_from: parsed.time_from,
      time_to: parsed.time_to,
      device_ids: parsed.device_ids,
      sections: parsed.sections,
      summary: data.summary,
      status: 'ready',
      html_path: htmlPath,
      pdf_path: pdfPath,
    });

    const { html_path: _h, pdf_path: _p, user_id: _u, ...safe } = report;
    res.status(201).json({
      ...safe,
      formats: {
        html: true,
        pdf: !!pdfPath,
      },
    });
  } catch (err: unknown) {
    console.error('[reports] generation failed:', err);
    res.status(500).json({ error: getErrorMessage(err, 'Report generation failed') });
  }
});

// ── GET / ───────────────────────────────────────────────────────────────────

router.get('/', (req: AuthenticatedRequest, res: Response) => {
  try {
    const reports = listReports(req.user!.id);
    const safe = reports.map((r) => {
      const { html_path, pdf_path, user_id: _uid, ...rest } = r;
      return {
        ...rest,
        formats: {
          html: !!html_path,
          pdf: !!pdf_path,
        },
      };
    });
    res.json(safe);
  } catch (err: unknown) {
    res.status(500).json({ error: getErrorMessage(err, 'Failed to list reports') });
  }
});

// ── GET /:id ────────────────────────────────────────────────────────────────

router.get('/:id', (req: AuthenticatedRequest, res: Response) => {
  const id = parseInt(req.params.id as string, 10);
  if (!Number.isFinite(id)) {
    res.status(400).json({ error: 'Invalid report id' });
    return;
  }
  const r = getReport(id, req.user!.id);
  if (!r) {
    res.status(404).json({ error: 'Report not found' });
    return;
  }
  const { html_path, pdf_path, user_id: _uid, ...rest } = r;
  res.json({ ...rest, formats: { html: !!html_path, pdf: !!pdf_path } });
});

// ── GET /:id/download ───────────────────────────────────────────────────────

router.get('/:id/download', async (req: AuthenticatedRequest, res: Response) => {
  const id = parseInt(req.params.id as string, 10);
  if (!Number.isFinite(id)) {
    res.status(400).json({ error: 'Invalid report id' });
    return;
  }
  const r = getReport(id, req.user!.id);
  if (!r) {
    res.status(404).json({ error: 'Report not found' });
    return;
  }
  const format = req.query.format === 'html' ? 'html' : 'pdf';
  const filePath = format === 'pdf' ? r.pdf_path : r.html_path;
  if (!filePath) {
    res.status(404).json({ error: `Report has no ${format} file` });
    return;
  }
  try {
    const buf = await fs.readFile(filePath);
    const safeTitle = r.title.replace(/[^a-zA-Z0-9_-]+/g, '_').substring(0, 80) || 'report';
    const filename = `${safeTitle}-${r.id}.${format}`;
    res.setHeader('Content-Type', format === 'pdf' ? 'application/pdf' : 'text/html; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buf);
  } catch (err: unknown) {
    res.status(500).json({ error: `Failed to read report file: ${getErrorMessage(err)}` });
  }
});

// ── DELETE /:id ─────────────────────────────────────────────────────────────

router.delete('/:id', async (req: AuthenticatedRequest, res: Response) => {
  const id = parseInt(req.params.id as string, 10);
  if (!Number.isFinite(id)) {
    res.status(400).json({ error: 'Invalid report id' });
    return;
  }
  const r = getReport(id, req.user!.id);
  if (!r) {
    res.status(404).json({ error: 'Report not found' });
    return;
  }
  for (const p of [r.html_path, r.pdf_path]) {
    if (p) await fs.unlink(p).catch(() => {});
  }
  deleteReport(id, req.user!.id);
  res.json({ success: true });
});

export default router;
