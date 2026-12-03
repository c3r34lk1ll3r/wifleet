// [F6] Shared page scaffolding.
//
// PageContainer — the page root. No padding of its own (the app shell's
//   .app-content already pads 24px, 12px on phones; pages used to add another
//   24px on top). Stacks its children with a consistent vertical gap.
//   [U2] Also renders the offline-device banner first (DeviceHealthBanner).
// PageHeader — the title card every page opens with: icon + title, subtitle,
//   actions that always wrap on narrow screens, an optional back link, and
//   optional extra content (stat rows, notices) inside the same card.

import React from "react";
import { Breadcrumb, Button, Card, Space, Typography } from "antd";
import { Link } from "react-router-dom";
import { ArrowLeftOutlined } from "@ant-design/icons";
import { DeviceHealthBanner } from "../DeviceHealth";

const { Title, Text } = Typography;

export const PageContainer: React.FC<{
  children: React.ReactNode;
  /** Cap the content width (e.g. reading-oriented detail pages). */
  maxWidth?: number;
  /** [U2] Show the offline-device banner above the page (default true). */
  health?: boolean;
}> = ({ children, maxWidth, health = true }) => (
  <div className="page-container" style={maxWidth ? { maxWidth } : undefined}>
    {health && <DeviceHealthBanner />}
    {children}
  </div>
);

export interface PageHeaderProps {
  title: React.ReactNode;
  icon?: React.ReactNode;
  subtitle?: React.ReactNode;
  /** Actions on the right (buttons, selectors). Wraps below the title when narrow. */
  extra?: React.ReactNode;
  /** Renders a "← label" link above the title. */
  back?: { label: string; onClick: () => void };
  /** [W5] Where this page sits (e.g. Access points › HomeNet › client); replaces `back`. */
  breadcrumb?: { title: React.ReactNode; to?: string }[];
  /** Extra content inside the header card, under the title row. */
  children?: React.ReactNode;
}

export const PageHeader: React.FC<PageHeaderProps> = ({ title, icon, subtitle, extra, back, breadcrumb, children }) => (
  <Card className="page-header">
    {breadcrumb ? (
      <Breadcrumb
        style={{ marginBottom: 8 }}
        items={breadcrumb.map((b) => ({ title: b.to ? <Link to={b.to}>{b.title}</Link> : b.title }))}
      />
    ) : back && (
      <Button
        type="link"
        icon={<ArrowLeftOutlined />}
        onClick={back.onClick}
        style={{ padding: 0, height: "auto", marginBottom: 8 }}
      >
        {back.label}
      </Button>
    )}
    <div className="page-header-row">
      <div className="page-header-title">
        <Title level={2} style={{ margin: 0 }}>
          {icon && <span className="page-header-icon">{icon}</span>}
          {title}
        </Title>
        {subtitle && (
          <div style={{ marginTop: 4 }}>
            {typeof subtitle === "string" ? <Text type="secondary">{subtitle}</Text> : subtitle}
          </div>
        )}
      </div>
      {extra && (
        <Space wrap className="page-header-extra">
          {extra}
        </Space>
      )}
    </div>
    {children && <div style={{ marginTop: 16 }}>{children}</div>}
  </Card>
);
