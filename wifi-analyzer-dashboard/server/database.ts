import { getErrorMessage } from './errors.js';
import Database, { type Database as DatabaseType } from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import path from 'path';
import { fileURLToPath } from 'url';
import { DEFAULT_THEME_MODE, mergeProfilePatch, type ThemeMode } from './profileHelpers.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// WIFLEET_DB_PATH: use another database file (e.g. the e2e smoke test's throwaway DB).
const dbPath = process.env.WIFLEET_DB_PATH || path.join(__dirname, 'wifi_analyzer.db');
const db: DatabaseType = new Database(dbPath);

// Enable WAL mode for better performance
db.pragma('journal_mode = WAL');

// Create tables
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS user_profiles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER UNIQUE NOT NULL,
    display_name TEXT,
    device_ip TEXT,
    device_port INTEGER DEFAULT 8080,
    api_key TEXT,
    preferred_band TEXT DEFAULT 'all',
    auto_scan_on_connect INTEGER DEFAULT 0,
    theme TEXT DEFAULT 'dark',
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    expires_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS devices (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER NOT NULL,
    name        TEXT NOT NULL,
    api_url     TEXT NOT NULL,
    api_key     TEXT,
    enabled     INTEGER NOT NULL DEFAULT 1,
    created_at  TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS siem_connectors (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    name TEXT NOT NULL,
    siem_type TEXT NOT NULL CHECK(siem_type IN ('splunk','elastic','qradar')),
    url TEXT NOT NULL,
    auth_token TEXT NOT NULL DEFAULT '',
    auth_type TEXT NOT NULL DEFAULT 'token',
    extra_config TEXT NOT NULL DEFAULT '{}',
    enabled INTEGER NOT NULL DEFAULT 1,
    last_push_at TEXT,
    last_push_status TEXT,
    last_push_alert_ts TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
  CREATE INDEX IF NOT EXISTS idx_user_profiles_user_id ON user_profiles(user_id);
  CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
  CREATE INDEX IF NOT EXISTS idx_devices_user_id ON devices(user_id);
  CREATE INDEX IF NOT EXISTS idx_siem_connectors_user_id ON siem_connectors(user_id);

  CREATE TABLE IF NOT EXISTS certificates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    subject TEXT NOT NULL DEFAULT '',
    issuer TEXT NOT NULL DEFAULT '',
    not_before TEXT NOT NULL DEFAULT '',
    not_after TEXT NOT NULL DEFAULT '',
    has_ca INTEGER NOT NULL DEFAULT 0,
    has_server INTEGER NOT NULL DEFAULT 0,
    has_key INTEGER NOT NULL DEFAULT 0,
    has_dh INTEGER NOT NULL DEFAULT 0,
    source TEXT NOT NULL DEFAULT 'generated',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    UNIQUE(user_id, name)
  );

  CREATE INDEX IF NOT EXISTS idx_certificates_user_id ON certificates(user_id);

  CREATE TABLE IF NOT EXISTS reports (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id         INTEGER NOT NULL,
    title           TEXT NOT NULL,
    operator        TEXT NOT NULL DEFAULT '',
    scope           TEXT NOT NULL DEFAULT '',
    created_at      TEXT NOT NULL DEFAULT (datetime('now')),
    time_from       TEXT,
    time_to         TEXT,
    device_ids_json TEXT NOT NULL DEFAULT '[]',
    sections_json   TEXT NOT NULL DEFAULT '[]',
    summary_json    TEXT NOT NULL DEFAULT '{}',
    status          TEXT NOT NULL DEFAULT 'ready',
    html_path       TEXT,
    pdf_path        TEXT,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_reports_user_id ON reports(user_id);
`);

// Migration: Check if old settings table exists and migrate data
try {
  const oldSettingsExist = db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='settings'`).get();
  if (oldSettingsExist) {
    // Migrate old settings to new user_profiles table
    const oldSettings = db.prepare(`SELECT user_id, api_url, api_key, updated_at FROM settings`).all() as any[];
    for (const setting of oldSettings) {
      const existingProfile = db.prepare(`SELECT id FROM user_profiles WHERE user_id = ?`).get(setting.user_id);
      if (!existingProfile && setting.api_url) {
        // Parse old api_url to extract IP and port
        let deviceIp = setting.api_url;
        let devicePort = 8080;
        try {
          const url = new URL(setting.api_url);
          deviceIp = url.hostname;
          devicePort = url.port ? parseInt(url.port) : 8080;
        } catch {
          // Keep as-is if not a valid URL
        }
        db.prepare(`
          INSERT INTO user_profiles (user_id, device_ip, device_port, api_key, updated_at) 
          VALUES (?, ?, ?, ?, ?)
        `).run(setting.user_id, deviceIp, devicePort, setting.api_key, setting.updated_at);
      }
    }
    // Drop old table after migration
    db.exec(`DROP TABLE IF EXISTS settings`);
  }
} catch (error) {
  console.log('Migration check completed');
}

// Migration: Seed devices table from user_profiles for users with a configured device but no devices row yet
try {
  const profilesToMigrate = db.prepare(`
    SELECT up.user_id, up.device_ip, up.device_port, up.api_key
    FROM user_profiles up
    LEFT JOIN devices d ON d.user_id = up.user_id
    WHERE up.device_ip IS NOT NULL
    GROUP BY up.user_id
    HAVING COUNT(d.id) = 0
  `).all() as any[];

  for (const p of profilesToMigrate) {
    const apiUrl = `http://${p.device_ip}:${p.device_port || 8080}/api`;
    db.prepare(`
      INSERT INTO devices (user_id, name, api_url, api_key)
      VALUES (?, 'Default Device', ?, ?)
    `).run(p.user_id, apiUrl, p.api_key);
  }
} catch (error) {
  console.log('Device migration completed');
}

// Migration v1 [F3]: the `theme` column defaulted to 'dark' but no client ever
// read or wrote it, so every stored value is that default — not a choice.
// Reset them to follow the OS; explicit choices made from now on are kept.
try {
  const version = db.pragma('user_version', { simple: true }) as number;
  if (version < 1) {
    db.prepare(`UPDATE user_profiles SET theme = ? WHERE theme = 'dark' OR theme IS NULL`).run(DEFAULT_THEME_MODE);
    db.pragma('user_version = 1');
  }
} catch (error) {
  console.error('Theme migration failed:', getErrorMessage(error));
}

// Prepared statements for security (prevents SQL injection)
const statements = {
  // User operations
  createUser: db.prepare(`
    INSERT INTO users (email, password) VALUES (?, ?)
  `),
  findUserByEmail: db.prepare(`
    SELECT id, email, password, created_at FROM users WHERE email = ?
  `),
  findUserById: db.prepare(`
    SELECT id, email, created_at FROM users WHERE id = ?
  `),

  // Profile operations
  getProfile: db.prepare(`
    SELECT id, user_id, display_name, device_ip, device_port, api_key, 
           preferred_band, auto_scan_on_connect, theme, updated_at 
    FROM user_profiles WHERE user_id = ?
  `),
  insertProfile: db.prepare(`
    INSERT INTO user_profiles (user_id, display_name, device_ip, device_port, api_key, 
                               preferred_band, auto_scan_on_connect, theme, updated_at) 
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `),
  updateProfile: db.prepare(`
    UPDATE user_profiles 
    SET display_name = ?, device_ip = ?, device_port = ?, api_key = ?, 
        preferred_band = ?, auto_scan_on_connect = ?, theme = ?, updated_at = ? 
    WHERE user_id = ?
  `),

  // Session operations
  createSession: db.prepare(`
    INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)
  `),
  findSession: db.prepare(`
    SELECT id, user_id, created_at, expires_at FROM sessions WHERE id = ?
  `),
  deleteSession: db.prepare(`
    DELETE FROM sessions WHERE id = ?
  `),
  deleteExpiredSessions: db.prepare(`
    DELETE FROM sessions WHERE expires_at < datetime('now')
  `),
  deleteUserSessions: db.prepare(`
    DELETE FROM sessions WHERE user_id = ?
  `),

  // Device operations
  listDevices: db.prepare(`SELECT * FROM devices WHERE user_id = ? ORDER BY created_at`),
  getDevice: db.prepare(`SELECT * FROM devices WHERE id = ? AND user_id = ?`),
  insertDevice: db.prepare(`INSERT INTO devices (user_id, name, api_url, api_key, enabled) VALUES (?, ?, ?, ?, 1)`),
  updateDevice: db.prepare(`UPDATE devices SET name=?, api_url=?, api_key=?, enabled=? WHERE id=? AND user_id=?`),
  deleteDevice: db.prepare(`DELETE FROM devices WHERE id = ? AND user_id = ?`),
  enabledDevices: db.prepare(`SELECT * FROM devices WHERE user_id = ? AND enabled = 1`),

  // SIEM connector operations
  listSiemConnectors: db.prepare(`SELECT * FROM siem_connectors WHERE user_id = ? ORDER BY created_at`),
  getSiemConnector: db.prepare(`SELECT * FROM siem_connectors WHERE id = ? AND user_id = ?`),
  insertSiemConnector: db.prepare(`
    INSERT INTO siem_connectors (user_id, name, siem_type, url, auth_token, auth_type, extra_config, enabled)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `),
  updateSiemConnector: db.prepare(`
    UPDATE siem_connectors SET name=?, siem_type=?, url=?, auth_token=?, auth_type=?, extra_config=?, enabled=?, updated_at=datetime('now')
    WHERE id=? AND user_id=?
  `),
  deleteSiemConnector: db.prepare(`DELETE FROM siem_connectors WHERE id = ? AND user_id = ?`),
  enabledSiemConnectors: db.prepare(`SELECT * FROM siem_connectors WHERE user_id = ? AND enabled = 1`),
  updateSiemConnectorStatus: db.prepare(`
    UPDATE siem_connectors SET last_push_at=?, last_push_status=?, last_push_alert_ts=?, updated_at=datetime('now')
    WHERE id=?
  `),

  // Report operations
  listReports: db.prepare(`SELECT id, user_id, title, operator, scope, created_at, time_from, time_to, device_ids_json, sections_json, summary_json, status, html_path, pdf_path FROM reports WHERE user_id = ? ORDER BY created_at DESC`),
  getReport: db.prepare(`SELECT id, user_id, title, operator, scope, created_at, time_from, time_to, device_ids_json, sections_json, summary_json, status, html_path, pdf_path FROM reports WHERE id = ? AND user_id = ?`),
  insertReport: db.prepare(`
    INSERT INTO reports (user_id, title, operator, scope, time_from, time_to, device_ids_json, sections_json, summary_json, status, html_path, pdf_path)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `),
  deleteReport: db.prepare(`DELETE FROM reports WHERE id = ? AND user_id = ?`),

  // Certificate operations
  listCertificates: db.prepare(`SELECT * FROM certificates WHERE user_id = ? ORDER BY created_at DESC`),
  getCertificate: db.prepare(`SELECT * FROM certificates WHERE id = ? AND user_id = ?`),
  getCertificateByName: db.prepare(`SELECT * FROM certificates WHERE name = ? AND user_id = ?`),
  insertCertificate: db.prepare(`
    INSERT INTO certificates (user_id, name, subject, issuer, not_before, not_after, has_ca, has_server, has_key, has_dh, source)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `),
  updateCertificate: db.prepare(`
    UPDATE certificates SET subject=?, issuer=?, not_before=?, not_after=?, has_ca=?, has_server=?, has_key=?, has_dh=?
    WHERE id=? AND user_id=?
  `),
  deleteCertificate: db.prepare(`DELETE FROM certificates WHERE id = ? AND user_id = ?`),
  deleteCertificateByName: db.prepare(`DELETE FROM certificates WHERE name = ? AND user_id = ?`),
};

// Input sanitization helper
const sanitizeInput = (input: string): string => {
  if (typeof input !== 'string') return '';
  // Remove null bytes and trim whitespace
  return input.replace(/\0/g, '').trim();
};

// Email validation
const isValidEmail = (email: string): boolean => {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return emailRegex.test(email) && email.length <= 255;
};

// Password validation
const isValidPassword = (password: string): boolean => {
  return password.length >= 6 && password.length <= 128;
};

export interface User {
  id: number;
  email: string;
  password?: string;
  created_at: string;
}

export interface UserProfile {
  id?: number;
  user_id: number;
  display_name: string | null;
  device_ip: string | null;
  device_port: number;
  api_key: string | null;
  preferred_band: 'all' | '2.4GHz' | '5GHz';
  auto_scan_on_connect: boolean;
  theme: ThemeMode;
  updated_at?: string;
}

// Backwards compatibility alias
export interface Settings {
  api_url: string | null;
  api_key: string | null;
}

export interface Session {
  id: string;
  user_id: number;
  created_at: string;
  expires_at: string;
}

export interface Device {
  id: number;
  user_id: number;
  name: string;
  api_url: string;
  api_key: string | null;
  enabled: boolean;
  created_at: string;
}

export interface DevicePublic {
  id: number;
  name: string;
  enabled: boolean;
  created_at: string;
  online?: boolean;
  last_seen?: string | null;
}

export interface SiemConnector {
  id: number;
  user_id: number;
  name: string;
  siem_type: 'splunk' | 'elastic' | 'qradar';
  url: string;
  auth_token: string;
  auth_type: string;
  extra_config: string;
  enabled: number;
  last_push_at: string | null;
  last_push_status: string | null;
  last_push_alert_ts: string | null;
  created_at: string;
  updated_at: string;
}

// IP address validation
const isValidIP = (ip: string): boolean => {
  if (!ip) return true; // Allow empty
  // IPv4 pattern
  const ipv4Regex = /^(?:(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.){3}(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)$/;
  // Hostname pattern
  const hostnameRegex = /^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;
  return ipv4Regex.test(ip) || hostnameRegex.test(ip);
};

// Port validation
const isValidPort = (port: number): boolean => {
  return Number.isInteger(port) && port >= 1 && port <= 65535;
};

// User operations
export const createUser = async (email: string, password: string): Promise<User> => {
  const sanitizedEmail = sanitizeInput(email).toLowerCase();
  
  if (!isValidEmail(sanitizedEmail)) {
    throw new Error('Invalid email format');
  }
  
  if (!isValidPassword(password)) {
    throw new Error('Password must be between 6 and 128 characters');
  }

  const hashedPassword = await bcrypt.hash(password, 12);
  
  try {
    const result = statements.createUser.run(sanitizedEmail, hashedPassword);
    return {
      id: result.lastInsertRowid as number,
      email: sanitizedEmail,
      created_at: new Date().toISOString(),
    };
  } catch (error: unknown) {
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      (error as { code?: unknown }).code === 'SQLITE_CONSTRAINT_UNIQUE'
    ) {
      throw new Error('Email already exists');
    }
    throw error;
  }
};

export const findUserByEmail = (email: string): User | null => {
  const sanitizedEmail = sanitizeInput(email).toLowerCase();
  const user = statements.findUserByEmail.get(sanitizedEmail) as User | undefined;
  return user || null;
};

export const findUserById = (id: number): User | null => {
  const user = statements.findUserById.get(id) as User | undefined;
  return user || null;
};

export const verifyPassword = async (password: string, hashedPassword: string): Promise<boolean> => {
  return bcrypt.compare(password, hashedPassword);
};

// Profile operations
export const getProfile = (userId: number): UserProfile | null => {
  const profile = statements.getProfile.get(userId) as any;
  if (!profile) return null;
  
  return {
    id: profile.id,
    user_id: profile.user_id,
    display_name: profile.display_name,
    device_ip: profile.device_ip,
    device_port: profile.device_port || 8080,
    api_key: profile.api_key,
    preferred_band: profile.preferred_band || 'all',
    auto_scan_on_connect: Boolean(profile.auto_scan_on_connect),
    theme: (profile.theme as ThemeMode) || DEFAULT_THEME_MODE,
    updated_at: profile.updated_at,
  };
};

export const upsertProfile = (userId: number, profileData: Partial<UserProfile>): UserProfile => {
  const now = new Date().toISOString();
  const existing = getProfile(userId);
  // [F3] Partial update: fields the caller didn't send keep their stored value
  // (saving the display name used to null every other field and reset theme).
  const merged = mergeProfilePatch(existing, profileData);

  // Sanitize inputs
  const displayName = merged.display_name ? sanitizeInput(merged.display_name).substring(0, 100) : null;
  const deviceIp = merged.device_ip ? sanitizeInput(merged.device_ip) : null;
  const devicePort = merged.device_port ?? 8080;
  const apiKey = merged.api_key ? sanitizeInput(merged.api_key) : null;
  const preferredBand = merged.preferred_band || 'all';
  const autoScan = merged.auto_scan_on_connect ? 1 : 0;
  const theme = merged.theme;
  
  // Validate
  if (deviceIp && !isValidIP(deviceIp)) {
    throw new Error('Invalid device IP address or hostname');
  }
  if (!isValidPort(devicePort)) {
    throw new Error('Invalid port number (must be 1-65535)');
  }
  
  if (existing) {
    statements.updateProfile.run(
      displayName, deviceIp, devicePort, apiKey, 
      preferredBand, autoScan, theme, now, userId
    );
  } else {
    statements.insertProfile.run(
      userId, displayName, deviceIp, devicePort, apiKey,
      preferredBand, autoScan, theme, now
    );
  }
  
  return {
    user_id: userId,
    display_name: displayName,
    device_ip: deviceIp,
    device_port: devicePort,
    api_key: apiKey,
    preferred_band: preferredBand as 'all' | '2.4GHz' | '5GHz',
    auto_scan_on_connect: Boolean(autoScan),
    theme,
    updated_at: now,
  };
};

// Backwards compatibility: Get settings from profile
export const getSettings = (userId: number): Settings | null => {
  const profile = getProfile(userId);
  if (!profile) return null;
  
  // Build API URL from IP and port
  const apiUrl = profile.device_ip 
    ? `http://${profile.device_ip}:${profile.device_port}/api`
    : null;
  
  return {
    api_url: apiUrl,
    api_key: profile.api_key,
  };
};

// Backwards compatibility: upsert settings via profile
export const upsertSettings = (userId: number, apiUrl: string | null, apiKey: string | null): Settings => {
  let deviceIp: string | null = null;
  let devicePort = 8080;
  
  if (apiUrl) {
    try {
      const url = new URL(apiUrl);
      deviceIp = url.hostname;
      devicePort = url.port ? parseInt(url.port) : 8080;
    } catch {
      deviceIp = apiUrl;
    }
  }
  
  upsertProfile(userId, { device_ip: deviceIp, device_port: devicePort, api_key: apiKey });
  
  return {
    api_url: apiUrl,
    api_key: apiKey,
  };
};

// Session operations
export const createSession = (userId: number, sessionId: string, expiresInHours: number = 24): Session => {
  const expiresAt = new Date(Date.now() + expiresInHours * 60 * 60 * 1000).toISOString();
  statements.createSession.run(sessionId, userId, expiresAt);
  return {
    id: sessionId,
    user_id: userId,
    created_at: new Date().toISOString(),
    expires_at: expiresAt,
  };
};

export const findSession = (sessionId: string): Session | null => {
  const sanitizedId = sanitizeInput(sessionId);
  const session = statements.findSession.get(sanitizedId) as Session | undefined;
  
  if (!session) return null;
  
  // Check if session is expired
  if (new Date(session.expires_at) < new Date()) {
    deleteSession(sanitizedId);
    return null;
  }
  
  return session;
};

export const deleteSession = (sessionId: string): void => {
  const sanitizedId = sanitizeInput(sessionId);
  statements.deleteSession.run(sanitizedId);
};

export const deleteUserSessions = (userId: number): void => {
  statements.deleteUserSessions.run(userId);
};

// Cleanup expired sessions
export const cleanupExpiredSessions = (): void => {
  statements.deleteExpiredSessions.run();
};

// Run cleanup periodically
setInterval(cleanupExpiredSessions, 60 * 60 * 1000); // Every hour

// ── Device operations ──────────────────────────────────────────────────────

const rowToDevice = (row: any): Device => ({
  id: row.id,
  user_id: row.user_id,
  name: row.name,
  api_url: row.api_url,
  api_key: row.api_key,
  enabled: Boolean(row.enabled),
  created_at: row.created_at,
});

export const listDevices = (userId: number): Device[] => {
  const rows = statements.listDevices.all(userId) as any[];
  return rows.map(rowToDevice);
};

export const getDevice = (userId: number, deviceId: number): Device | null => {
  const row = statements.getDevice.get(deviceId, userId) as any;
  return row ? rowToDevice(row) : null;
};

export const createDevice = (userId: number, name: string, apiUrl: string, apiKey: string | null): Device => {
  const sanitizedName = sanitizeInput(name).substring(0, 100);
  if (!sanitizedName) throw new Error('Device name is required');

  try {
    new URL(apiUrl);
  } catch {
    throw new Error('Invalid API URL — must be a valid URL (e.g. http://192.168.1.100:8080/api)');
  }

  const sanitizedApiKey = apiKey ? sanitizeInput(apiKey).substring(0, 256) : null;
  const result = statements.insertDevice.run(userId, sanitizedName, apiUrl, sanitizedApiKey);
  const row = statements.getDevice.get(result.lastInsertRowid as number, userId) as any;
  return rowToDevice(row);
};

export const updateDevice = (
  userId: number,
  deviceId: number,
  data: { name?: string; api_url?: string; api_key?: string | null; enabled?: boolean }
): Device => {
  const existing = getDevice(userId, deviceId);
  if (!existing) throw new Error('Device not found');

  const name = data.name !== undefined ? sanitizeInput(data.name).substring(0, 100) : existing.name;
  if (!name) throw new Error('Device name is required');

  const apiUrl = data.api_url !== undefined ? data.api_url : existing.api_url;
  if (data.api_url !== undefined) {
    try {
      new URL(apiUrl);
    } catch {
      throw new Error('Invalid API URL — must be a valid URL');
    }
  }

  const apiKey =
    data.api_key !== undefined
      ? data.api_key
        ? sanitizeInput(data.api_key).substring(0, 256)
        : null
      : existing.api_key;

  const enabled = data.enabled !== undefined ? (data.enabled ? 1 : 0) : (existing.enabled ? 1 : 0);

  statements.updateDevice.run(name, apiUrl, apiKey, enabled, deviceId, userId);
  return rowToDevice(statements.getDevice.get(deviceId, userId) as any);
};

export const deleteDevice = (userId: number, deviceId: number): void => {
  statements.deleteDevice.run(deviceId, userId);
};

export const getEnabledDevices = (userId: number): Device[] => {
  const rows = statements.enabledDevices.all(userId) as any[];
  return rows.map(rowToDevice);
};

// ── SIEM Connector operations ────────────────────────────────────────────────

const rowToSiemConnector = (row: any): SiemConnector => ({
  id: row.id,
  user_id: row.user_id,
  name: row.name,
  siem_type: row.siem_type,
  url: row.url,
  auth_token: row.auth_token,
  auth_type: row.auth_type,
  extra_config: row.extra_config,
  enabled: row.enabled,
  last_push_at: row.last_push_at,
  last_push_status: row.last_push_status,
  last_push_alert_ts: row.last_push_alert_ts,
  created_at: row.created_at,
  updated_at: row.updated_at,
});

export const listSiemConnectors = (userId: number): SiemConnector[] => {
  const rows = statements.listSiemConnectors.all(userId) as any[];
  return rows.map(rowToSiemConnector);
};

export const getSiemConnector = (id: number, userId: number): SiemConnector | null => {
  const row = statements.getSiemConnector.get(id, userId) as any;
  return row ? rowToSiemConnector(row) : null;
};

export const createSiemConnector = (data: {
  user_id: number;
  name: string;
  siem_type: string;
  url: string;
  auth_token: string;
  auth_type: string;
  extra_config: string;
  enabled: number;
}): SiemConnector => {
  const name = sanitizeInput(data.name).substring(0, 100);
  if (!name) throw new Error('Connector name is required');

  const validTypes = ['splunk', 'elastic', 'qradar'];
  if (!validTypes.includes(data.siem_type)) throw new Error('Invalid SIEM type');

  try {
    new URL(data.url);
  } catch {
    throw new Error('Invalid URL — must be a valid URL');
  }

  const result = statements.insertSiemConnector.run(
    data.user_id, name, data.siem_type, data.url,
    data.auth_token, data.auth_type, data.extra_config, data.enabled
  );
  const row = statements.getSiemConnector.get(result.lastInsertRowid as number, data.user_id) as any;
  return rowToSiemConnector(row);
};

export const updateSiemConnector = (
  id: number,
  userId: number,
  data: Partial<{
    name: string;
    siem_type: string;
    url: string;
    auth_token: string;
    auth_type: string;
    extra_config: string;
    enabled: number;
  }>
): SiemConnector => {
  const existing = getSiemConnector(id, userId);
  if (!existing) throw new Error('SIEM connector not found');

  const name = data.name !== undefined ? sanitizeInput(data.name).substring(0, 100) : existing.name;
  if (!name) throw new Error('Connector name is required');

  const siemType = data.siem_type ?? existing.siem_type;
  const url = data.url ?? existing.url;
  const authToken = data.auth_token ?? existing.auth_token;
  const authType = data.auth_type ?? existing.auth_type;
  const extraConfig = data.extra_config ?? existing.extra_config;
  const enabled = data.enabled ?? existing.enabled;

  if (data.url !== undefined) {
    try { new URL(url); } catch { throw new Error('Invalid URL'); }
  }

  statements.updateSiemConnector.run(name, siemType, url, authToken, authType, extraConfig, enabled, id, userId);
  return rowToSiemConnector(statements.getSiemConnector.get(id, userId) as any);
};

export const deleteSiemConnector = (id: number, userId: number): void => {
  statements.deleteSiemConnector.run(id, userId);
};

export const getEnabledSiemConnectors = (userId: number): SiemConnector[] => {
  const rows = statements.enabledSiemConnectors.all(userId) as any[];
  return rows.map(rowToSiemConnector);
};

export const updateSiemConnectorStatus = (
  id: number, pushAt: string, status: string, alertTs: string | null
): void => {
  statements.updateSiemConnectorStatus.run(pushAt, status, alertTs, id);
};

// ── Certificate operations ─────────────────────────────────────────────────

export interface Certificate {
  id: number;
  user_id: number;
  name: string;
  subject: string;
  issuer: string;
  not_before: string;
  not_after: string;
  has_ca: boolean;
  has_server: boolean;
  has_key: boolean;
  has_dh: boolean;
  source: string;
  created_at: string;
}

const rowToCertificate = (row: any): Certificate => ({
  id: row.id,
  user_id: row.user_id,
  name: row.name,
  subject: row.subject,
  issuer: row.issuer,
  not_before: row.not_before,
  not_after: row.not_after,
  has_ca: Boolean(row.has_ca),
  has_server: Boolean(row.has_server),
  has_key: Boolean(row.has_key),
  has_dh: Boolean(row.has_dh),
  source: row.source,
  created_at: row.created_at,
});

export const listCertificates = (userId: number): Certificate[] => {
  const rows = statements.listCertificates.all(userId) as any[];
  return rows.map(rowToCertificate);
};

export const getCertificate = (id: number, userId: number): Certificate | null => {
  const row = statements.getCertificate.get(id, userId) as any;
  return row ? rowToCertificate(row) : null;
};

export const getCertificateByName = (name: string, userId: number): Certificate | null => {
  const row = statements.getCertificateByName.get(name, userId) as any;
  return row ? rowToCertificate(row) : null;
};

export const createCertificate = (data: {
  user_id: number;
  name: string;
  subject: string;
  issuer: string;
  not_before: string;
  not_after: string;
  has_ca: boolean;
  has_server: boolean;
  has_key: boolean;
  has_dh: boolean;
  source: string;
}): Certificate => {
  const name = sanitizeInput(data.name).substring(0, 100);
  if (!name) throw new Error('Certificate name is required');
  if (!/^[a-zA-Z0-9_-]+$/.test(name)) throw new Error('Certificate name must only contain alphanumeric characters, hyphens, and underscores');

  const result = statements.insertCertificate.run(
    data.user_id, name, data.subject, data.issuer,
    data.not_before, data.not_after,
    data.has_ca ? 1 : 0, data.has_server ? 1 : 0,
    data.has_key ? 1 : 0, data.has_dh ? 1 : 0,
    data.source
  );
  const row = statements.getCertificate.get(result.lastInsertRowid as number, data.user_id) as any;
  return rowToCertificate(row);
};

export const deleteCertificateByName = (name: string, userId: number): void => {
  statements.deleteCertificateByName.run(name, userId);
};

// ── Report operations ──────────────────────────────────────────────────────

export interface Report {
  id: number;
  user_id: number;
  title: string;
  operator: string;
  scope: string;
  created_at: string;
  time_from: string | null;
  time_to: string | null;
  device_ids: number[];
  sections: string[];
  summary: Record<string, any>;
  status: string;
  html_path: string | null;
  pdf_path: string | null;
}

const rowToReport = (row: any): Report => ({
  id: row.id,
  user_id: row.user_id,
  title: row.title,
  operator: row.operator,
  scope: row.scope,
  created_at: row.created_at,
  time_from: row.time_from,
  time_to: row.time_to,
  device_ids: safeJsonArray(row.device_ids_json),
  sections: safeJsonArray(row.sections_json),
  summary: safeJsonObject(row.summary_json),
  status: row.status,
  html_path: row.html_path,
  pdf_path: row.pdf_path,
});

const safeJsonArray = (s: string): any[] => {
  try { const v = JSON.parse(s); return Array.isArray(v) ? v : []; } catch { return []; }
};
const safeJsonObject = (s: string): Record<string, any> => {
  try { const v = JSON.parse(s); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
};

export const listReports = (userId: number): Report[] => {
  const rows = statements.listReports.all(userId) as any[];
  return rows.map(rowToReport);
};

export const getReport = (id: number, userId: number): Report | null => {
  const row = statements.getReport.get(id, userId) as any;
  return row ? rowToReport(row) : null;
};

export const createReport = (data: {
  user_id: number;
  title: string;
  operator: string;
  scope: string;
  time_from: string | null;
  time_to: string | null;
  device_ids: number[];
  sections: string[];
  summary: Record<string, any>;
  status: string;
  html_path: string | null;
  pdf_path: string | null;
}): Report => {
  const result = statements.insertReport.run(
    data.user_id,
    data.title,
    data.operator,
    data.scope,
    data.time_from,
    data.time_to,
    JSON.stringify(data.device_ids),
    JSON.stringify(data.sections),
    JSON.stringify(data.summary),
    data.status,
    data.html_path,
    data.pdf_path,
  );
  const row = statements.getReport.get(result.lastInsertRowid as number, data.user_id) as any;
  return rowToReport(row);
};

export const deleteReport = (id: number, userId: number): void => {
  statements.deleteReport.run(id, userId);
};

export default db;
