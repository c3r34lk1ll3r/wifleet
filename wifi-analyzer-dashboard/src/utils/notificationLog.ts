export type NotificationCategory = "access_point" | "handshake" | "rogue_client" | "other";

export interface LoggedNotification {
  id: string;
  category: NotificationCategory;
  type: string;
  title: string;
  summary: string;
  detail: Record<string, unknown>;
  deviceId?: number;
  deviceName?: string;
  timestamp: string;
  read: boolean;
}

const KEY_PREFIX = "notification_log_v1_";
const MAX_ENTRIES = 200;

const storageKey = (userId: string | number | undefined) =>
  `${KEY_PREFIX}${userId ?? "anon"}`;

export const categoryForType = (type: string): NotificationCategory => {
  switch (type) {
    case "new_access_point":
      return "access_point";
    case "new_handshake":
      return "handshake";
    case "rogue_ap_client_connected":
      return "rogue_client";
    default:
      return "other";
  }
};

export const loadNotifications = (userId: string | number | undefined): LoggedNotification[] => {
  try {
    const raw = localStorage.getItem(storageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const save = (userId: string | number | undefined, entries: LoggedNotification[]) => {
  try {
    const trimmed = entries.slice(0, MAX_ENTRIES);
    localStorage.setItem(storageKey(userId), JSON.stringify(trimmed));
  } catch {
    // storage full — silent
  }
};

export const appendNotification = (
  userId: string | number | undefined,
  entry: LoggedNotification,
): LoggedNotification[] => {
  const existing = loadNotifications(userId);
  const next = [entry, ...existing];
  save(userId, next);
  return next;
};

export const markAllRead = (
  userId: string | number | undefined,
): LoggedNotification[] => {
  const existing = loadNotifications(userId);
  const next = existing.map((e) => (e.read ? e : { ...e, read: true }));
  save(userId, next);
  return next;
};

export const clearNotifications = (userId: string | number | undefined): LoggedNotification[] => {
  save(userId, []);
  return [];
};

export const generateId = () =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
