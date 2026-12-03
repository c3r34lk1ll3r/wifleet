import React, { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { Empty, Space, Tabs, Tag, Typography, Button, theme } from "antd";
import {
  WifiOutlined,
  SafetyOutlined,
  UserOutlined,
  DeleteOutlined,
  CheckOutlined,
} from "@ant-design/icons";
import { useWebSocket } from "../contexts/WebSocketContext";
import { LoggedNotification, NotificationCategory } from "../utils/notificationLog";
import { RelativeTime } from "./RelativeTime";
import { useSemanticColors } from "../theme/semantic";

const { Text } = Typography;

interface Props {
  onNavigate?: () => void;
}

const CATEGORY_LABEL: Record<NotificationCategory, string> = {
  access_point: "Access Points",
  handshake: "Handshakes",
  rogue_client: "Rogue Clients",
  other: "Other",
};

// [F2] Category icons in theme colours. A captured handshake is a success for
// the operator; a client joining the rogue AP is the alert-worthy event.
const CategoryIcon: React.FC<{ category: NotificationCategory }> = ({ category }) => {
  const sc = useSemanticColors();
  switch (category) {
    case "access_point": return <WifiOutlined style={{ color: sc.tone("neutral") }} />;
    case "handshake": return <SafetyOutlined style={{ color: sc.tone("good") }} />;
    case "rogue_client": return <UserOutlined style={{ color: sc.tone("critical") }} />;
    default: return <WifiOutlined />;
  }
};

const routeFor = (n: LoggedNotification): string | null => {
  switch (n.category) {
    case "access_point": {
      const bssid = n.detail?.["bssid"];
      return typeof bssid === "string" ? `/access-points/${encodeURIComponent(bssid)}` : "/access-points";
    }
    case "handshake":
      return "/handshakes";
    case "rogue_client":
      return "/rogue-ap";
    default:
      return null;
  }
};

// [M1] Plain list markup (antd's List is deprecated). Each row is a button,
// so the list is reachable from the keyboard (List.Item was a clickable <li>).
// Buttons hold phrasing content only, hence spans throughout.
const Row: React.FC<{ item: LoggedNotification; last: boolean; onClick: () => void }> = ({ item, last, onClick }) => {
  const { token } = theme.useToken();
  return (
    <li style={{ borderBottom: last ? undefined : `1px solid ${token.colorSplit}` }}>
      <button
        type="button"
        onClick={onClick}
        style={{
          display: "flex",
          gap: 12,
          width: "100%",
          padding: "8px 12px",
          border: 0,
          textAlign: "left",
          font: "inherit",
          color: "inherit",
          cursor: "pointer",
          background: item.read ? "transparent" : token.colorPrimaryBg,
        }}
      >
        <span style={{ flex: "none", paddingTop: 2 }}>
          <CategoryIcon category={item.category} />
        </span>
        <span style={{ display: "block", minWidth: 0, flex: 1 }}>
          <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <span>{item.title}</span>
            {item.deviceName && <Tag color="blue">{item.deviceName}</Tag>}
            {!item.read && <Tag color="gold">New</Tag>}
          </span>
          <span style={{ display: "block", fontSize: 12, color: token.colorTextSecondary }}>{item.summary}</span>
          <Text type="secondary" style={{ fontSize: 11 }}>
            <RelativeTime value={item.timestamp} muted />
          </Text>
        </span>
      </button>
    </li>
  );
};

export const NotificationCenter: React.FC<Props> = ({ onNavigate }) => {
  const navigate = useNavigate();
  const { notifications, markAllNotificationsRead, clearAllNotifications } = useWebSocket();

  const grouped = useMemo(() => {
    const g: Record<NotificationCategory, LoggedNotification[]> = {
      access_point: [],
      handshake: [],
      rogue_client: [],
      other: [],
    };
    for (const n of notifications) g[n.category].push(n);
    return g;
  }, [notifications]);

  const unreadByCat = useMemo(() => {
    const c: Record<NotificationCategory, number> = {
      access_point: 0,
      handshake: 0,
      rogue_client: 0,
      other: 0,
    };
    for (const n of notifications) if (!n.read) c[n.category] += 1;
    return c;
  }, [notifications]);

  const go = (n: LoggedNotification) => {
    const r = routeFor(n);
    if (r) {
      navigate(r);
      onNavigate?.();
    }
  };

  const renderList = (items: LoggedNotification[]) => {
    if (items.length === 0) {
      return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No notifications" />;
    }
    return (
      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {items.map((item, i) => (
          <Row key={item.id} item={item} last={i === items.length - 1} onClick={() => go(item)} />
        ))}
      </ul>
    );
  };

  const tabLabel = (label: string, unread: number) =>
    unread > 0 ? (
      <Space size={6}>
        <span>{label}</span>
        <Tag color="red" style={{ marginInlineEnd: 0 }}>{unread}</Tag>
      </Space>
    ) : (
      <span>{label}</span>
    );

  const totalUnread = Object.values(unreadByCat).reduce((a, b) => a + b, 0);

  return (
    <div style={{ width: 420, maxWidth: "90vw" }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          padding: "4px 0 8px",
        }}
      >
        <Text strong>Notifications</Text>
        <Space size={4}>
          <Button
            size="small"
            type="text"
            icon={<CheckOutlined />}
            onClick={markAllNotificationsRead}
            disabled={totalUnread === 0}
          >
            Mark all read
          </Button>
          <Button
            size="small"
            type="text"
            icon={<DeleteOutlined />}
            onClick={clearAllNotifications}
            disabled={notifications.length === 0}
          >
            Clear
          </Button>
        </Space>
      </div>
      <Tabs
        size="small"
        items={[
          {
            key: "all",
            label: tabLabel("All", totalUnread),
            children: renderList(notifications),
          },
          {
            key: "access_point",
            label: tabLabel(CATEGORY_LABEL.access_point, unreadByCat.access_point),
            children: renderList(grouped.access_point),
          },
          {
            key: "handshake",
            label: tabLabel(CATEGORY_LABEL.handshake, unreadByCat.handshake),
            children: renderList(grouped.handshake),
          },
          {
            key: "rogue_client",
            label: tabLabel(CATEGORY_LABEL.rogue_client, unreadByCat.rogue_client),
            children: renderList(grouped.rogue_client),
          },
        ]}
      />
    </div>
  );
};
