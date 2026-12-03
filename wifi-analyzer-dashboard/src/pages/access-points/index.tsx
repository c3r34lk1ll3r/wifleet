import React, { useState, useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import {
  Typography,
  message,
  Button,
  Space,
  Tag,
  Popconfirm,
} from "antd";
import {
  ReloadOutlined,
  WifiOutlined,
  LockOutlined,
  UnlockOutlined,
  EyeInvisibleOutlined,
  DeleteOutlined,
  ClearOutlined
} from "@ant-design/icons";
import { deleteAccessPoint, deleteAllAccessPoints, bulkDeleteAccessPoints } from "../../services/apiService";
import { AccessPoint } from "../../types/accessPoint";
import { NO_APS, useAccessPoints, useQueryErrorToast } from "../../hooks/queries";
import { signalColumn } from "../../utils/tableColumns";
import { RelativeTime } from "../../components/RelativeTime";
import { useDeviceScope } from "../../contexts/DeviceScopeContext";
import { DevicesTag, groupByDevice, rowDevices, runOnDevices, useScopeTargets } from "../../components/DeviceScope";
import { useSemanticColors } from "../../theme/semantic";
import { PageContainer, PageHeader } from "../../components/layout/PageContainer";
import { ApActionsMenu } from "../../components/EntityActions";
import { BandTag, MacCell } from "../../components/cells";
import { DataTable, type ChipFilter } from "../../components/DataTable";
import { BAND_LABEL, bandOf, type Band } from "../../utils/formatters";
import { SECURITY_LEVELS, classifySecurity } from "../../theme/semantic";
import { offlineEmptyText, useScopeHealth } from "../../components/DeviceHealth";

const { Text } = Typography;

export const AccessPointsPage: React.FC = () => {
  const sc = useSemanticColors();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [selectedRowKeys, setSelectedRowKeys] = useState<React.Key[]>([]);
  // [U1] Global device scope (header): one device, or all of them merged.
  const { deviceId: selectedDeviceId, loading: devicesLoading } = useDeviceScope();
  // [T4] Deletes name their target devices; in "All" they reach every device.
  const targets = useScopeTargets();

  // [F5] Shared query: refreshed by new_access_point events from this device
  // (WebSocketContext invalidates it), by Refresh, and after deletes.
  const apsQuery = useAccessPoints(selectedDeviceId, { enabled: !devicesLoading });
  // [T2] A new scope or a Refresh click shows every current row (no "+N new").
  const [refreshNonce, setRefreshNonce] = useState(0);
  const scopeKey = selectedDeviceId ?? "all";
  const accessPoints = apsQuery.data ?? NO_APS;
  useQueryErrorToast(apsQuery, "Failed to load access points");
  // Deletes change the 'all' scope (and the dashboard) too: invalidate every scope.
  const loadAccessPoints = () => void queryClient.invalidateQueries({ queryKey: ["aps"] });

  // [T1] Filter chips (synced to the URL by DataTable). Channels come from
  // the data, so only channels that have APs are offered.
  const filters = useMemo<ChipFilter<AccessPoint>[]>(() => {
    const bands = (["2.4", "5", "6"] as Band[]).filter((b) => accessPoints.some((ap) => bandOf(ap.frequency) === b));
    const channels = [...new Set(accessPoints.map((ap) => ap.channel))].filter((c) => c > 0).sort((a, b) => a - b);
    return [
      { key: "band", label: "Band", options: bands.map((b) => ({ value: b, label: BAND_LABEL[b] })), match: (ap, v) => bandOf(ap.frequency) === v },
      {
        key: "security",
        label: "Security",
        options: SECURITY_LEVELS.filter((l) => accessPoints.some((ap) => classifySecurity(ap.security) === l)).map((l) => ({ value: l, label: l })),
        match: (ap, v) => classifySecurity(ap.security) === v,
      },
      { key: "channel", label: "Channel", options: channels.map((c) => ({ value: String(c), label: String(c) })), match: (ap, v) => String(ap.channel) === v },
    ];
  }, [accessPoints]);

  // Report per-device failures by name instead of a blanket success.
  const report = (failed: number[], ok: string, fail: string) => {
    if (failed.length === 0) message.success(ok);
    else message.warning(`${fail} on: ${failed.map(targets.deviceName).join(", ")}`);
  };

  const handleDeleteAp = async (record: AccessPoint) => {
    const failed = await runOnDevices(targets.rowTargets(record), (id) => deleteAccessPoint(record.bssid, id));
    report(failed, "Access point deleted", "Access point not deleted");
    loadAccessPoints();
  };

  const handleDeleteAll = async () => {
    const failed = await runOnDevices(targets.targetIds, (id) => deleteAllAccessPoints(id));
    report(failed, "All access points deleted", "Access points not deleted");
    setSelectedRowKeys([]);
    loadAccessPoints();
  };

  const handleBulkDelete = async () => {
    const selected = new Set(selectedRowKeys);
    const byDevice = groupByDevice(accessPoints.filter((ap) => selected.has(ap.bssid)), targets.rowTargets);
    const failed = await runOnDevices([...byDevice.keys()], (id) =>
      bulkDeleteAccessPoints(byDevice.get(id)!.map((ap) => ap.bssid), id),
    );
    report(failed, `Deleted ${selectedRowKeys.length} access points`, "Selected access points not deleted");
    setSelectedRowKeys([]);
    loadAccessPoints();
  };

  const getSecurityIcon = (security: string) => {
    const lowerSec = security.toLowerCase();
    if (lowerSec.includes("open") || lowerSec.includes("none")) {
      return <UnlockOutlined style={{ color: sc.tone("critical") }} />;
    }
    return <LockOutlined style={{ color: sc.tone("good") }} />;
  };

  const columns = [
    {
      title: "SSID",
      dataIndex: "ssid",
      key: "ssid",
      width: 240,
      render: (text: string, record: AccessPoint) => (
        <Space size={6} wrap>
          <WifiOutlined />
          {text ? (
            <Text strong ellipsis={{ tooltip: text }} style={{ maxWidth: 170 }}>{text}</Text>
          ) : (
            <Text type="secondary" italic>Hidden Network</Text>
          )}
          {record.ssid_hidden && (
            <Tag color="orange" icon={<EyeInvisibleOutlined />}>Hidden</Tag>
          )}
          {record.ssid_discovered_via && (
            <Tag color="cyan" style={{ fontSize: 10 }}>via {record.ssid_discovered_via}</Tag>
          )}
        </Space>
      ),
      sorter: (a: AccessPoint, b: AccessPoint) => a.ssid.localeCompare(b.ssid),
    },
    {
      // [T3] BSSID with copy button and vendor (OUI) underneath.
      title: "BSSID",
      dataIndex: "bssid",
      key: "bssid",
      width: 200,
      render: (bssid: string) => <MacCell mac={bssid} />,
    },
    {
      title: "Band",
      dataIndex: "frequency",
      key: "band",
      width: 100,
      render: (freq: number) => <BandTag mhz={freq} />,
      sorter: (a: AccessPoint, b: AccessPoint) => a.frequency - b.frequency,
    },
    {
      title: "Channel",
      dataIndex: "channel",
      key: "channel",
      render: (channel: number) => <Tag color="blue">{channel}</Tag>,
      sorter: (a: AccessPoint, b: AccessPoint) => a.channel - b.channel,
    },
    signalColumn<AccessPoint>("Signal Strength"),
    {
      title: "Security",
      dataIndex: "security",
      key: "security",
      render: (security: string) => (
        <Space>
          {getSecurityIcon(security)}
          {security}
        </Space>
      ),
    },
    {
      title: "Bandwidth",
      dataIndex: "bandwidth",
      key: "bandwidth",
    },
    {
      title: "Last Time",
      dataIndex: "last_seen",
      key: "last_seen",
      render: (lastSeen: string) => <RelativeTime value={lastSeen} />,
      sorter: (a: AccessPoint, b: AccessPoint) => {
        if (!a.last_seen) return 1;
        if (!b.last_seen) return -1;
        return new Date(a.last_seen).getTime() - new Date(b.last_seen).getTime();
      },
    },
    // [U1] Which sensors saw the AP — only meaningful when merging devices.
    ...(targets.all
      ? [{
          title: "Devices",
          key: "devices",
          render: (_: unknown, record: AccessPoint) => <DevicesTag ids={rowDevices(record)} />,
        }]
      : []),
    // [W1] Row actions at the end, in a ⋯ menu: details, deauth, clone as rogue
    // AP, watch for handshakes, copy, delete (on the scoped / best device).
    {
      title: <span className="sr-only">Actions</span>,
      key: "actions",
      width: 48,
      fixed: "right" as const,
      render: (_: unknown, record: AccessPoint) => (
        <ApActionsMenu
          ap={record}
          deleteTargets={targets.rowTargets(record).map(targets.deviceName).join(", ")}
          onDelete={() => handleDeleteAp(record)}
        />
      ),
    },
  ];

  const rowSelection = {
    selectedRowKeys,
    onChange: (keys: React.Key[]) => setSelectedRowKeys(keys),
  };

  // [U2] Say why the table is empty: offline device(s), a filter, or nothing yet.
  const health = useScopeHealth();
  const emptyText =
    offlineEmptyText(health, "access points") ??
    "No access points captured yet. Start a scan on a device to discover networks.";

  return (
    <PageContainer>
      <PageHeader
        icon={<WifiOutlined />}
        title="Access Points Detected"
        subtitle={`${accessPoints.length} access point${accessPoints.length !== 1 ? "s" : ""} found`}
        extra={<>
              <Popconfirm
                title={`Delete all access points on ${targets.label}?`}
                description={targets.all
                  ? "Removes every access point each device has recorded. This cannot be undone."
                  : `Removes every access point ${targets.label} has recorded. Other devices are not affected. This cannot be undone.`}
                onConfirm={handleDeleteAll}
                okText="Delete All"
                okButtonProps={{ danger: true }}
              >
                <Button
                  icon={<ClearOutlined />}
                  danger
                  disabled={accessPoints.length === 0 || targets.targetIds.length === 0}
                >
                  Delete All
                </Button>
              </Popconfirm>
              <Button
                type="primary"
                icon={<ReloadOutlined />}
                onClick={() => { setRefreshNonce((n) => n + 1); void apsQuery.refetch(); }}
                loading={apsQuery.isFetching}
              >
                Refresh
              </Button>
        </>}
      >
        <DataTable<AccessPoint>
          id="access-points"
          noun="access points"
          rows={accessPoints}
          rowKey="bssid"
          columns={columns}
          loading={apsQuery.isPending}
          live
          liveResetKey={`${scopeKey}:${refreshNonce}`}
          emptyText={emptyText}
          search={{
            placeholder: "Search SSID or BSSID",
            text: (ap) => `${ap.ssid} ${ap.bssid}${ap.ssid_hidden ? " hidden network" : ""}`,
          }}
          filters={filters}
          exportRow={(ap) => ({
            ssid: ap.ssid,
            bssid: ap.bssid,
            channel: ap.channel,
            frequency_mhz: ap.frequency,
            band: bandOf(ap.frequency),
            signal_dbm: ap.signal_strength,
            security: ap.security,
            bandwidth: ap.bandwidth,
            hidden: !!ap.ssid_hidden,
            last_seen: ap.last_seen,
            devices: rowDevices(ap).map(targets.deviceName),
          })}
          mobileRow={(ap) => ({
            title: ap.ssid || <Text type="secondary" italic>Hidden network</Text>,
            subtitle: <Text code style={{ fontSize: 12 }}>{ap.bssid}</Text>,
            tags: <>
              <BandTag mhz={ap.frequency} />
              <Tag style={{ margin: 0 }}>ch {ap.channel}</Tag>
              <Tag style={{ margin: 0 }} icon={classifySecurity(ap.security) === "Open" ? <UnlockOutlined /> : <LockOutlined />}>{ap.security}</Tag>
              {targets.all && <DevicesTag ids={rowDevices(ap)} />}
            </>,
            signal: ap.signal_strength,
            actions: (
              <ApActionsMenu
                ap={ap}
                deleteTargets={targets.rowTargets(ap).map(targets.deviceName).join(", ")}
                onDelete={() => handleDeleteAp(ap)}
              />
            ),
            onClick: () => navigate(`/access-points/${encodeURIComponent(ap.bssid)}`),
          })}
          rowSelection={rowSelection}
          onRow={(record) => ({
            onClick: () => navigate(`/access-points/${encodeURIComponent(record.bssid)}`),
            style: { cursor: "pointer" },
          })}
          scrollX={1280}
          toolbar={selectedRowKeys.length > 0 && (
            <Popconfirm
              title={`Delete ${selectedRowKeys.length} selected access points from ${targets.all ? "every device that saw them" : targets.label}?`}
              onConfirm={handleBulkDelete}
              okText="Delete"
              okButtonProps={{ danger: true }}
            >
              <Button icon={<DeleteOutlined />} danger>
                Delete selected ({selectedRowKeys.length})
              </Button>
            </Popconfirm>
          )}
        />
      </PageHeader>
    </PageContainer>
  );
};
