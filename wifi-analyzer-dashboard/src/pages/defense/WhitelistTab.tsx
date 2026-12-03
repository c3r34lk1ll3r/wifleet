import React, { useState, useEffect, useCallback } from "react";
import { isFormValidationError } from "../../utils/errors";
import { useGetIdentity } from "@refinedev/core";
import {
  Card,
  Typography,
  message,
  Button,
  Space,
  Tag,
  Row,
  Col,
  Table,
  InputNumber,
  Form,
  Input,
  Popconfirm,
  Collapse,
  Modal,
  Dropdown,
  Tooltip,
} from "antd";
import {
  ReloadOutlined,
  DeleteOutlined,
  PlusOutlined,
  ToolOutlined,
  WifiOutlined,
  SearchOutlined,
  EditOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import { AuthUser } from "../../services/authProvider";
import { AccessPoint } from "../../types/accessPoint";
import {
  getWhitelist,
  addWhitelistEntry,
  updateWhitelistEntry,
  deleteWhitelistEntry,
  WhitelistEntry,
  UpdateWhitelistEntry,
} from "../../services/rogueDetectionApi";

import { useSemanticColors } from "../../theme/semantic";
import { NO_APS, NO_DEVICES, useAccessPoints, useDevices } from "../../hooks/queries";

// [M1] Defense Config → Whitelist tab (split out of config.tsx): the known-good
// networks per device, quick-add from scanned APs, add / edit / remove.

const { Text } = Typography;

export const WhitelistTab: React.FC<{ onCountChange?: (n: number) => void }> = ({ onCountChange }) => {
  const sc = useSemanticColors();
  const { data: user } = useGetIdentity<AuthUser>();
  // [F5] Shared device list.
  const { data: allDevices = NO_DEVICES } = useDevices();

  // Whitelist
  const [whitelist, setWhitelist] = useState<(WhitelistEntry & { _device_id?: number; _device_name?: string })[]>([]);
  const [whitelistLoading, setWhitelistLoading] = useState(false);
  const [addForm] = Form.useForm();
  const [addingEntry, setAddingEntry] = useState(false);

  // Detected APs (for quick-add)
  // [F5] Shared fan-out AP list; live events keep it fresh.
  const apsQuery = useAccessPoints();
  const detectedAPs = apsQuery.data ?? NO_APS;
  const apsLoading = apsQuery.isFetching;
  const [apSearch, setApSearch] = useState("");
  const [quickAddNotes, setQuickAddNotes] = useState<Record<string, string>>({});

  // Edit whitelist modal
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<(WhitelistEntry & { _device_id?: number }) | null>(null);
  const [editForm] = Form.useForm();
  const [editingLoading, setEditingLoading] = useState(false);

  const loadWhitelist = useCallback(async () => {
    if (!user || allDevices.length === 0) return;
    setWhitelistLoading(true);
    try {
      const enabledDevices = allDevices.filter(d => d.enabled);
      const results = await Promise.allSettled(
        enabledDevices.map(async (device) => {
          const res = await getWhitelist(device.id);
          return (res.entries || []).map(e => ({
            ...e,
            _device_id: device.id,
            _device_name: device.name,
          }));
        })
      );
      const merged = results
        .filter((r): r is PromiseFulfilledResult<(WhitelistEntry & { _device_id: number; _device_name: string })[]> => r.status === "fulfilled")
        .flatMap(r => r.value);
      setWhitelist(merged);
    } catch (err) {
      message.error((err as Error).message || "Failed to load whitelist");
    } finally {
      setWhitelistLoading(false);
    }
  }, [user?.id, allDevices]);

  useEffect(() => { loadWhitelist(); }, [loadWhitelist]);
  useEffect(() => { onCountChange?.(whitelist.length); }, [whitelist.length, onCountChange]);

  // Whitelist actions

  const handleAddWhitelist = async (values: any, deviceId: number | undefined, scopeLabel: string) => {
    if (!user) return;
    setAddingEntry(true);
    try {
      const entry: any = { ssid: values.ssid };
      if (values.bssid) entry.bssid = values.bssid;
      if (values.security) entry.security = values.security;
      if (values.channel) entry.channel = values.channel;
      if (values.notes) entry.notes = values.notes;
      if (deviceId === undefined) {
        const enabledDevices = allDevices.filter(d => d.enabled);
        await Promise.all(enabledDevices.map(d => addWhitelistEntry(entry, d.id)));
      } else {
        await addWhitelistEntry(entry, deviceId);
      }
      message.success(`Whitelist entry added to ${scopeLabel}`);
      addForm.resetFields();
      loadWhitelist();
    } catch (err) {
      message.error((err as Error).message || "Failed to add entry");
    } finally {
      setAddingEntry(false);
    }
  };

  const handleEditWhitelist = (record: WhitelistEntry & { _device_id?: number }) => {
    setEditingEntry(record);
    editForm.setFieldsValue({
      bssid: record.bssid || "",
      security: record.security || "",
      channel: record.channel ?? undefined,
      notes: record.notes || "",
    });
    setEditModalOpen(true);
  };

  const handleEditSubmit = async () => {
    if (!user || !editingEntry) return;
    setEditingLoading(true);
    try {
      const values = await editForm.validateFields();
      const update: UpdateWhitelistEntry = {};
      if (values.bssid !== undefined) update.bssid = values.bssid || "";
      if (values.security !== undefined) update.security = values.security || "";
      update.channel = values.channel ?? null;
      if (values.notes !== undefined) update.notes = values.notes || "";
      await updateWhitelistEntry(editingEntry.id, update, editingEntry._device_id);
      message.success("Whitelist entry updated");
      setEditModalOpen(false);
      setEditingEntry(null);
      loadWhitelist();
    } catch (err) {
      if (isFormValidationError(err)) return; // form validation
      message.error((err as Error).message || "Failed to update entry");
    } finally {
      setEditingLoading(false);
    }
  };

  const handleQuickAdd = async (
    ap: AccessPoint,
    deviceId: number | undefined,
    scopeLabel: string,
  ) => {
    if (!user) return;
    try {
      const note = quickAddNotes[ap.bssid];
      const entry: any = {
        ssid: ap.ssid,
        bssid: ap.bssid,
        security: ap.security || undefined,
        channel: ap.channel || undefined,
        ...(note ? { notes: note } : {}),
      };
      if (deviceId === undefined) {
        const enabledDevices = allDevices.filter(d => d.enabled);
        await Promise.all(enabledDevices.map(d => addWhitelistEntry(entry, d.id)));
      } else {
        await addWhitelistEntry(entry, deviceId);
      }
      message.success(`"${ap.ssid || ap.bssid}" added to ${scopeLabel}`);
      setQuickAddNotes(prev => { const n = { ...prev }; delete n[ap.bssid]; return n; });
      loadWhitelist();
    } catch (err) {
      message.error((err as Error).message || "Failed to add entry");
    }
  };

  // Build the "Add to device…" menu items shared by quick-add rows and the manual form.
  const buildAddMenuItems = (
    onPick: (deviceId: number | undefined, scopeLabel: string) => void,
  ) => {
    const enabledDevices = allDevices.filter(d => d.enabled);
    const items: any[] = [];
    if (enabledDevices.length > 1) {
      items.push({
        key: "all",
        label: `All devices (${enabledDevices.length})`,
        onClick: () => onPick(undefined, `all ${enabledDevices.length} devices`),
      });
      items.push({ type: "divider" as const });
    }
    for (const d of enabledDevices) {
      items.push({
        key: String(d.id),
        label: d.name,
        onClick: () => onPick(d.id, d.name),
      });
    }
    return items;
  };

  // Filter detected APs: exclude already-whitelisted ones
  const whitelistedBSSIDs = new Set(whitelist.map(w => w.bssid?.toLowerCase()).filter(Boolean));
  const availableAPs = detectedAPs
    .filter(ap => !whitelistedBSSIDs.has(ap.bssid.toLowerCase()))
    .filter(ap => {
      if (!apSearch) return true;
      const lower = apSearch.toLowerCase();
      return ap.ssid.toLowerCase().includes(lower) ||
        ap.bssid.toLowerCase().includes(lower) ||
        (ap.security || "").toLowerCase().includes(lower);
    })
    .sort((a, b) => b.signal_strength - a.signal_strength);

  // Table columns

  // Group whitelist entries by (ssid, bssid). Each group aggregates the per-device
  // entries that share the same logical whitelist item.
  type WhitelistGroup = {
    key: string;
    ssid: string;
    bssid?: string;
    security?: string;
    channel?: number;
    notes?: string;
    added_at: string;
    entries: (WhitelistEntry & { _device_id?: number; _device_name?: string })[];
  };
  const groupedWhitelist: WhitelistGroup[] = (() => {
    const map = new Map<string, WhitelistGroup>();
    for (const w of whitelist) {
      const key = `${(w.ssid || "").toLowerCase()}|${(w.bssid || "").toLowerCase()}`;
      const existing = map.get(key);
      if (existing) {
        existing.entries.push(w);
        if (!existing.security && w.security) existing.security = w.security;
        if (existing.channel == null && w.channel != null) existing.channel = w.channel;
        if (!existing.notes && w.notes) existing.notes = w.notes;
        if (new Date(w.added_at) < new Date(existing.added_at)) existing.added_at = w.added_at;
      } else {
        map.set(key, {
          key,
          ssid: w.ssid,
          bssid: w.bssid,
          security: w.security,
          channel: w.channel,
          notes: w.notes,
          added_at: w.added_at,
          entries: [w],
        });
      }
    }
    return Array.from(map.values());
  })();

  const handleDeleteFromDevices = async (
    targets: (WhitelistEntry & { _device_id?: number; _device_name?: string })[],
  ) => {
    if (!user || targets.length === 0) return;
    try {
      await Promise.all(targets.map(e => deleteWhitelistEntry(e.id, e._device_id)));
      const first = targets[0];
      message.success(
        targets.length > 1
          ? `Entry removed from ${targets.length} devices`
          : first._device_name
          ? `Entry removed from ${first._device_name}`
          : "Entry removed",
      );
      loadWhitelist();
    } catch (err) {
      message.error((err as Error).message || "Failed to delete entry");
    }
  };

  const confirmDelete = (
    group: WhitelistGroup,
    targets: (WhitelistEntry & { _device_id?: number; _device_name?: string })[],
    scopeLabel: string,
  ) => {
    Modal.confirm({
      title: `Remove "${group.ssid}" from ${scopeLabel}?`,
      okText: "Remove",
      okButtonProps: { danger: true },
      onOk: () => handleDeleteFromDevices(targets),
    });
  };

  const whitelistColumns = [
    {
      title: "SSID",
      dataIndex: "ssid",
      key: "ssid",
      render: (ssid: string) => <Text strong>{ssid}</Text>,
    },
    {
      title: "BSSID",
      dataIndex: "bssid",
      key: "bssid",
      render: (bssid?: string) =>
        bssid ? <Text code>{bssid}</Text> : <Text type="secondary">Any</Text>,
    },
    {
      title: "Security",
      dataIndex: "security",
      key: "security",
      render: (sec?: string) => sec || <Text type="secondary">&mdash;</Text>,
    },
    {
      title: "Channel",
      dataIndex: "channel",
      key: "channel",
      width: 90,
      render: (ch?: number) =>
        ch ? <Tag color="blue">{ch}</Tag> : <Text type="secondary">&mdash;</Text>,
    },
    {
      title: "Notes",
      dataIndex: "notes",
      key: "notes",
      render: (notes?: string) => notes ? <Text type="secondary" style={{ fontSize: 12 }}>{notes}</Text> : <Text type="secondary">&mdash;</Text>,
    },
    {
      title: "Devices",
      key: "_devices",
      width: 200,
      render: (_: any, group: WhitelistGroup) => (
        <Space size={4} wrap>
          {group.entries.map(e => (
            <Tag key={`${e._device_id}-${e.id}`}>
              {e._device_name || `Device ${e._device_id}`}
            </Tag>
          ))}
        </Space>
      ),
    },
    {
      title: "Added",
      dataIndex: "added_at",
      key: "added_at",
      width: 145,
      render: (ts: string) => (
        <Text type="secondary" style={{ fontSize: 12 }}>
          {dayjs(ts).format("YYYY-MM-DD HH:mm")}
        </Text>
      ),
    },
    {
      title: "Action",
      key: "action",
      width: 110,
      render: (_: any, group: WhitelistGroup) => (
        <Space size={4}>
          <Tooltip title={group.entries.length > 1 ? "Edit on first device only" : "Edit"}>
            <Button
              size="small"
              icon={<EditOutlined />}
              aria-label="Edit whitelist entry"
              onClick={() => handleEditWhitelist(group.entries[0])}
            />
          </Tooltip>
          {group.entries.length > 1 ? (
            <Dropdown
              trigger={["click"]}
              menu={{
                items: [
                  {
                    key: "all",
                    danger: true,
                    label: `All devices (${group.entries.length})`,
                    onClick: () =>
                      confirmDelete(group, group.entries, `all ${group.entries.length} devices`),
                  },
                  { type: "divider" as const },
                  ...group.entries.map(e => ({
                    key: String(e._device_id ?? e.id),
                    danger: true,
                    label: e._device_name || `Device ${e._device_id}`,
                    onClick: () =>
                      confirmDelete(group, [e], e._device_name || `Device ${e._device_id}`),
                  })),
                ],
              }}
            >
              <Button
                size="small"
                danger
                icon={<DeleteOutlined />}
                title="Remove from…"
                aria-label="Remove whitelist entry from…"
              />
            </Dropdown>
          ) : (
            <Popconfirm
              title="Remove this whitelist entry?"
              onConfirm={() => handleDeleteFromDevices(group.entries)}
              okText="Remove"
              okButtonProps={{ danger: true }}
            >
              <Tooltip title="Remove">
                <Button size="small" danger icon={<DeleteOutlined />} aria-label="Remove whitelist entry" />
              </Tooltip>
            </Popconfirm>
          )}
        </Space>
      ),
    },
  ];

  return (
      <Space orientation="vertical" size="middle" style={{ width: "100%" }}>
        {/* Quick-add from detected APs */}
        <Card
          size="small"
          title={
            <Space>
              <WifiOutlined />
              <span>Quick Add from Detected APs ({availableAPs.length})</span>
            </Space>
          }
          extra={
            <Space>
              <Input
                placeholder="Filter..."
                prefix={<SearchOutlined />}
                size="small"
                value={apSearch}
                onChange={(e) => setApSearch(e.target.value)}
                allowClear
                style={{ width: 180 }}
              />
              <Tooltip title="Reload detected APs">
                <Button
                  icon={<ReloadOutlined />}
                  size="small"
                  aria-label="Reload detected access points"
                  onClick={() => void apsQuery.refetch()}
                  loading={apsLoading}
                />
              </Tooltip>
            </Space>
          }
        >
          {detectedAPs.length === 0 && !apsLoading ? (
            <div style={{ textAlign: "center", padding: "16px 0", color: sc.token.colorTextTertiary, fontSize: 13 }}>
              No detected access points available. Start a scan to discover nearby APs.
            </div>
          ) : availableAPs.length === 0 && detectedAPs.length > 0 ? (
            <div style={{ textAlign: "center", padding: "16px 0", color: sc.token.colorTextTertiary, fontSize: 13 }}>
              {apSearch ? "No matching APs found." : "All detected APs are already whitelisted."}
            </div>
          ) : (
            <div style={{ maxHeight: 320, overflowY: "auto" }}>
              {availableAPs.map((ap) => (
                <div
                  key={ap.bssid}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    padding: "8px 12px",
                    borderRadius: 6,
                    border: `1px solid ${sc.token.colorBorderSecondary}`,
                    marginBottom: 6,
                    background: sc.token.colorBgContainer,
                  }}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <Text strong style={{ fontSize: 13 }}>
                        {ap.ssid || <Text type="secondary" italic>Hidden</Text>}
                      </Text>
                      <Text code style={{ fontSize: 11 }}>{ap.bssid}</Text>
                    </div>
                    <div style={{ display: "flex", gap: 8, marginTop: 4, flexWrap: "wrap", alignItems: "center" }}>
                      {ap.security && (
                        <Tag style={{ fontSize: 10, margin: 0, lineHeight: "16px" }}>
                          {ap.security}
                        </Tag>
                      )}
                      <Tag color="blue" style={{ fontSize: 10, margin: 0, lineHeight: "16px" }}>
                        Ch {ap.channel}
                      </Tag>
                      <Text type="secondary" style={{ fontSize: 11 }}>
                        {ap.signal_strength} dBm
                      </Text>
                    </div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginLeft: 12, flexShrink: 0 }}>
                    <Input
                      size="small"
                      placeholder="Note (optional)"
                      value={quickAddNotes[ap.bssid] || ""}
                      onChange={(e) => setQuickAddNotes(prev => ({ ...prev, [ap.bssid]: e.target.value }))}
                      style={{ width: 150 }}
                    />
                    {allDevices.filter(d => d.enabled).length > 1 ? (
                      <Dropdown
                        trigger={["click"]}
                        menu={{
                          items: buildAddMenuItems((deviceId, scopeLabel) =>
                            handleQuickAdd(ap, deviceId, scopeLabel),
                          ),
                        }}
                      >
                        <Button
                          size="small"
                          type="primary"
                          ghost
                          icon={<PlusOutlined />}
                        >
                          Add to…
                        </Button>
                      </Dropdown>
                    ) : (
                      <Button
                        size="small"
                        type="primary"
                        ghost
                        icon={<PlusOutlined />}
                        onClick={() => {
                          const only = allDevices.find(d => d.enabled);
                          handleQuickAdd(ap, only?.id, only?.name || "device");
                        }}
                      >
                        Add
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        {/* Manual add form */}
        <Collapse
          size="small"
          items={[{
            key: "manual",
            label: (
              <Space>
                <ToolOutlined />
                <span>Add Manually</span>
                <Text type="secondary" style={{ fontSize: 12, fontWeight: 400 }}>
                  Enter AP details by hand
                </Text>
              </Space>
            ),
            children: (
              <Form form={addForm} layout="vertical">
                <Row gutter={16}>
                  <Col xs={24} md={8}>
                    <Form.Item
                      name="ssid"
                      label="SSID"
                      rules={[{ required: true, message: "SSID is required" }]}
                    >
                      <Input placeholder="HomeNetwork" />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={8}>
                    <Form.Item
                      name="bssid"
                      label="BSSID (optional)"
                      extra="Leave empty to allow any BSSID for this SSID"
                    >
                      <Input placeholder="AA:BB:CC:DD:EE:FF" />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={8}>
                    <Form.Item
                      name="security"
                      label="Security (optional)"
                      extra="Omit to skip downgrade check"
                    >
                      <Input placeholder="WPA2-PSK/CCMP" />
                    </Form.Item>
                  </Col>
                </Row>
                <Row gutter={16}>
                  <Col xs={24} md={8}>
                    <Form.Item
                      name="channel"
                      label="Channel (optional)"
                      extra="Omit to allow any channel"
                    >
                      <InputNumber
                        min={1}
                        max={165}
                        placeholder="6"
                        style={{ width: "100%" }}
                      />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={16}>
                    <Form.Item name="notes" label="Notes (optional)">
                      <Input placeholder="Living room router" />
                    </Form.Item>
                  </Col>
                </Row>
                {allDevices.filter(d => d.enabled).length > 1 ? (
                  <Dropdown
                    trigger={["click"]}
                    menu={{
                      items: buildAddMenuItems((deviceId, scopeLabel) => {
                        addForm
                          .validateFields()
                          .then(values => handleAddWhitelist(values, deviceId, scopeLabel))
                          .catch(() => {});
                      }),
                    }}
                  >
                    <Button
                      type="primary"
                      icon={<PlusOutlined />}
                      loading={addingEntry}
                    >
                      Add to Whitelist…
                    </Button>
                  </Dropdown>
                ) : (
                  <Button
                    type="primary"
                    icon={<PlusOutlined />}
                    loading={addingEntry}
                    onClick={() => {
                      const only = allDevices.find(d => d.enabled);
                      addForm
                        .validateFields()
                        .then(values => handleAddWhitelist(values, only?.id, only?.name || "device"))
                        .catch(() => {});
                    }}
                  >
                    Add to Whitelist
                  </Button>
                )}
              </Form>
            ),
          }]}
        />

        <Card
          size="small"
          title={`Whitelisted Access Points (${groupedWhitelist.length}${whitelist.length !== groupedWhitelist.length ? ` · ${whitelist.length} device entries` : ""})`}
          extra={
            <Button
              icon={<ReloadOutlined />}
              size="small"
              onClick={loadWhitelist}
              loading={whitelistLoading}
            >
              Refresh
            </Button>
          }
        >
          <Table
            dataSource={groupedWhitelist}
            columns={whitelistColumns}
            rowKey="key"
            loading={whitelistLoading}
            pagination={{ pageSize: 10 }}
            size="small"
            locale={{
              emptyText: "No whitelist entries yet. Add your legitimate APs above.",
            }}
          />
        </Card>

        <Modal
          title={editingEntry ? `Edit "${editingEntry.ssid}"` : "Edit Whitelist Entry"}
          open={editModalOpen}
          onOk={handleEditSubmit}
          onCancel={() => { setEditModalOpen(false); setEditingEntry(null); }}
          confirmLoading={editingLoading}
          okText="Save"
          destroyOnHidden
        >
          <Form form={editForm} layout="vertical" preserve={false}>
            <Form.Item label="SSID">
              <Input value={editingEntry?.ssid} disabled />
            </Form.Item>
            <Form.Item name="bssid" label="BSSID">
              <Input placeholder="Leave empty for any BSSID" />
            </Form.Item>
            <Form.Item name="security" label="Security">
              <Input placeholder="e.g. WPA2-PSK/CCMP" />
            </Form.Item>
            <Form.Item name="channel" label="Channel">
              <InputNumber min={1} max={196} placeholder="Any" style={{ width: "100%" }} />
            </Form.Item>
            <Form.Item name="notes" label="Notes">
              <Input.TextArea rows={2} placeholder="Optional notes" />
            </Form.Item>
          </Form>
        </Modal>
      </Space>
  );
};
