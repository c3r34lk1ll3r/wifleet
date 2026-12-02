import React from "react";
import { useKBar, useRegisterActions, VisualState } from "@refinedev/kbar";
import { useNavigate } from "react-router-dom";
import { NO_APS, NO_CLIENTS, useAccessPoints, useClients } from "../hooks/queries";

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

  useRegisterActions(apActions, [apActions]);
  useRegisterActions(clientActions, [clientActions]);

  return null;
};
