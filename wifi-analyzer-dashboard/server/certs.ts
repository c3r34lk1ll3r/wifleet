import { getErrorMessage } from './errors.js';
/**
 * certs.ts — Local certificate management.
 *
 * Generates, stores, lists, and deletes TLS certificate sets on the dashboard
 * server itself. Certificates are only uploaded to agents on-demand when
 * starting a Rogue AP with EAP enabled.
 */

import { Router, Request, Response } from 'express';
import { execFile } from 'child_process';
import { promisify } from 'util';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import multer from 'multer';
import {
  listCertificates,
  getCertificateByName,
  createCertificate,
  deleteCertificateByName,
  Certificate,
} from './database.js';

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/** Base directory where certificate files are stored on disk. */
const CERTS_BASE_DIR = path.join(__dirname, 'certs');

const router = Router();

interface AuthenticatedRequest extends Request {
  user?: { id: number; email: string };
}

// ── Helpers ──────────────────────────────────────────────────────────────────

/** Return the directory for a certificate set. */
export function certDir(name: string): string {
  return path.join(CERTS_BASE_DIR, name);
}

/** Read all cert files from a set into a name→base64 map (for agent upload). */
export async function readCertFiles(name: string): Promise<Record<string, string>> {
  const dir = certDir(name);
  const files: Record<string, string> = {};
  const expected = ['ca.pem', 'server.pem', 'server.key', 'dh_param.pem', 'eap_users'];
  for (const f of expected) {
    const fp = path.join(dir, f);
    try {
      const buf = await fs.readFile(fp);
      files[f] = buf.toString('base64');
    } catch {
      // file doesn't exist — skip
    }
  }
  return files;
}

/** Parse subject/issuer/dates from a PEM file via openssl. */
async function parseCertMeta(pemPath: string): Promise<{
  subject: string; issuer: string; not_before: string; not_after: string;
}> {
  const meta = { subject: '', issuer: '', not_before: '', not_after: '' };
  try {
    const { stdout } = await execFileAsync('openssl', [
      'x509', '-noout', '-subject', '-issuer', '-startdate', '-enddate', '-in', pemPath,
    ]);
    for (const line of stdout.split('\n')) {
      if (line.startsWith('subject=')) meta.subject = line.slice('subject='.length).trim();
      else if (line.startsWith('issuer=')) meta.issuer = line.slice('issuer='.length).trim();
      else if (line.startsWith('notBefore=')) meta.not_before = line.slice('notBefore='.length).trim();
      else if (line.startsWith('notAfter=')) meta.not_after = line.slice('notAfter='.length).trim();
    }
  } catch { /* openssl not available or parse error */ }
  return meta;
}

// ── EAP users file content ───────────────────────────────────────────────────

const EAP_USERS_CONTENT = `# EAP methods (outer authentication)
* PEAP,TTLS,TLS,MD5,GTC,MSCHAPV2

# Inner authentication (used inside PEAP/TTLS tunnel)
# Wildcard prefix matches any inner identity for credential capture
""* TTLS-PAP,TTLS-CHAP,TTLS-MSCHAP,TTLS-MSCHAPV2,MSCHAPV2,MD5,GTC "password" [2]
`;

// ── Routes ───────────────────────────────────────────────────────────────────

/** GET /api/certs — list all certificate sets for this user. */
router.get('/', (req: AuthenticatedRequest, res: Response) => {
  const userId = req.user!.id;
  const certs = listCertificates(userId);
  res.json({ success: true, certs });
});

/** POST /api/certs/generate — generate a new cert set locally via openssl. */
router.post('/generate', async (req: AuthenticatedRequest, res: Response) => {
  const userId = req.user!.id;
  const {
    name = 'default',
    cn = 'hostapd-karma',
    country = 'US',
    org = 'Karma AP',
    key_size = 2048,
    days = 365,
  } = req.body;

  // Validate name
  if (!/^[a-zA-Z0-9_-]+$/.test(name)) {
    res.status(400).json({ success: false, message: 'Invalid certificate name (alphanumeric, hyphens, underscores only)' });
    return;
  }

  const dir = certDir(name);

  try {
    await fs.mkdir(dir, { recursive: true });

    const caKey = path.join(dir, 'ca.key');
    const caPem = path.join(dir, 'ca.pem');
    const serverKey = path.join(dir, 'server.key');
    const serverCsr = path.join(dir, 'server.csr');
    const serverPem = path.join(dir, 'server.pem');
    const dhParam = path.join(dir, 'dh_param.pem');

    const caSubject = `/C=${country}/O=${org}/CN=${cn} CA`;
    const serverSubject = `/C=${country}/O=${org}/CN=${cn}`;

    // 1. CA key + self-signed cert
    await execFileAsync('openssl', [
      'req', '-x509', '-newkey', `rsa:${key_size}`,
      '-keyout', caKey, '-out', caPem,
      '-days', String(days), '-nodes', '-subj', caSubject,
    ]);

    // 2. Server key + CSR
    await execFileAsync('openssl', [
      'req', '-newkey', `rsa:${key_size}`,
      '-keyout', serverKey, '-out', serverCsr,
      '-nodes', '-subj', serverSubject,
    ]);

    // 3. Sign server cert with CA
    await execFileAsync('openssl', [
      'x509', '-req', '-in', serverCsr,
      '-CA', caPem, '-CAkey', caKey,
      '-CAcreateserial', '-out', serverPem,
      '-days', String(days),
    ]);

    // 4. DH parameters
    await execFileAsync('openssl', ['dhparam', '-out', dhParam, '2048'], { timeout: 120000 });

    // Clean up temp files
    await fs.unlink(serverCsr).catch(() => {});
    await fs.unlink(path.join(dir, 'ca.srl')).catch(() => {});

    // Write EAP users file
    await fs.writeFile(path.join(dir, 'eap_users'), EAP_USERS_CONTENT);

    // Parse cert metadata
    const meta = await parseCertMeta(serverPem);

    // Upsert DB record
    const existing = getCertificateByName(name, userId);
    if (existing) {
      deleteCertificateByName(name, userId);
    }
    createCertificate({
      user_id: userId,
      name,
      subject: meta.subject,
      issuer: meta.issuer,
      not_before: meta.not_before,
      not_after: meta.not_after,
      has_ca: true,
      has_server: true,
      has_key: true,
      has_dh: true,
      source: 'generated',
    });

    res.json({
      success: true,
      message: `Certificate set '${name}' generated successfully (CA + server + DH params + EAP users)`,
    });
  } catch (err: unknown) {
    res.json({ success: false, message: `Certificate generation failed: ${getErrorMessage(err)}` });
  }
});

/** POST /api/certs/upload — upload certificate files from the user. */
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024 } });
const uploadFields = upload.fields([
  { name: 'ca_pem', maxCount: 1 },
  { name: 'server_pem', maxCount: 1 },
  { name: 'server_key', maxCount: 1 },
  { name: 'dh_param', maxCount: 1 },
]);

router.post('/upload', uploadFields, async (req: AuthenticatedRequest, res: Response) => {
  const userId = req.user!.id;
  const name = req.body.name;

  if (!name || !/^[a-zA-Z0-9_-]+$/.test(name)) {
    res.status(400).json({ success: false, message: 'Invalid certificate name' });
    return;
  }

  const files = req.files as Record<string, Express.Multer.File[]> | undefined;
  if (!files) {
    res.status(400).json({ success: false, message: 'No files uploaded' });
    return;
  }

  // Require at least server cert and key
  if (!files.server_pem?.[0] || !files.server_key?.[0]) {
    res.status(400).json({ success: false, message: 'At minimum, server certificate (server_pem) and private key (server_key) are required' });
    return;
  }

  const dir = certDir(name);

  try {
    await fs.mkdir(dir, { recursive: true });

    const fileMap: Record<string, string> = {
      ca_pem: 'ca.pem',
      server_pem: 'server.pem',
      server_key: 'server.key',
      dh_param: 'dh_param.pem',
    };

    for (const [field, filename] of Object.entries(fileMap)) {
      if (files[field]?.[0]) {
        await fs.writeFile(path.join(dir, filename), files[field][0].buffer);
      }
    }

    // Write EAP users file
    await fs.writeFile(path.join(dir, 'eap_users'), EAP_USERS_CONTENT);

    // Parse cert metadata
    const meta = await parseCertMeta(path.join(dir, 'server.pem'));

    // Upsert DB record
    const existing = getCertificateByName(name, userId);
    if (existing) {
      deleteCertificateByName(name, userId);
    }
    createCertificate({
      user_id: userId,
      name,
      subject: meta.subject,
      issuer: meta.issuer,
      not_before: meta.not_before,
      not_after: meta.not_after,
      has_ca: Boolean(files.ca_pem?.[0]),
      has_server: true,
      has_key: true,
      has_dh: Boolean(files.dh_param?.[0]),
      source: 'uploaded',
    });

    res.json({
      success: true,
      message: `Certificate set '${name}' uploaded successfully`,
    });
  } catch (err: unknown) {
    res.json({ success: false, message: `Upload failed: ${getErrorMessage(err)}` });
  }
});

/** DELETE /api/certs/:name — delete a certificate set. */
router.delete('/:name', async (req: AuthenticatedRequest, res: Response) => {
  const userId = req.user!.id;
  const name = req.params.name as string;

  const existing = getCertificateByName(name, userId);
  if (!existing) {
    res.status(404).json({ success: false, message: `Certificate set '${name}' not found` });
    return;
  }

  // Remove files
  const dir = certDir(name);
  await fs.rm(dir, { recursive: true, force: true }).catch(() => {});

  // Remove DB record
  deleteCertificateByName(name, userId);

  res.json({ success: true, message: `Certificate set '${name}' deleted` });
});

export default router;
