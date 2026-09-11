import { AttackType } from "../types/attack";

export interface AttackHistoryEntry {
  id: string;
  type: AttackType | string;
  deviceId?: number;
  deviceName?: string;
  params: Record<string, unknown>;
  startedAt: string;
  stoppedAt?: string;
  status: "running" | "stopped" | "failed";
  attackId?: string;
  message?: string;
}

const KEY_PREFIX = "attack_history_v2_";
const MAX_ENTRIES = 100;

const storageKey = (userId: string | number | undefined) =>
  `${KEY_PREFIX}${userId ?? "anon"}`;

export const loadAttackHistory = (userId: string | number | undefined): AttackHistoryEntry[] => {
  try {
    const raw = localStorage.getItem(storageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const saveAttackHistory = (userId: string | number | undefined, entries: AttackHistoryEntry[]) => {
  try {
    const trimmed = entries.slice(0, MAX_ENTRIES);
    localStorage.setItem(storageKey(userId), JSON.stringify(trimmed));
  } catch {
    // storage full or disabled — silent
  }
};

export const appendAttackHistory = (
  userId: string | number | undefined,
  entry: AttackHistoryEntry,
): AttackHistoryEntry[] => {
  const existing = loadAttackHistory(userId);
  const next = [entry, ...existing];
  saveAttackHistory(userId, next);
  return next;
};

export const updateAttackHistory = (
  userId: string | number | undefined,
  id: string,
  patch: Partial<AttackHistoryEntry>,
): AttackHistoryEntry[] => {
  const existing = loadAttackHistory(userId);
  const next = existing.map(e => (e.id === id ? { ...e, ...patch } : e));
  saveAttackHistory(userId, next);
  return next;
};

export const markStoppedById = (
  userId: string | number | undefined,
  attackId: string,
  stoppedAt: string,
): AttackHistoryEntry[] => {
  const existing = loadAttackHistory(userId);
  const next = existing.map(e =>
    e.status === "running" && e.attackId === attackId
      ? { ...e, status: "stopped" as const, stoppedAt }
      : e,
  );
  saveAttackHistory(userId, next);
  return next;
};

export const clearAttackHistory = (userId: string | number | undefined) => {
  try {
    localStorage.removeItem(storageKey(userId));
  } catch {
    // silent
  }
};

// Drop entries whose `type` is in `types`. Used to evict non-attack categories
// (e.g. dhcp_server, evil_twin) that should not appear in offensive-tools.
export const pruneAttackHistoryByTypes = (
  userId: string | number | undefined,
  types: ReadonlySet<string>,
): AttackHistoryEntry[] => {
  const existing = loadAttackHistory(userId);
  const next = existing.filter(e => !types.has(String(e.type)));
  if (next.length !== existing.length) saveAttackHistory(userId, next);
  return next;
};

export const generateId = () =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
