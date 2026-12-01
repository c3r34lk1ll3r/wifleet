import { getErrorMessage } from "../../utils/errors";
import React, { useEffect, useState, useCallback } from "react";
import {
  Card, Table, Button, Space, Typography, Tag, Popconfirm, message, Empty, Tooltip,
} from "antd";
import {
  FileTextOutlined, FilePdfOutlined, DeleteOutlined, ReloadOutlined, PlusOutlined,
} from "@ant-design/icons";
import {
  listReports, deleteReport, downloadReport, ReportRecord,
} from "../../services/reportApi";
import { GenerateReportModal } from "./GenerateReportModal";
import { RelativeTime } from "../../components/RelativeTime";

const { Title, Text } = Typography;

export const ReportsPage: React.FC = () => {
  const [reports, setReports] = useState<ReportRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const data = await listReports();
      setReports(data);
    } catch (e: unknown) {
      message.error(`Failed to load reports: ${getErrorMessage(e)}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void reload(); }, [reload]);

  const handleDelete = async (id: number) => {
    try {
      await deleteReport(id);
      message.success("Report deleted");
      await reload();
    } catch (e: unknown) {
      message.error(`Delete failed: ${getErrorMessage(e)}`);
    }
  };

  const handleDownload = async (r: ReportRecord, format: "pdf" | "html") => {
    const safe = r.title.replace(/[^a-zA-Z0-9_-]+/g, "_").substring(0, 80) || "report";
    try {
      await downloadReport(r.id, format, `${safe}-${r.id}.${format}`);
    } catch (e: unknown) {
      message.error(`Download failed: ${getErrorMessage(e)}`);
    }
  };

  const columns = [
    {
      title: "Title",
      dataIndex: "title",
      render: (title: string, r: ReportRecord) => (
        <Space orientation="vertical" size={0}>
          <Text strong>{title}</Text>
          {r.operator && <Text type="secondary" style={{ fontSize: 12 }}>by {r.operator}</Text>}
        </Space>
      ),
    },
    {
      title: "Generated",
      dataIndex: "created_at",
      width: 160,
      render: (ts: string) => <RelativeTime value={ts} />,
    },
    {
      title: "Window",
      width: 240,
      render: (_: unknown, r: ReportRecord) => {
        if (!r.time_from && !r.time_to) return <Text type="secondary">all retained</Text>;
        const fmt = (s: string | null) => (s ? new Date(s).toLocaleString() : "—");
        return <Text style={{ fontSize: 12 }}>{fmt(r.time_from)} → {fmt(r.time_to)}</Text>;
      },
    },
    {
      title: "Sensors",
      width: 120,
      render: (_: unknown, r: ReportRecord) =>
        r.device_ids.length === 0
          ? <Tag>all</Tag>
          : <Text>{r.device_ids.length}</Text>,
    },
    {
      title: "Highlights",
      render: (_: unknown, r: ReportRecord) => {
        const s = r.summary ?? {} as ReportRecord["summary"];
        const tags: React.ReactNode[] = [];
        if (s.ap_count) tags.push(<Tag key="ap" color="blue">{s.ap_count} APs</Tag>);
        if (s.client_count) tags.push(<Tag key="cl" color="cyan">{s.client_count} clients</Tag>);
        if (s.handshake_count) tags.push(<Tag key="hs" color="orange">{s.handshake_count} handshakes</Tag>);
        if (s.active_alerts) tags.push(<Tag key="al" color="red">{s.active_alerts} alerts</Tag>);
        if (s.open_aps) tags.push(<Tag key="op" color="volcano">{s.open_aps} open</Tag>);
        if (s.wep_aps) tags.push(<Tag key="we" color="red">{s.wep_aps} WEP</Tag>);
        return tags.length > 0 ? <Space wrap size={[4, 4]}>{tags}</Space> : <Text type="secondary">—</Text>;
      },
    },
    {
      title: "Actions",
      width: 220,
      render: (_: unknown, r: ReportRecord) => (
        <Space>
          <Tooltip title={r.formats.pdf ? "Download PDF" : "PDF not available"}>
            <Button
              size="small"
              icon={<FilePdfOutlined />}
              disabled={!r.formats.pdf}
              onClick={() => handleDownload(r, "pdf")}
            >
              PDF
            </Button>
          </Tooltip>
          <Tooltip title={r.formats.html ? "Download HTML" : "HTML not available"}>
            <Button
              size="small"
              icon={<FileTextOutlined />}
              disabled={!r.formats.html}
              onClick={() => handleDownload(r, "html")}
            >
              HTML
            </Button>
          </Tooltip>
          <Popconfirm title="Delete this report?" onConfirm={() => handleDelete(r.id)} okText="Delete" okButtonProps={{ danger: true }}>
            <Tooltip title="Delete">
              <Button size="small" danger icon={<DeleteOutlined />} aria-label="Delete report" />
            </Tooltip>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <div style={{ padding: 24 }}>
      <Space orientation="vertical" size="large" style={{ width: "100%" }}>
        <Card>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
            <div style={{ minWidth: 0, flex: "1 1 240px" }}>
              <Title level={2} style={{ margin: 0 }}>
                <FileTextOutlined /> Pen-Test Reports
              </Title>
              <Text type="secondary">Generate and download wireless penetration-test reports</Text>
            </div>
            <Space>
              <Button icon={<ReloadOutlined />} onClick={() => reload()} loading={loading}>Refresh</Button>
              <Button type="primary" icon={<PlusOutlined />} onClick={() => setModalOpen(true)}>
                Generate Report
              </Button>
            </Space>
          </div>
        </Card>

        <Card>
          <Table
            rowKey="id"
            dataSource={reports}
            columns={columns}
            loading={loading}
            pagination={{ pageSize: 20, hideOnSinglePage: true }}
            locale={{ emptyText: <Empty description="No reports yet — click Generate Report to create the first one." /> }}
          />
        </Card>

        <GenerateReportModal
          open={modalOpen}
          onClose={() => setModalOpen(false)}
          onCreated={() => { void reload(); }}
        />
      </Space>
    </div>
  );
};

export default ReportsPage;
