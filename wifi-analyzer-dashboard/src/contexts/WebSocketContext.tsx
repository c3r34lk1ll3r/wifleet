import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import { useGetIdentity } from '@refinedev/core';
import { useQueryClient } from '@tanstack/react-query';
import { AuthUser } from '../services/authProvider';
import { fetchWsTicket, DevicePublic } from '../services/deviceApi';
import { useDevices } from '../hooks/queries';
import { createCoalescer, keysForEvent } from '../services/invalidation';
import {
  LoggedNotification,
  appendNotification,
  categoryForType,
  clearNotifications,
  generateId,
  loadNotifications,
  markAllRead,
} from '../utils/notificationLog';

// [F5] Agent events reach pages in two ways:
// - List data (APs, clients, handshakes, alerts) lives in the shared query
//   cache: an event invalidates the keys of its device and of the 'all' scope
//   (services/invalidation.ts, coalesced to one refetch per key per 2 s). Only
//   queries some mounted component reads refetch; the rest are just marked
//   stale. Pages don't listen for list events themselves.
// - Anything else (e.g. Rogue AP's hostapd status on rogue_ap_client_connected)
//   subscribes with useWsEvent(type, handler); the handler gets the device id.
// (This replaces the old window 'ws-notification' CustomEvent, which was only
// dispatched for the current route and missed rogue_alert_detected entirely.)
export interface WebSocketNotification {
  type: string;
  timestamp: string;
  _device_id?: number;
  _device_name?: string;
  [key: string]: any;
}

interface WebSocketContextType {
  connected: boolean;
  notifications: LoggedNotification[];
  unreadCount: number;
  markAllNotificationsRead: () => void;
  clearAllNotifications: () => void;
  /** Subscribe to every agent event; returns the unsubscribe function. */
  subscribe: (listener: WsListener) => () => void;
}

type WsListener = (notif: WebSocketNotification, deviceId: number) => void;

const WebSocketContext = createContext<WebSocketContextType>({
  connected: false,
  notifications: [],
  unreadCount: 0,
  markAllNotificationsRead: () => {},
  clearAllNotifications: () => {},
  subscribe: () => () => {},
});

export const useWebSocket = () => useContext(WebSocketContext);

/** Run `handler` for agent events of `type` (from any device: filter on the
 *  device id argument when the page is scoped to one). The latest handler is
 *  always used, so it may close over fresh state without re-subscribing. */
export const useWsEvent = (type: string, handler: (notif: WebSocketNotification, deviceId: number) => void) => {
  const { subscribe } = useWebSocket();
  const handlerRef = useRef(handler);
  useEffect(() => {
    handlerRef.current = handler;
  });
  useEffect(
    () =>
      subscribe((notif, deviceId) => {
        if (notif.type === type) handlerRef.current(notif, deviceId);
      }),
    [subscribe, type],
  );
};

// ── Per-device connection state ───────────────────────────────────────────────

interface DeviceConnection {
  device: DevicePublic;
  ws: WebSocket | null;
  reconnectTimeout: number | null;
  pingInterval: number | null;
  connected: boolean;
  failures: number;
}

const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 60_000;

const buildTitleAndSummary = (
  notif: WebSocketNotification,
): { title: string; summary: string } => {
  switch (notif.type) {
    case 'new_access_point':
      return {
        title: 'New Access Point',
        summary: `${notif.ssid || '<Hidden>'} · ${notif.bssid} · Ch ${notif.channel} · ${notif.signal_strength} dBm`,
      };
    case 'new_handshake':
      return {
        title: 'Handshake Captured',
        summary: `${notif.ssid || '<Hidden>'} · ${notif.bssid} · Client ${notif.client_mac} (${notif.capture_type})`,
      };
    case 'rogue_ap_client_connected':
      return {
        title: 'Client Connected to Rogue AP',
        summary: `${notif.client_mac} on ${notif.interface} · ${notif.signal_strength} dBm`,
      };
    default:
      return { title: notif.type, summary: '' };
  }
};

export const WebSocketProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { data: user } = useGetIdentity<AuthUser>();
  const queryClient = useQueryClient();
  const [connectedCount, setConnectedCount] = useState(0);
  const [notifications, setNotifications] = useState<LoggedNotification[]>([]);
  const connectionsRef = useRef<Map<number, DeviceConnection>>(new Map());
  const devicesRef = useRef<Map<number, DevicePublic>>(new Map());
  const listenersRef = useRef<Set<WsListener>>(new Set());

  const subscribe = useCallback((listener: WsListener) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  // One coalescer for the provider's lifetime (per signed-in session).
  const coalescerRef = useRef<ReturnType<typeof createCoalescer> | null>(null);
  useEffect(() => {
    const c = createCoalescer((queryKey) => {
      void queryClient.invalidateQueries({ queryKey });
    });
    coalescerRef.current = c;
    return () => {
      c.dispose();
      coalescerRef.current = null;
    };
  }, [queryClient]);

  useEffect(() => {
    setNotifications(loadNotifications(user?.id));
  }, [user?.id]);

  const markAllNotificationsRead = useCallback(() => {
    setNotifications(markAllRead(user?.id));
  }, [user?.id]);

  const clearAllNotifications = useCallback(() => {
    setNotifications(clearNotifications(user?.id));
  }, [user?.id]);

  const logNotification = useCallback(
    (notif: WebSocketNotification, deviceId: number) => {
      const category = categoryForType(notif.type);
      if (category === 'other') return;
      const device = devicesRef.current.get(deviceId);
      const { title, summary } = buildTitleAndSummary(notif);
      const entry: LoggedNotification = {
        id: generateId(),
        category,
        type: notif.type,
        title,
        summary,
        detail: notif,
        deviceId,
        deviceName: device?.name,
        timestamp: notif.timestamp || new Date().toISOString(),
        read: false,
      };
      setNotifications(appendNotification(user?.id, entry));
    },
    [user?.id],
  );

  const logNotificationRef = useRef(logNotification);
  useEffect(() => {
    logNotificationRef.current = logNotification;
  }, [logNotification]);

  const handleNotification = useCallback((notif: WebSocketNotification, deviceId: number) => {
    if (notif.type === 'connected') return;
    logNotificationRef.current(notif, deviceId);
    for (const key of keysForEvent(notif.type, deviceId)) coalescerRef.current?.trigger(key);
    for (const listener of listenersRef.current) {
      try {
        listener(notif, deviceId);
      } catch {
        // A page's handler must not break delivery to the others.
      }
    }
  }, []);

  const handleNotificationRef = useRef(handleNotification);
  useEffect(() => { handleNotificationRef.current = handleNotification; }, [handleNotification]);

  // ── Connect one device ──────────────────────────────────────────────────────

  const connectDevice = useCallback((device: DevicePublic) => {
    if (!device.ws_url || !device.enabled) return;

    const existing = connectionsRef.current.get(device.id);
    if (existing?.ws && (existing.ws.readyState === WebSocket.OPEN || existing.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    const conn: DeviceConnection = existing ?? {
      device,
      ws: null,
      reconnectTimeout: null,
      pingInterval: null,
      connected: false,
      failures: 0,
    };
    conn.device = device;
    connectionsRef.current.set(device.id, conn);
    devicesRef.current.set(device.id, device);

    const startSocket = (wsUrl: string) => {
    const ws = new WebSocket(wsUrl);
    conn.ws = ws;

    ws.onopen = () => {
      conn.connected = true;
      conn.failures = 0;
      setConnectedCount((prev) => prev + 1);

      if (conn.pingInterval) clearInterval(conn.pingInterval);
      conn.pingInterval = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) ws.send('ping');
      }, 30000) as unknown as number;
    };

    ws.onmessage = (event) => {
      try {
        const notif = JSON.parse(event.data);
        handleNotificationRef.current(notif, device.id);
      } catch {
        // Ignore parse errors
      }
    };

    ws.onerror = () => {
      // onclose will fire next and handle reconnect
    };

    ws.onclose = () => {
      if (conn.connected) {
        conn.connected = false;
        setConnectedCount((prev) => Math.max(0, prev - 1));
      }
      if (conn.pingInterval) { clearInterval(conn.pingInterval); conn.pingInterval = null; }

      conn.failures += 1;
      const delay = Math.min(RECONNECT_BASE_MS * 2 ** (conn.failures - 1), RECONNECT_MAX_MS);
      if (conn.reconnectTimeout) clearTimeout(conn.reconnectTimeout);
      conn.reconnectTimeout = setTimeout(() => {
        const current = connectionsRef.current.get(device.id);
        if (current) connectDevice(current.device);
      }, delay) as unknown as number;
    };
    };

    // A network-exposed agent requires an API key. Browsers can't set an
    // Authorization header on a WebSocket, so fetch a short-lived ticket
    // (the backend holds the key) and pass it as a query parameter.
    const base = device.ws_url!; // guaranteed by the early return above
    if (device.has_api_key) {
      fetchWsTicket(device.id)
        .then((ticket) => {
          const sep = base.includes('?') ? '&' : '?';
          startSocket(ticket ? `${base}${sep}ticket=${encodeURIComponent(ticket)}` : base);
        })
        .catch(() => startSocket(base));
    } else {
      startSocket(base);
    }
  }, []);

  // ── Disconnect one device ───────────────────────────────────────────────────

  const disconnectDevice = useCallback((deviceId: number) => {
    const conn = connectionsRef.current.get(deviceId);
    if (!conn) return;
    if (conn.reconnectTimeout) clearTimeout(conn.reconnectTimeout);
    if (conn.pingInterval) clearInterval(conn.pingInterval);
    if (conn.ws) {
      conn.ws.onclose = null;
      conn.ws.close();
    }
    if (conn.connected) setConnectedCount((prev) => Math.max(0, prev - 1));
    connectionsRef.current.delete(deviceId);
    devicesRef.current.delete(deviceId);
  }, []);

  // ── Sync connections with the shared device list ─────────────────────────
  // [F5] Re-runs whenever the device query changes (e.g. after Settings adds,
  // edits or disables a device), so new devices connect without a reload.

  const { data: devices } = useDevices();

  useEffect(() => {
    if (!user?.id || !devices) return;

    for (const d of devices) devicesRef.current.set(d.id, d);

    const currentIds = new Set(connectionsRef.current.keys());
    const wanted = devices.filter((d) => d.enabled && d.ws_url);
    const wantedIds = new Set(wanted.map((d) => d.id));

    // Disconnect removed or disabled devices, and ones whose URL changed.
    for (const id of currentIds) {
      const conn = connectionsRef.current.get(id);
      const next = wanted.find((d) => d.id === id);
      if (!wantedIds.has(id) || (conn && next && conn.device.ws_url !== next.ws_url)) disconnectDevice(id);
    }

    // Connect new/enabled devices (connectDevice ignores already-open sockets).
    for (const device of wanted) connectDevice(device);
  }, [user?.id, devices, connectDevice, disconnectDevice]);

  // Close everything when the provider unmounts (sign-out).
  useEffect(() => {
    const connections = connectionsRef.current;
    return () => {
      for (const id of Array.from(connections.keys())) disconnectDevice(id);
    };
  }, [disconnectDevice]);

  const connected = connectedCount > 0;
  const unreadCount = notifications.reduce((n, e) => n + (e.read ? 0 : 1), 0);

  return (
    <WebSocketContext.Provider
      value={{
        connected,
        notifications,
        unreadCount,
        markAllNotificationsRead,
        clearAllNotifications,
        subscribe,
      }}
    >
      {children}
    </WebSocketContext.Provider>
  );
};
