// [C5] WiFi-themed empty state with a clickable "Start a Rogue AP" link.
// Replaces the generic printer/fax illustration used by default <Empty/>.
import React from "react";
import { Card, Typography, Button, Space } from "antd";
import { WifiOutlined, RightOutlined } from "@ant-design/icons";

const { Title, Text } = Typography;

interface Props {
  title: string;
  description?: React.ReactNode;
  // Optional action — when provided, renders a link that jumps to the Config tab.
  onNavigateToConfig?: () => void;
  // Optional ghost skeleton (e.g. fake table header row) rendered below description.
  skeleton?: React.ReactNode;
}

export const RogueApEmptyState: React.FC<Props> = ({
  title, description, onNavigateToConfig, skeleton,
}) => (
  <Card>
    <div style={{ textAlign: 'center', padding: '32px 16px' }}>
      {/* Large themed glyph — not interactive, purely decorative */}
      <div style={{ fontSize: 64, color: '#bfbfbf', marginBottom: 12 }}>
        <WifiOutlined aria-hidden="true" />
      </div>
      <Title level={4} style={{ marginBottom: 4 }}>{title}</Title>
      {description && (
        <Text type="secondary" style={{ display: 'block', marginBottom: 16 }}>
          {description}
        </Text>
      )}
      {onNavigateToConfig && (
        <Space>
          <Button type="link" onClick={onNavigateToConfig}>
            Start a Rogue AP from the Configuration tab <RightOutlined />
          </Button>
        </Space>
      )}
      {skeleton && <div style={{ marginTop: 24, opacity: 0.35 }}>{skeleton}</div>}
    </div>
  </Card>
);
