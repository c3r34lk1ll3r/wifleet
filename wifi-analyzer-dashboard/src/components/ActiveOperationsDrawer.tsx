// [U3 / W3] Active operations across every device, opened from the header's
// attack badge: what's running (attacks, rogue AP, DHCP, packet captures),
// where, since when — and a Stop button, without leaving the current page.

import React, { useState } from "react";
import { Button, Drawer, Empty, Popconfirm, Space, Tag, Typography, message, theme } from "antd";
import { StopOutlined, ThunderboltOutlined } from "@ant-design/icons";
import { useNavigate } from "react-router-dom";
import { useGetIdentity } from "@refinedev/core";
import { useQueryClient } from "@tanstack/react-query";
import type { ActiveAttack } from "../types/attack";
import type { AuthUser } from "../services/authProvider";
import { stopAttackById, stopDhcpServer, stopManaAttack, stopTcpdump } from "../services/attackApi";
import { POLL, qk, useActiveAttacks } from "../hooks/queries";
import { markStoppedById } from "../utils/attackHistory";
import { RelativeTime } from "./RelativeTime";
import { DevicesTag } from "./DeviceScope";

const { Text } = Typography;

export const OPERATION_LABELS: Record<string, string> = {
  deauth: "Deauthentication",
  beacon_flood: "Beacon flood",
  auth_flood: "Auth flood",
  wps_bruteforce: "WPS brute force",
  jam: "Channel jamming",
  mana: "Rogue AP (MANA)",
  evil_twin: "Rogue AP (evil twin)",
  dhcp_server: "DHCP server",
  tcpdump_capture: "Packet capture",
};

/**
 * Stop one operation. Rogue AP, DHCP and packet capture have their own stop
 * routes, which also restore the interface / firewall state; the generic stop
 * only kills the process.
 */
export const stopOperation = (op: ActiveAttack) => {
  const iface = op.interface ?? undefined;
  switch (op.attack_type) {
    case "mana":
    case "evil_twin":
      return stopManaAttack(iface, op._device_id);
    case "dhcp_server":
      return iface ? stopDhcpServer(iface, op._device_id) : stopAttackById(op.id, op._device_id);
    case "tcpdump_capture":
      return iface ? stopTcpdump(iface, op._device_id) : stopAttackById(op.id, op._device_id);
    default:
      return stopAttackById(op.id, op._device_id);
  }
};

export const ActiveOperationsDrawer: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: user } = useGetIdentity<AuthUser>();
  // Poll faster while the drawer is open (the header's badge polls at 15 s).
  const { data: ops = [], isFetching } = useActiveAttacks({ poll: open ? POLL.activeAttacks : undefined });
  const [stopping, setStopping] = useState<string | null>(null);
  const { token } = theme.useToken();

  const stop = async (op: ActiveAttack) => {
    setStopping(op.id);
    try {
      const res = await stopOperation(op);
      if (res && (res as { success?: boolean }).success === false) {
        message.error((res as { message?: string }).message || "Failed to stop");
        return;
      }
      message.success(`${OPERATION_LABELS[op.attack_type] ?? op.attack_type} stopped`);
      markStoppedById(user?.id, op.id, new Date().toISOString());
      await queryClient.invalidateQueries({ queryKey: qk.activeAttacks });
    } catch (e) {
      message.error((e as Error).message || "Failed to stop");
    } finally {
      setStopping(null);
    }
  };

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={
        <Space>
          <ThunderboltOutlined />
          Active operations
          <Tag color={ops.length > 0 ? "error" : "default"}>{ops.length}</Tag>
        </Space>
      }
      size={440}
      styles={{ wrapper: { maxWidth: "100vw" } }}
      extra={
        <Button
          size="small"
          onClick={() => {
            onClose();
            navigate("/offensive-tools");
          }}
        >
          Open Offensive Tools
        </Button>
      }
    >
      {ops.length === 0 ? (
        <Empty description={isFetching ? "Checking devices…" : "Nothing is running on any device."} />
      ) : (
        // Plain markup: antd 6 deprecates List.
        <div role="list" aria-label="Running operations">
          {ops.map((op, i) => {
            const label = OPERATION_LABELS[op.attack_type] ?? op.attack_type;
            return (
              <div
                key={`${op._device_id ?? "?"}-${op.id}`}
                role="listitem"
                style={{
                  display: "flex",
                  gap: 12,
                  alignItems: "flex-start",
                  padding: "12px 0",
                  borderTop: i > 0 ? `1px solid ${token.colorBorderSecondary}` : undefined,
                }}
              >
                <Space orientation="vertical" size={2} style={{ flex: 1, minWidth: 0 }}>
                  <Text strong>{label}</Text>
                  <Space size={4} wrap>
                    <DevicesTag ids={op._device_id !== undefined ? [op._device_id] : []} />
                    {op.interface && <Text code>{op.interface}</Text>}
                  </Space>
                  {op.target && <Text type="secondary">Target: {op.target}</Text>}
                  <Text type="secondary">
                    Started <RelativeTime value={op.started_at} />
                  </Text>
                </Space>
                <Popconfirm
                  title={`Stop ${label}?`}
                  description={op._device_name ? `On ${op._device_name}.` : undefined}
                  onConfirm={() => stop(op)}
                  okText="Stop"
                  okButtonProps={{ danger: true }}
                >
                  <Button
                    size="small"
                    danger
                    icon={<StopOutlined />}
                    loading={stopping === op.id}
                    aria-label={`Stop ${label}${op._device_name ? ` on ${op._device_name}` : ""}`}
                  >
                    Stop
                  </Button>
                </Popconfirm>
              </div>
            );
          })}
        </div>
      )}
    </Drawer>
  );
};
