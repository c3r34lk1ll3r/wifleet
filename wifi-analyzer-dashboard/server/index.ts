import { getErrorMessage } from './errors.js';
import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import { v4 as uuidv4 } from 'uuid';
import { fileURLToPath } from 'url';
import path from 'path';
import { probeAgent } from './deviceProbe.js';
import proxyRouter from './proxy.js';
import certsRouter from './certs.js';
import reportsRouter from './reports/router.js';
import {
  createUser,
  findUserByEmail,
  findUserById,
  verifyPassword,
  getSettings,
  upsertSettings,
  getProfile,
  upsertProfile,
  createSession,
  findSession,
  deleteSession,
  deleteUserSessions,
  listDevices,
  getDevice,
  createDevice,
  updateDevice,
  deleteDevice,
  listSiemConnectors,
  getSiemConnector,
  createSiemConnector,
  updateSiemConnector,
  deleteSiemConnector,
} from './database.js';
import { testSiemConnection, pushAlertsToSiem } from './siem.js';
import { DEFAULT_THEME_MODE, parseThemeMode } from './profileHelpers.js';

const app = express();
const PORT = process.env.PORT || 3001;

// Middleware
app.use(cors({
  origin: ['http://localhost:3000', 'http://localhost:5173', 'http://127.0.0.1:3000', 'http://127.0.0.1:5173'],
  credentials: true,
}));
app.use(express.json());

// Request logging middleware
app.use((req: Request, _res: Response, next: NextFunction) => {
  console.log(`${new Date().toISOString()} ${req.method} ${req.path}`);
  next();
});

// Auth middleware
interface AuthenticatedRequest extends Request {
  user?: { id: number; email: string };
  sessionId?: string;
}

const authMiddleware = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;
  
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'No session token provided' });
    return;
  }

  const sessionId = authHeader.substring(7);
  const session = findSession(sessionId);
  
  if (!session) {
    res.status(401).json({ error: 'Invalid or expired session' });
    return;
  }

  const user = findUserById(session.user_id);
  
  if (!user) {
    res.status(401).json({ error: 'User not found' });
    return;
  }

  req.user = { id: user.id, email: user.email };
  req.sessionId = sessionId;
  next();
};

// Health check
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// [P3.4] Minimal in-memory IP rate-limiter for the auth endpoints. Avoids pulling
// in express-rate-limit just for two routes. Tracks (route, ip) -> timestamps and
// rejects with 429 once the threshold is crossed inside `windowMs`. State is per
// Node process — fine for the single-instance Express deployment we ship.
interface RateBucket { hits: number[]; }
const rateBuckets = new Map<string, RateBucket>();

function rateLimit(windowMs: number, max: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip ?? req.socket.remoteAddress ?? 'unknown';
    const key = `${req.path}|${ip}`;
    const now = Date.now();
    const cutoff = now - windowMs;
    const bucket = rateBuckets.get(key) ?? { hits: [] };
    // Drop stale hits then check the threshold.
    bucket.hits = bucket.hits.filter((t) => t > cutoff);
    if (bucket.hits.length >= max) {
      const retryAfter = Math.max(1, Math.ceil((bucket.hits[0]! + windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      res.status(429).json({ error: 'Too many requests — try again later' });
      return;
    }
    bucket.hits.push(now);
    rateBuckets.set(key, bucket);
    next();
  };
}

// Periodic bucket cleanup so the Map doesn't grow unbounded for transient IPs.
setInterval(() => {
  const cutoff = Date.now() - 30 * 60_000;
  for (const [key, bucket] of rateBuckets) {
    bucket.hits = bucket.hits.filter((t) => t > cutoff);
    if (bucket.hits.length === 0) rateBuckets.delete(key);
  }
}, 5 * 60_000).unref();

// 5 login/register attempts per 15 minutes per IP is a typical baseline.
const authRateLimit = rateLimit(15 * 60_000, 5);

// Auth routes
app.post('/api/auth/register', authRateLimit, async (req: Request, res: Response) => {
  try {
    const { email, password } = req.body;
    
    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required' });
      return;
    }

    const user = await createUser(email, password);
    const sessionId = uuidv4();
    createSession(user.id, sessionId);

    res.status(201).json({
      success: true,
      user: { id: user.id, email: user.email },
      token: sessionId,
    });
  } catch (error: unknown) {
    console.error('Registration error:', getErrorMessage(error));
    res.status(400).json({ 
      error: getErrorMessage(error, 'Registration failed') 
    });
  }
});

app.post('/api/auth/login', authRateLimit, async (req: Request, res: Response) => {
  try {
    const { email, password } = req.body;
    
    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required' });
      return;
    }

    const user = findUserByEmail(email);
    
    if (!user || !user.password) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    const isValid = await verifyPassword(password, user.password);
    
    if (!isValid) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    // Delete any existing sessions for this user
    deleteUserSessions(user.id);
    
    // Create new session
    const sessionId = uuidv4();
    createSession(user.id, sessionId);

    res.json({
      success: true,
      user: { id: user.id, email: user.email },
      token: sessionId,
    });
  } catch (error: unknown) {
    console.error('Login error:', getErrorMessage(error));
    res.status(500).json({ error: 'Login failed' });
  }
});

app.post('/api/auth/logout', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  try {
    if (req.sessionId) {
      deleteSession(req.sessionId);
    }
    res.json({ success: true });
  } catch (error: unknown) {
    console.error('Logout error:', getErrorMessage(error));
    res.status(500).json({ error: 'Logout failed' });
  }
});

app.get('/api/auth/check', (req: Request, res: Response) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.json({ authenticated: false });
    return;
  }
  const sessionId = authHeader.substring(7);
  const session = findSession(sessionId);
  if (!session) {
    res.json({ authenticated: false });
    return;
  }
  const user = findUserById(session.user_id);
  if (!user) {
    res.json({ authenticated: false });
    return;
  }
  res.json({
    authenticated: true,
    user: { id: user.id, email: user.email },
  });
});

app.get('/api/auth/identity', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  res.json(req.user);
});

// Profile routes
app.get('/api/profile', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  try {
    const profile = getProfile(req.user!.id);
    res.json(profile || {
      display_name: null,
      device_ip: null,
      device_port: 8080,
      api_key: null,
      preferred_band: 'all',
      auto_scan_on_connect: false,
      theme: DEFAULT_THEME_MODE,
    });
  } catch (error: unknown) {
    console.error('Get profile error:', getErrorMessage(error));
    res.status(500).json({ error: 'Failed to get profile' });
  }
});

app.post('/api/profile', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  try {
    const { display_name, device_ip, device_port, api_key, preferred_band, auto_scan_on_connect, theme } = req.body;
    // [F3] Only fields present in the body are updated (partial update).
    if (theme !== undefined && parseThemeMode(theme) === undefined) {
      res.status(400).json({ error: "theme must be 'light', 'dark' or 'system'" });
      return;
    }
    const profile = upsertProfile(req.user!.id, {
      display_name,
      device_ip,
      device_port,
      api_key,
      preferred_band,
      auto_scan_on_connect: auto_scan_on_connect === undefined ? undefined : Boolean(auto_scan_on_connect),
      theme: parseThemeMode(theme),
    });
    res.json({ success: true, profile });
  } catch (error: unknown) {
    console.error('Save profile error:', getErrorMessage(error));
    res.status(400).json({ error: getErrorMessage(error, 'Failed to save profile') });
  }
});

// Settings routes (backwards compatibility - uses profile internally)
app.get('/api/settings', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  try {
    const settings = getSettings(req.user!.id);
    res.json(settings || { api_url: null, api_key: null });
  } catch (error: unknown) {
    console.error('Get settings error:', getErrorMessage(error));
    res.status(500).json({ error: 'Failed to get settings' });
  }
});

app.post('/api/settings', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  try {
    const { api_url, api_key } = req.body;
    const settings = upsertSettings(req.user!.id, api_url || null, api_key || null);
    res.json({ success: true, settings });
  } catch (error: unknown) {
    console.error('Save settings error:', getErrorMessage(error));
    res.status(500).json({ error: 'Failed to save settings' });
  }
});

// ── Device management routes ─────────────────────────────────────────────────

app.get('/api/devices', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  try {
    const devices = listDevices(req.user!.id);
    // Strip api_key but include a ws_url derived from api_url (WS notifications endpoint)
    const safe = devices.map(({ api_key, user_id: _uid, api_url, ...d }) => ({
      ...d,
      api_url,
      has_api_key: !!api_key,
      ws_url: (api_url.endsWith('/') ? api_url.slice(0, -1) : api_url)
        .replace(/^http:\/\//, 'ws://')
        .replace(/^https:\/\//, 'wss://')
        + '/ws/notifications',
    }));
    res.json(safe);
  } catch (error: unknown) {
    res.status(500).json({ error: getErrorMessage(error, 'Failed to list devices') });
  }
});

// [R3] Validate a device api_url: must parse as an absolute http(s) URL. The
// agent can legitimately run on localhost/LAN/RFC1918, so we only enforce the
// scheme + parseability (not host ranges). Returns an error string, or null if ok.
function validateApiUrl(url: unknown): string | null {
  if (typeof url !== 'string' || url.trim() === '') return 'api_url is required';
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'api_url must be a valid URL (e.g. http://192.168.1.50:8080/api)';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return 'api_url must use http:// or https://';
  }
  return null;
}

app.post('/api/devices', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  try {
    const { name, api_url, api_key } = req.body;
    if (!name || !api_url) {
      res.status(400).json({ error: 'name and api_url are required' });
      return;
    }
    const urlErr = validateApiUrl(api_url);
    if (urlErr) {
      res.status(400).json({ error: urlErr });
      return;
    }
    const device = createDevice(req.user!.id, name, api_url, api_key || null);
    const { api_key: _ak, user_id: _uid, ...safe } = device;
    res.status(201).json(safe);
  } catch (error: unknown) {
    res.status(400).json({ error: getErrorMessage(error, 'Failed to create device') });
  }
});

app.get('/api/devices/:id', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  try {
    const device = getDevice(req.user!.id, parseInt(req.params.id as string));
    if (!device) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }
    const { api_key, user_id: _uid, ...rest } = device;
    res.json({ ...rest, has_api_key: !!api_key });
  } catch (error: unknown) {
    res.status(500).json({ error: getErrorMessage(error, 'Failed to get device') });
  }
});

app.put('/api/devices/:id', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  try {
    const { name, api_url, api_key, enabled } = req.body;
    // [R3] Only validate api_url when the caller is actually changing it.
    if (api_url !== undefined && api_url !== null) {
      const urlErr = validateApiUrl(api_url);
      if (urlErr) {
        res.status(400).json({ error: urlErr });
        return;
      }
    }
    const device = updateDevice(req.user!.id, parseInt(req.params.id as string), { name, api_url, api_key, enabled });
    const { api_key: _ak, user_id: _uid, ...safe } = device;
    res.json(safe);
  } catch (error: unknown) {
    const status = getErrorMessage(error) === 'Device not found' ? 404 : 400;
    res.status(status).json({ error: getErrorMessage(error, 'Failed to update device') });
  }
});

app.delete('/api/devices/:id', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  try {
    deleteDevice(req.user!.id, parseInt(req.params.id as string));
    res.json({ success: true });
  } catch (error: unknown) {
    res.status(500).json({ error: getErrorMessage(error, 'Failed to delete device') });
  }
});

app.get('/api/devices/:id/ping', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const device = getDevice(req.user!.id, parseInt(req.params.id as string));
    if (!device) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }
    res.json(await probeAgent(device.api_url, device.api_key));
  } catch (error: unknown) {
    res.status(500).json({ error: getErrorMessage(error, 'Ping failed') });
  }
});

// [U4] "Test connection" in the Add/Edit Device dialog: probe a URL + key
// before saving. When editing with the key left blank (= keep it), pass
// device_id to test with the stored key. Same URL rules as saving a device,
// and no more reach than saving it and pinging it would give.
app.post('/api/devices/test', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { api_url, api_key, device_id } = req.body ?? {};
    const urlErr = validateApiUrl(api_url);
    if (urlErr) {
      res.status(400).json({ error: urlErr });
      return;
    }
    let key: string | null = typeof api_key === 'string' && api_key ? api_key : null;
    if (!key && device_id !== undefined) {
      const existing = getDevice(req.user!.id, parseInt(String(device_id)));
      if (!existing) {
        res.status(404).json({ error: 'Device not found' });
        return;
      }
      key = existing.api_key;
    }
    res.json(await probeAgent(api_url, key));
  } catch (error: unknown) {
    res.status(500).json({ error: getErrorMessage(error, 'Test failed') });
  }
});

// ── SIEM connector routes ────────────────────────────────────────────────────

app.get('/api/siem', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  try {
    const connectors = listSiemConnectors(req.user!.id);
    res.json(connectors);
  } catch (error: unknown) {
    res.status(500).json({ error: getErrorMessage(error, 'Failed to list SIEM connectors') });
  }
});

app.get('/api/siem/:id', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  try {
    const connector = getSiemConnector(parseInt(req.params.id as string), req.user!.id);
    if (!connector) {
      res.status(404).json({ error: 'SIEM connector not found' });
      return;
    }
    res.json(connector);
  } catch (error: unknown) {
    res.status(500).json({ error: getErrorMessage(error, 'Failed to get SIEM connector') });
  }
});

app.post('/api/siem', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  try {
    const { name, siem_type, url, auth_token, auth_type, extra_config, enabled } = req.body;
    if (!name || !siem_type || !url) {
      res.status(400).json({ error: 'name, siem_type, and url are required' });
      return;
    }
    const connector = createSiemConnector({
      user_id: req.user!.id,
      name,
      siem_type,
      url,
      auth_token: auth_token || '',
      auth_type: auth_type || 'token',
      extra_config: typeof extra_config === 'string' ? extra_config : JSON.stringify(extra_config || {}),
      enabled: enabled !== undefined ? (enabled ? 1 : 0) : 1,
    });
    res.status(201).json(connector);
  } catch (error: unknown) {
    res.status(400).json({ error: getErrorMessage(error, 'Failed to create SIEM connector') });
  }
});

app.put('/api/siem/:id', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  try {
    const { name, siem_type, url, auth_token, auth_type, extra_config, enabled } = req.body;
    const data: any = {};
    if (name !== undefined) data.name = name;
    if (siem_type !== undefined) data.siem_type = siem_type;
    if (url !== undefined) data.url = url;
    if (auth_token !== undefined) data.auth_token = auth_token;
    if (auth_type !== undefined) data.auth_type = auth_type;
    if (extra_config !== undefined) data.extra_config = typeof extra_config === 'string' ? extra_config : JSON.stringify(extra_config);
    if (enabled !== undefined) data.enabled = enabled ? 1 : 0;

    const connector = updateSiemConnector(parseInt(req.params.id as string), req.user!.id, data);
    res.json(connector);
  } catch (error: unknown) {
    const status = getErrorMessage(error) === 'SIEM connector not found' ? 404 : 400;
    res.status(status).json({ error: getErrorMessage(error, 'Failed to update SIEM connector') });
  }
});

app.delete('/api/siem/:id', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  try {
    deleteSiemConnector(parseInt(req.params.id as string), req.user!.id);
    res.json({ success: true });
  } catch (error: unknown) {
    res.status(500).json({ error: getErrorMessage(error, 'Failed to delete SIEM connector') });
  }
});

app.post('/api/siem/:id/test', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const connector = getSiemConnector(parseInt(req.params.id as string), req.user!.id);
    if (!connector) {
      res.status(404).json({ error: 'SIEM connector not found' });
      return;
    }
    const result = await testSiemConnection(connector);
    res.json({ success: result.ok, status: result.status, error: result.error });
  } catch (error: unknown) {
    res.status(500).json({ error: getErrorMessage(error, 'Test failed') });
  }
});

app.post('/api/siem/:id/push', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const connector = getSiemConnector(parseInt(req.params.id as string), req.user!.id);
    if (!connector) {
      res.status(404).json({ error: 'SIEM connector not found' });
      return;
    }
    const alerts = req.body.alerts || [];
    if (alerts.length === 0) {
      res.json({ success: true, pushed: 0 });
      return;
    }
    const result = await pushAlertsToSiem(connector, alerts);
    if (result.ok) {
      const { updateSiemConnectorStatus } = await import('./database.js');
      updateSiemConnectorStatus(connector.id, new Date().toISOString(), `ok (${alerts.length} alerts)`, null);
    }
    res.json({ success: result.ok, pushed: result.ok ? alerts.length : 0, error: result.error });
  } catch (error: unknown) {
    res.status(500).json({ error: getErrorMessage(error, 'Push failed') });
  }
});

// Local certificate management routes
app.use('/api/certs', authMiddleware, certsRouter);

// Pen-test report generator (multidevice fan-out + PDF/HTML rendering)
app.use('/api/reports', authMiddleware, reportsRouter);

// Proxy routes (fan-out to capture devices)
app.use('/api/proxy', authMiddleware, proxyRouter);

// Error handling middleware
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error('Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error' });
});

// Serve static frontend in production
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distPath = path.resolve(__dirname, '..', 'dist');
app.use(express.static(distPath));
// SPA fallback — must be after all API routes
app.get(/.*/, (_req: Request, res: Response) => {
  res.sendFile(path.join(distPath, 'index.html'));
});

app.listen(PORT, () => {
  console.log(`🚀 Server running on http://localhost:${PORT}`);
  console.log(`📦 SQLite database initialized`);
});

export default app;
