import React, { useEffect, useState } from "react";
import { useRegisterActions } from "@refinedev/kbar";
import { useNavigate } from "react-router-dom";
import { useGetIdentity } from "@refinedev/core";
import { AuthUser } from "../services/authProvider";
import { fetchAccessPoints, fetchClients } from "../services/apiService";
import { AccessPoint } from "../types/accessPoint";

const AP_REFRESH_MS = 30_000;

interface ClientRow {
  mac_address?: string;
  client_mac?: string;
  ssid?: string;
  vendor?: string;
}

export const KbarActions: React.FC = () => {
  const navigate = useNavigate();
  const { data: user } = useGetIdentity<AuthUser>();
  const [aps, setAps] = useState<AccessPoint[]>([]);
  const [clients, setClients] = useState<ClientRow[]>([]);

  useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;

    const load = async () => {
      try {
        const apRes = await fetchAccessPoints();
        if (!cancelled && apRes?.access_points) setAps(apRes.access_points);
      } catch {
        // ignore — kbar entries just won't populate
      }
      try {
        const clientRes = await fetchClients();
        if (!cancelled && clientRes?.clients) setClients(clientRes.clients);
      } catch {
        // ignore
      }
    };

    load();
    const id = setInterval(load, AP_REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [user?.id]);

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
