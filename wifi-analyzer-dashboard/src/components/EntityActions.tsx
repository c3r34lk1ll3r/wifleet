// [W1] Act from where the data is: a ⋯ menu on AP and client rows.
//
// The acting device is the scoped one, or — in "All" — the sensor that heard
// the AP best (`_best_device_id`), so an attack runs where the target is in
// range. Links carry that device (`device_id`); the target pages switch the
// global scope to it on arrival.

import React from "react";
import { Button, Dropdown, Modal, message, type MenuProps } from "antd";
import {
  AimOutlined,
  CopyOutlined,
  DeleteOutlined,
  EyeOutlined,
  MoreOutlined,
  SafetyOutlined,
  ThunderboltOutlined,
  WifiOutlined,
} from "@ant-design/icons";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import type { AccessPoint } from "../types/accessPoint";
import type { Client } from "../types/client";
import { useDeviceScope } from "../contexts/DeviceScopeContext";
import { attackLink, cloneAsRogueApLink, handshakesForApLink } from "../utils/deepLinks";
import { fetchDeviceInfoById, getHoppingStatus, setChannel, stopHopping } from "../services/apiService";
import { qk } from "../hooks/queries";

type Row = { _best_device_id?: number; _detected_by?: number[] };

/** Device that should act on a row: the scoped one, else the strongest sensor. */
export const useActingDevice = () => {
  const { deviceId, deviceName } = useDeviceScope();
  return (row: Row) => {
    const id = deviceId ?? row._best_device_id ?? row._detected_by?.[0];
    return { id, name: id !== undefined ? deviceName(id) : undefined };
  };
};

const copy = async (text: string, what: string) => {
  try {
    await navigator.clipboard.writeText(text);
    message.success(`${what} copied`);
  } catch {
    message.error("Couldn't copy (clipboard not available)");
  }
};

/**
 * Lock the device's monitor interface to the AP's channel (stopping hopping),
 * so it hears the AP's EAPOL exchanges, then open its handshakes.
 */
const useWatchForHandshakes = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  return (ap: AccessPoint, device: { id?: number; name?: string }) => {
    if (device.id === undefined || !ap.channel) return;
    const deviceId = device.id;
    Modal.confirm({
      title: `Watch ${ap.ssid || ap.bssid} for handshakes?`,
      content: `${device.name} will stay on channel ${ap.channel} so it hears this AP's clients connect. Channel hopping stops on that device until you start it again.`,
      okText: `Lock to channel ${ap.channel}`,
      onOk: async () => {
        try {
          const info = await fetchDeviceInfoById(deviceId);
          const iface = info.interfaces?.find((i) => i.mode === "monitor")?.name;
          if (!iface) {
            message.error(`${device.name} has no interface in monitor mode`);
            return;
          }
          const hopping = await getHoppingStatus(deviceId).catch(() => null);
          if (hopping?.is_hopping) await stopHopping(iface, deviceId);
          await setChannel({
            channel: ap.channel,
            band: ap.channel > 14 ? "5GHz" : "2.4GHz",
            interface: iface,
            device_id: deviceId,
          });
          void queryClient.invalidateQueries({ queryKey: qk.device(deviceId) });
          message.success(`${device.name} locked to channel ${ap.channel}`);
          navigate(handshakesForApLink(ap.bssid));
        } catch (err) {
          message.error((err as Error).message || "Couldn't set the channel");
        }
      },
    });
  };
};

const MenuButton: React.FC<{ items: MenuProps["items"]; label: string }> = ({ items, label }) => (
  <div onClick={(e) => e.stopPropagation()}>
    <Dropdown trigger={["click"]} menu={{ items }} placement="bottomRight">
      <Button type="text" size="small" icon={<MoreOutlined />} aria-label={label} />
    </Dropdown>
  </div>
);

const confirmDelete = (what: string, targets: string, onOk: () => Promise<void> | void) =>
  Modal.confirm({
    title: `Delete ${what}?`,
    content: targets ? `From ${targets}.` : undefined,
    okText: "Delete",
    okButtonProps: { danger: true },
    onOk,
  });

export const ApActionsMenu: React.FC<{
  ap: AccessPoint;
  /** Devices a delete reaches (for the confirmation). */
  deleteTargets: string;
  onDelete: () => Promise<void> | void;
}> = ({ ap, deleteTargets, onDelete }) => {
  const navigate = useNavigate();
  const acting = useActingDevice()(ap);
  const watch = useWatchForHandshakes();
  const target = { bssid: ap.bssid, ssid: ap.ssid, channel: ap.channel, security: ap.security };
  const on = acting.name ? ` on ${acting.name}` : "";
  const name = ap.ssid || ap.bssid;

  const items: MenuProps["items"] = [
    { key: "view", icon: <EyeOutlined />, label: "View details", onClick: () => navigate(`/access-points/${encodeURIComponent(ap.bssid)}`) },
    { type: "divider" },
    {
      key: "deauth",
      icon: <ThunderboltOutlined />,
      label: `Deauth clients…${on}`,
      disabled: acting.id === undefined,
      onClick: () => navigate(attackLink(target, { deviceId: acting.id })),
    },
    {
      key: "clone",
      icon: <WifiOutlined />,
      label: `Clone as rogue AP…${on}`,
      disabled: acting.id === undefined,
      onClick: () => navigate(cloneAsRogueApLink(target, acting.id)),
    },
    {
      key: "watch",
      icon: <SafetyOutlined />,
      label: `Watch for handshakes${on}`,
      disabled: acting.id === undefined || !ap.channel,
      onClick: () => watch(ap, acting),
    },
    { type: "divider" },
    { key: "copy", icon: <CopyOutlined />, label: "Copy BSSID", onClick: () => copy(ap.bssid, "BSSID") },
    { type: "divider" },
    {
      key: "delete",
      icon: <DeleteOutlined />,
      label: "Delete…",
      danger: true,
      onClick: () => confirmDelete(`access point ${name}`, deleteTargets, onDelete),
    },
  ];
  return <MenuButton items={items} label={`Actions for ${name}`} />;
};

export const ClientActionsMenu: React.FC<{
  client: Client;
  deleteTargets: string;
  onDelete: () => Promise<void> | void;
}> = ({ client, deleteTargets, onDelete }) => {
  const navigate = useNavigate();
  const acting = useActingDevice()(client as Row);
  const ap = client.associated_aps?.[0];
  const on = acting.name ? ` on ${acting.name}` : "";

  const items: MenuProps["items"] = [
    { key: "view", icon: <EyeOutlined />, label: "View details", onClick: () => navigate(`/clients/${encodeURIComponent(client.client_mac)}`) },
    { type: "divider" },
    {
      key: "deauth",
      icon: <AimOutlined />,
      // Targets this one client on the AP it's associated with.
      label: ap ? `Deauth from its AP…${on}` : "Deauth (not associated with an AP)",
      disabled: !ap || acting.id === undefined,
      onClick: () => ap && navigate(attackLink({ bssid: ap }, { client: client.client_mac, deviceId: acting.id })),
    },
    { type: "divider" },
    { key: "copy", icon: <CopyOutlined />, label: "Copy MAC", onClick: () => copy(client.client_mac, "MAC") },
    { type: "divider" },
    {
      key: "delete",
      icon: <DeleteOutlined />,
      label: "Delete…",
      danger: true,
      onClick: () => confirmDelete(`client ${client.client_mac}`, deleteTargets, onDelete),
    },
  ];
  return <MenuButton items={items} label={`Actions for ${client.client_mac}`} />;
};
