// [F5] WebSocket events → query invalidation.
//
// An agent that is busy capturing can send dozens of new_access_point events a
// second. Each event marks the matching list queries stale, but refetches are
// coalesced: the first event for a key refetches at once, further events within
// the next 2 s collapse into a single trailing refetch.

import type { QueryKey } from "@tanstack/react-query";
import { qk } from "../hooks/queries";

export const COALESCE_MS = 2_000;

const stats = (deviceId: number): QueryKey[] => [qk.stats(deviceId), qk.stats("all")];

/** Query keys a notification from `deviceId` makes stale (its own scope and the
 *  fan-out scope 'all'). Events with no list behind them return []. */
export const keysForEvent = (type: string, deviceId: number): QueryKey[] => {
  switch (type) {
    case "new_access_point":
      // The clients list carries each client's associated APs, and new APs
      // usually arrive with new clients: the client page always refreshed here.
      return [qk.aps(deviceId), qk.aps("all"), qk.clients(deviceId), qk.clients("all"), ...stats(deviceId)];
    case "new_handshake":
      return [qk.handshakes(deviceId), qk.handshakes("all"), ...stats(deviceId)];
    case "rogue_alert_detected":
      return [qk.alertsOf(deviceId), qk.alertsOf("all"), ...stats(deviceId)];
    default:
      return [];
  }
};

export interface Coalescer {
  trigger: (key: QueryKey) => void;
  dispose: () => void;
}

/** Runs `run(key)` at most once per `windowMs` per key: leading call, plus one
 *  trailing call if the key was triggered again during the window. */
export const createCoalescer = (run: (key: QueryKey) => void, windowMs = COALESCE_MS): Coalescer => {
  const slots = new Map<string, { key: QueryKey; pending: boolean; timer: ReturnType<typeof setTimeout> }>();

  const close = (id: string) => {
    const slot = slots.get(id);
    if (!slot) return;
    if (slot.pending) {
      slot.pending = false;
      run(slot.key);
      slot.timer = setTimeout(() => close(id), windowMs);
    } else {
      slots.delete(id);
    }
  };

  return {
    trigger: (key) => {
      const id = JSON.stringify(key);
      const slot = slots.get(id);
      if (slot) {
        slot.pending = true;
        return;
      }
      run(key);
      slots.set(id, { key, pending: false, timer: setTimeout(() => close(id), windowMs) });
    },
    dispose: () => {
      for (const slot of slots.values()) clearTimeout(slot.timer);
      slots.clear();
    },
  };
};
