// [M1] The Attacks page's panels (split out of index.tsx):
// - RunningStrip: sticky "Running now" list with Stop buttons;
// - AttackLauncher: attack list on the left, the chosen form on the right
//   (every form stays mounted so deep links can fill any of them);
// - AttackHistoryPanel: finished / failed attacks, collapsed.

import React from "react";
import { Link } from "react-router-dom";
import { Button, Card, Col, Collapse, Empty, Popconfirm, Row, Space, Table, Tag, Tooltip, Typography, theme } from "antd";
import { DeleteOutlined, HistoryOutlined, StopOutlined, ThunderboltOutlined } from "@ant-design/icons";
import { AttackInfo, type AttackType } from "../../types/attack";
import { OPERATION_LABELS } from "../../components/ActiveOperationsDrawer";
import { RelativeTime } from "../../components/RelativeTime";
import { useSemanticColors } from "../../theme/semantic";
import { ROGUE_AP_FAMILY, formatElapsed, type UnifiedRow } from "./history";

const { Text } = Typography;

const labelOf = (type: string) => AttackInfo[type as AttackType]?.name ?? OPERATION_LABELS[type] ?? type;

export interface StopProps {
  /** Attack id being stopped (spinner on its button). */
  stoppingId: string | null;
  onStop: (row: UnifiedRow) => void;
}

const TypeTag: React.FC<{ type: string }> = ({ type }) => (
  <Tag color="red" style={{ margin: 0 }}>{labelOf(type)}</Tag>
);

const Elapsed: React.FC<{ row: UnifiedRow }> = ({ row }) => <Text>{formatElapsed(row.startedAt, row.stoppedAt)}</Text>;

/** Stop for attacks; rogue-AP operations link to their own page. */
const RowAction: React.FC<{ row: UnifiedRow } & StopProps> = ({ row, stoppingId, onStop }) => {
  if (row.status !== "running") return null;
  if (ROGUE_AP_FAMILY.has(row.type)) {
    return (
      <Link to="/rogue-ap?from=offensive">
        <Button size="small">→ Rogue AP</Button>
      </Link>
    );
  }
  if (!row.attackId) return <Text type="secondary">—</Text>;
  return (
    <Button
      type="primary"
      danger
      icon={<StopOutlined />}
      size="small"
      loading={stoppingId === row.attackId}
      onClick={() => onStop(row)}
      aria-label={`Stop ${labelOf(row.type)}`}
    >
      Stop
    </Button>
  );
};

export const RunningStrip: React.FC<{ rows: UnifiedRow[] } & StopProps> = ({ rows, ...stop }) => {
  const sc = useSemanticColors();
  if (rows.length === 0) return null;
  return (
    <div style={{ position: "sticky", top: 0, zIndex: 10 }}>
      <Card
        size="small"
        title={
          <Space>
            <ThunderboltOutlined style={{ color: sc.tone("critical") }} />
            <Text strong>Running now</Text>
            <Tag color="red">{rows.length}</Tag>
          </Space>
        }
        // Never cover the form: at most 30% of the screen, scrolls beyond.
        styles={{ body: { padding: 0, maxHeight: "30vh", overflowY: "auto" } }}
      >
        {/* A wrapping list, not a table: stays usable on phones. */}
        <div role="list">
          {rows.map((r, i) => (
            <div
              key={r.rowKey}
              role="listitem"
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                gap: 8,
                padding: "6px 12px",
                borderTop: i > 0 ? `1px solid ${sc.token.colorBorderSecondary}` : undefined,
              }}
            >
              <TypeTag type={r.type} />
              <Text type="secondary" style={{ fontSize: 12, flex: "1 1 160px", minWidth: 0 }} ellipsis>
                {r.target ?? "—"}
              </Text>
              {r.deviceName && <Tag color="blue" style={{ margin: 0 }}>{r.deviceName}</Tag>}
              <Elapsed row={r} />
              <RowAction row={r} {...stop} />
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
};

export interface Launcher {
  key: "deauth" | "beacon_flood" | "auth_flood" | "jam" | "wps";
  icon: React.ReactNode;
  /** One line on what the attack does. */
  line: string;
  render: () => React.ReactNode;
}

export const AttackLauncher: React.FC<{
  launchers: Launcher[];
  active: string;
  onSelect: (key: string) => void;
  /** Monitor-mode interfaces on the device (every attack needs one). */
  monitorCount: number;
  deviceName?: string;
}> = ({ launchers, active, onSelect, monitorCount, deviceName }) => {
  const { token } = theme.useToken();
  const ready = monitorCount > 0;
  return (
    <Row gutter={[16, 16]} align="top">
      <Col xs={24} lg={7}>
        <Card size="small" title="Attacks" styles={{ body: { padding: 8 } }}>
          <div role="tablist" aria-label="Attack type" aria-orientation="vertical">
            {launchers.map((l) => {
              const selected = active === l.key;
              return (
                <button
                  key={l.key}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => onSelect(l.key)}
                  style={{
                    display: "block",
                    width: "100%",
                    textAlign: "left",
                    font: "inherit",
                    color: "inherit",
                    cursor: "pointer",
                    border: `1px solid ${selected ? token.colorPrimaryBorder : "transparent"}`,
                    background: selected ? token.colorPrimaryBg : "transparent",
                    borderRadius: token.borderRadius,
                    padding: "8px 10px",
                    marginBottom: 4,
                  }}
                >
                  <Space size={8} style={{ width: "100%", justifyContent: "space-between" }}>
                    <Space size={6}>{l.icon}<Text strong>{AttackInfo[l.key].name}</Text></Space>
                    <Tooltip
                      title={
                        ready
                          ? `${monitorCount} monitor-mode interface${monitorCount === 1 ? "" : "s"} on ${deviceName}`
                          : `Needs an interface in monitor mode; ${deviceName} has none`
                      }
                    >
                      <Tag color={ready ? "success" : "warning"} style={{ margin: 0 }}>monitor</Tag>
                    </Tooltip>
                  </Space>
                  <Text type="secondary" style={{ display: "block", fontSize: 12, marginTop: 2 }}>{l.line}</Text>
                </button>
              );
            })}
          </div>
        </Card>
      </Col>
      <Col xs={24} lg={17}>
        {/* Every form stays mounted (hidden when not selected) so deep links
            can fill any of them and switching keeps what was typed. */}
        {launchers.map((l) => (
          <div key={l.key} role="tabpanel" hidden={active !== l.key} aria-label={AttackInfo[l.key].name}>
            {l.render()}
          </div>
        ))}
      </Col>
    </Row>
  );
};

export const AttackHistoryPanel: React.FC<
  { rows: UnifiedRow[]; canClear: boolean; onClear: () => void } & StopProps
> = ({ rows, canClear, onClear, ...stop }) => {
  const STATUS_COLOR = { running: "processing", stopped: "default", failed: "error" } as const;
  const columns = [
    { title: "Type", dataIndex: "type", key: "type", render: (t: string) => <TypeTag type={t} /> },
    {
      title: "Status",
      dataIndex: "status",
      key: "status",
      render: (st: UnifiedRow["status"]) => <Tag color={STATUS_COLOR[st]}>{st.toUpperCase()}</Tag>,
    },
    {
      title: "Target",
      dataIndex: "target",
      key: "target",
      render: (target?: string) =>
        target ? <Text type="secondary" style={{ fontSize: 12 }}>{target}</Text> : <Text type="secondary">—</Text>,
    },
    {
      title: "Device",
      dataIndex: "deviceName",
      key: "deviceName",
      render: (name?: string) => (name ? <Tag color="blue">{name}</Tag> : <Text type="secondary">—</Text>),
    },
    { title: "Started", dataIndex: "startedAt", key: "startedAt", render: (t: string) => <RelativeTime value={t} /> },
    { title: "Duration", key: "duration", render: (_: unknown, r: UnifiedRow) => <Elapsed row={r} /> },
    { title: "Action", key: "action", render: (_: unknown, r: UnifiedRow) => <RowAction row={r} {...stop} /> },
  ];
  return (
    <Collapse
      items={[
        {
          key: "history",
          label: (
            <Space>
              <HistoryOutlined />
              <Text strong>Attack history</Text>
              <Tag>{rows.length}</Tag>
            </Space>
          ),
          extra: canClear ? (
            <span onClick={(e) => e.stopPropagation()}>
              <Popconfirm
                title="Clear attack history?"
                description="This only removes the local log — active attacks continue."
                onConfirm={onClear}
              >
                <Button size="small" icon={<DeleteOutlined />}>Clear</Button>
              </Popconfirm>
            </span>
          ) : undefined,
          children:
            rows.length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No finished attacks yet" />
            ) : (
              <Table
                size="small"
                rowKey="rowKey"
                dataSource={rows}
                pagination={{ pageSize: 10, showSizeChanger: false }}
                scroll={{ x: 720 }}
                columns={columns}
              />
            ),
        },
      ]}
    />
  );
};
