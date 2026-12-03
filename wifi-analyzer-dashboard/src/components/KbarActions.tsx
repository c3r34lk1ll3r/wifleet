import React from "react";
import { useKBar, useRegisterActions, VisualState, type Action } from "@refinedev/kbar";
import { useNavigate } from "react-router-dom";
import { Modal, message } from "antd";
import { useQueryClient } from "@tanstack/react-query";
import { NO_APS, NO_CLIENTS, qk, useAccessPoints, useActiveAttacks, useClients } from "../hooks/queries";
import { useDeviceScope } from "../contexts/DeviceScopeContext";
import { useThemeMode, type ThemeMode } from "../theme/ThemeModeProvider";
import { fetchDeviceInfoById, startChannelScan, stopChannelScan } from "../services/apiService";
import { OPERATION_LABELS, stopOperation } from "./ActiveOperationsDrawer";
import type { DevicePublic } from "../services/deviceApi";

/** The device's monitor-mode interface (capture needs one). */
const monitorInterface = async (deviceId: number): Promise<string | undefined> =>
  (await fetchDeviceInfoById(deviceId)).interfaces?.find((i) => i.mode === "monitor")?.name;

interface ClientRow {
  mac_address?: string;
  client_mac?: string;
  ssid?: string;
  vendor?: string;
}

export const KbarActions: React.FC = () => {
  const navigate = useNavigate();
  // [F5] Read the shared fan-out lists only while the palette is open (it used
  // to re-download both lists every 30 s on every page). Opening it shows the
  // cached lists at once and refreshes them if stale; live events refresh them
  // while it stays open.
  const { open } = useKBar((state) => ({ open: state.visualState !== VisualState.hidden }));
  const aps = useAccessPoints(undefined, { enabled: open }).data ?? NO_APS;
  const clients: ClientRow[] = useClients(undefined, { enabled: open }).data ?? NO_CLIENTS;

  // Refine's <RefineKbar /> auto-registers a "List" action for every resource
  // with a `list` route (see App.tsx resources), so we only add dynamic
  // AP/client entries here.

  const apActions = React.useMemo(
    () =>
      aps.slice(0, 200).map((ap) => ({
        id: `ap-${ap.bssid}`,
        name: ap.ssid || "<Hidden Network>",
        subtitle: `${ap.bssid} · Ch ${ap.channel} · ${ap.signal_strength} dBm`,
        keywords: `ap ${ap.ssid ?? ""} ${ap.bssid} ${ap.security ?? ""}`,
        section: "Access Points",
        perform: () => navigate(`/access-points/${encodeURIComponent(ap.bssid)}`),
      })),
    [aps, navigate],
  );

  const clientActions = React.useMemo(
    () =>
      clients.slice(0, 200).map((c) => {
        const mac = c.mac_address || c.client_mac || "";
        return {
          id: `client-${mac}`,
          name: c.vendor ? `${c.vendor} — ${mac}` : mac,
          subtitle: c.ssid ? `Probing: ${c.ssid}` : "Client",
          keywords: `client ${mac} ${c.vendor ?? ""} ${c.ssid ?? ""}`,
          section: "Clients",
          perform: () => navigate(`/clients/${encodeURIComponent(mac)}`),
        };
      }),
    [clients, navigate],
  );

  // ── [W4] Device and app actions ─────────────────────────────────────────
  const queryClient = useQueryClient();
  const { devices, scope, setScope, isMulti } = useDeviceScope();
  const { data: running = [] } = useActiveAttacks();
  const { mode, setMode } = useThemeMode();

  const capture = async (device: DevicePublic, start: boolean) => {
    try {
      const iface = await monitorInterface(device.id);
      if (!iface) {
        message.error(`${device.name} has no interface in monitor mode`);
        return;
      }
      if (start) await startChannelScan({ interface: iface, band: "all", device_id: device.id });
      else await stopChannelScan(iface, device.id);
      message.success(`Capture ${start ? "started" : "stopped"} on ${device.name} (${iface})`);
      void queryClient.invalidateQueries({ queryKey: qk.device(device.id) });
    } catch (err) {
      message.error((err as Error).message || "Capture command failed");
    }
  };

  const stopAllOn = (device: DevicePublic) => {
    const ops = running.filter((op) => op._device_id === device.id);
    if (ops.length === 0) {
      message.info(`Nothing is running on ${device.name}`);
      return;
    }
    Modal.confirm({
      title: `Stop everything running on ${device.name}?`,
      content: ops.map((op) => OPERATION_LABELS[op.attack_type] ?? op.attack_type).join(", "),
      okText: `Stop ${ops.length}`,
      okButtonProps: { danger: true },
      onOk: async () => {
        const results = await Promise.allSettled(ops.map((op) => stopOperation(op)));
        const failed = results.filter((r) => r.status === "rejected").length;
        if (failed) message.warning(`${failed} of ${ops.length} didn't stop`);
        else message.success(`Stopped ${ops.length} on ${device.name}`);
        void queryClient.invalidateQueries({ queryKey: qk.activeAttacks });
      },
    });
  };

  const deviceActions = React.useMemo<Action[]>(() => {
    const section = "Devices & actions";
    const acts: Action[] = [];
    if (isMulti) {
      acts.push({ id: "scope", name: "Switch device scope…", keywords: "device scope sensor all filter", section });
      acts.push({
        id: "scope-all",
        name: "All devices",
        subtitle: scope === "all" ? "current" : undefined,
        parent: "scope",
        perform: () => setScope("all"),
      });
      for (const d of devices) {
        acts.push({
          id: `scope-${d.id}`,
          name: d.name,
          subtitle: scope === d.id ? "current" : undefined,
          parent: "scope",
          perform: () => setScope(d.id),
        });
      }
    }
    acts.push({ id: "capture", name: "Start or stop capture…", keywords: "scan sniff capture start stop monitor", section });
    for (const d of devices) {
      acts.push({ id: `capture-start-${d.id}`, name: `Start capture on ${d.name}`, parent: "capture", perform: () => void capture(d, true) });
      acts.push({ id: `capture-stop-${d.id}`, name: `Stop capture on ${d.name}`, parent: "capture", perform: () => void capture(d, false) });
    }
    acts.push({ id: "stop-all", name: "Stop everything running on a device…", keywords: "stop attacks kill operations", section });
    for (const d of devices) {
      const n = running.filter((op) => op._device_id === d.id).length;
      acts.push({
        id: `stop-all-${d.id}`,
        name: d.name,
        subtitle: n === 0 ? "nothing running" : `${n} running`,
        parent: "stop-all",
        perform: () => stopAllOn(d),
      });
    }
    for (const d of devices) {
      acts.push({
        id: `device-${d.id}`,
        name: `Open ${d.name}`,
        subtitle: "Device page: controls and settings",
        keywords: `device ${d.name} controls`,
        section,
        perform: () => navigate(`/devices/${d.id}`),
      });
    }
    acts.push({ id: "theme", name: "Change theme…", keywords: "theme dark light system appearance", section: "Preferences" });
    for (const [key, label] of [["light", "Light"], ["dark", "Dark"], ["system", "System"]] as [ThemeMode, string][]) {
      acts.push({
        id: `theme-${key}`,
        name: label,
        subtitle: mode === key ? "current" : undefined,
        parent: "theme",
        perform: () => setMode(key),
      });
    }
    return acts;
    // capture / stopAllOn close over `running` and `queryClient`, both deps here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [devices, scope, isMulti, running, mode, setScope, setMode, navigate, queryClient]);

  useRegisterActions(apActions, [apActions]);
  useRegisterActions(clientActions, [clientActions]);
  useRegisterActions(deviceActions, [deviceActions]);

  return null;
};
