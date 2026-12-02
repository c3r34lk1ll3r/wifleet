import { getErrorMessage, isFormValidationError } from "../../utils/errors";
import React, { useState, useEffect, useCallback } from "react";
import {
  Card,
  Typography,
  Button,
  Space,
  Tag,
  Row,
  Col,
  Switch,
  Popconfirm,
  Spin,
  Empty,
  Modal,
  Form,
  Input,
  Select,
  message,
} from "antd";
import {
  PlusOutlined,
  DeleteOutlined,
  EditOutlined,
  ApiOutlined,
  SendOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  ReloadOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import relativeTime from "dayjs/plugin/relativeTime";
import {
  listSiemConnectors,
  createSiemConnector,
  updateSiemConnector,
  deleteSiemConnector,
  testSiemConnector,
  pushSiemAlerts,
  SiemConnectorStatus,
  SiemConnectorConfig,
} from "../../services/siemApi";
import { useSemanticColors } from "../../theme/semantic";

dayjs.extend(relativeTime);

const { Title, Text } = Typography;

const SIEM_TYPE_CONFIG: Record<string, { label: string; color: string; placeholder: string; authOptions: { label: string; value: string }[] }> = {
  splunk: {
    label: "Splunk ES",
    color: "green",
    placeholder: "https://splunk.example.com:8088",
    authOptions: [{ label: "HEC Token", value: "token" }],
  },
  elastic: {
    label: "Elastic Defense",
    color: "blue",
    placeholder: "https://elastic.example.com:9200",
    authOptions: [
      { label: "API Key", value: "apikey" },
      { label: "Basic Auth", value: "basic" },
    ],
  },
  qradar: {
    label: "IBM QRadar",
    color: "purple",
    placeholder: "https://qradar.example.com",
    authOptions: [{ label: "SEC Token", value: "token" }],
  },
};

export const SiemConnectorsPage: React.FC = () => {
  const sc = useSemanticColors();
  const [connectors, setConnectors] = useState<SiemConnectorStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [testingId, setTestingId] = useState<number | null>(null);
  const [pushingId, setPushingId] = useState<number | null>(null);
  const [form] = Form.useForm();
  const [selectedType, setSelectedType] = useState<string>("splunk");

  const fetchConnectors = useCallback(async () => {
    try {
      setLoading(true);
      const data = await listSiemConnectors();
      setConnectors(data);
    } catch {
      message.error("Failed to load SIEM connectors");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchConnectors();
  }, [fetchConnectors]);

  const openAddModal = () => {
    setEditingId(null);
    setSelectedType("splunk");
    form.resetFields();
    form.setFieldsValue({
      siem_type: "splunk",
      auth_type: "token",
      enabled: true,
      extra_config: "{}",
    });
    setModalOpen(true);
  };

  const openEditModal = (connector: SiemConnectorStatus) => {
    setEditingId(connector.id);
    setSelectedType(connector.siem_type);
    form.setFieldsValue({
      name: connector.name,
      siem_type: connector.siem_type,
      url: connector.url,
      auth_token: connector.auth_token,
      auth_type: connector.auth_type,
      extra_config: connector.extra_config || "{}",
      enabled: Boolean(connector.enabled),
    });
    setModalOpen(true);
  };

  const handleSubmit = async () => {
    try {
      const values = await form.validateFields();
      const data: Omit<SiemConnectorConfig, "id"> = {
        name: values.name,
        siem_type: values.siem_type,
        url: values.url,
        auth_token: values.auth_token || "",
        auth_type: values.auth_type || "token",
        extra_config: JSON.parse(values.extra_config || "{}"),
        enabled: values.enabled,
      };

      if (editingId) {
        await updateSiemConnector(editingId, data);
        message.success("Connector updated");
      } else {
        await createSiemConnector(data);
        message.success("Connector created");
      }
      setModalOpen(false);
      fetchConnectors();
    } catch (err: unknown) {
      if (isFormValidationError(err)) return; // form validation
      message.error(getErrorMessage(err) || "Failed to save connector");
    }
  };

  const handleDelete = async (id: number) => {
    try {
      await deleteSiemConnector(id);
      message.success("Connector deleted");
      fetchConnectors();
    } catch {
      message.error("Failed to delete connector");
    }
  };

  const handleToggle = async (id: number, enabled: boolean) => {
    try {
      await updateSiemConnector(id, { enabled });
      fetchConnectors();
    } catch {
      message.error("Failed to update connector");
    }
  };

  const handleTest = async (id: number) => {
    setTestingId(id);
    try {
      const result = await testSiemConnector(id);
      if (result.success) {
        message.success("Connection test successful");
      } else {
        message.error(`Connection test failed: ${result.error || "Unknown error"}`);
      }
      fetchConnectors();
    } catch (err: unknown) {
      message.error(getErrorMessage(err) || "Test failed");
    } finally {
      setTestingId(null);
    }
  };

  const handlePush = async (id: number) => {
    setPushingId(id);
    try {
      const result = await pushSiemAlerts(id);
      if (result.success) {
        message.success(`Pushed ${result.pushed} alerts`);
      } else {
        message.error(`Push failed: ${result.error || "Unknown error"}`);
      }
      fetchConnectors();
    } catch (err: unknown) {
      message.error(getErrorMessage(err) || "Push failed");
    } finally {
      setPushingId(null);
    }
  };

  const typeConfig = SIEM_TYPE_CONFIG[selectedType] || SIEM_TYPE_CONFIG.splunk;

  return (
    <div style={{ padding: 24 }}>
      <Card style={{ marginBottom: 24 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
          <div style={{ minWidth: 0, flex: "1 1 240px" }}>
            <Title level={2} style={{ margin: 0 }}>
              <ApiOutlined style={{ marginRight: 8 }} />
              SIEM Connectors
            </Title>
            <Text type="secondary">
              Forward WiFi security alerts to Splunk ES, Elastic, or IBM QRadar
            </Text>
          </div>
          <Space>
            <Button icon={<ReloadOutlined />} onClick={fetchConnectors}>Refresh</Button>
            <Button type="primary" icon={<PlusOutlined />} onClick={openAddModal}>
              Add Connector
            </Button>
          </Space>
        </div>
      </Card>

      {loading ? (
        <div style={{ textAlign: "center", padding: 80 }}>
          <Spin size="large" />
        </div>
      ) : connectors.length === 0 ? (
        <Card>
          <Empty
            description={
              <Space orientation="vertical" align="center">
                <Text>No SIEM connectors configured</Text>
                <Text type="secondary">
                  Connect to Splunk ES, Elastic Defense, or IBM QRadar to forward WiFi security alerts.
                </Text>
                <Button type="primary" icon={<PlusOutlined />} onClick={openAddModal}>
                  Add Your First Connector
                </Button>
              </Space>
            }
          />
        </Card>
      ) : (
        <Row gutter={[16, 16]}>
          {connectors.map((c) => {
            const cfg = SIEM_TYPE_CONFIG[c.siem_type] || SIEM_TYPE_CONFIG.splunk;
            const statusOk = c.last_push_status?.startsWith("ok");
            return (
              <Col xs={24} md={12} xl={8} key={c.id}>
                <Card
                  title={
                    <Space>
                      <Tag color={cfg.color}>{cfg.label}</Tag>
                      <Text strong>{c.name}</Text>
                    </Space>
                  }
                  extra={
                    <Switch
                      checked={Boolean(c.enabled)}
                      onChange={(checked) => handleToggle(c.id, checked)}
                      checkedChildren="ON"
                      unCheckedChildren="OFF"
                    />
                  }
                  actions={[
                    <Button
                      key="edit"
                      type="text"
                      icon={<EditOutlined />}
                      onClick={() => openEditModal(c)}
                    >
                      Edit
                    </Button>,
                    <Button
                      key="test"
                      type="text"
                      icon={<ApiOutlined />}
                      loading={testingId === c.id}
                      onClick={() => handleTest(c.id)}
                    >
                      Test
                    </Button>,
                    <Button
                      key="push"
                      type="text"
                      icon={<SendOutlined />}
                      loading={pushingId === c.id}
                      onClick={() => handlePush(c.id)}
                    >
                      Push
                    </Button>,
                    <Popconfirm
                      key="delete"
                      title="Delete this connector?"
                      onConfirm={() => handleDelete(c.id)}
                    >
                      <Button type="text" danger icon={<DeleteOutlined />}>
                        Delete
                      </Button>
                    </Popconfirm>,
                  ]}
                >
                  <Space orientation="vertical" style={{ width: "100%" }}>
                    <Text type="secondary" ellipsis style={{ maxWidth: "100%" }}>
                      {c.url}
                    </Text>
                    {c.last_push_at && (
                      <Space>
                        {statusOk ? (
                          <CheckCircleOutlined style={{ color: sc.tone("good") }} />
                        ) : (
                          <CloseCircleOutlined style={{ color: sc.tone("critical") }} />
                        )}
                        <Text type="secondary" style={{ fontSize: 12 }}>
                          {c.last_push_status} — {dayjs(c.last_push_at).fromNow()}
                        </Text>
                      </Space>
                    )}
                    {!c.last_push_at && (
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        No alerts pushed yet
                      </Text>
                    )}
                  </Space>
                </Card>
              </Col>
            );
          })}
        </Row>
      )}

      <Modal
        title={editingId ? "Edit SIEM Connector" : "Add SIEM Connector"}
        open={modalOpen}
        onOk={handleSubmit}
        onCancel={() => setModalOpen(false)}
        okText={editingId ? "Update" : "Create"}
        width={520}
      >
        <Form form={form} layout="vertical" style={{ marginTop: 16 }}>
          <Form.Item
            name="name"
            label="Name"
            rules={[{ required: true, message: "Enter a connector name" }]}
          >
            <Input placeholder="e.g. Production Splunk" />
          </Form.Item>

          <Form.Item
            name="siem_type"
            label="SIEM Type"
            rules={[{ required: true }]}
          >
            <Select
              onChange={(val: string) => {
                setSelectedType(val);
                const authOpts = SIEM_TYPE_CONFIG[val]?.authOptions;
                if (authOpts?.length) {
                  form.setFieldValue("auth_type", authOpts[0].value);
                }
              }}
              options={[
                { label: "Splunk ES", value: "splunk" },
                { label: "Elastic Defense", value: "elastic" },
                { label: "IBM QRadar", value: "qradar" },
              ]}
            />
          </Form.Item>

          <Form.Item
            name="url"
            label="URL"
            rules={[{ required: true, message: "Enter the SIEM endpoint URL" }]}
          >
            <Input placeholder={typeConfig.placeholder} />
          </Form.Item>

          <Form.Item name="auth_token" label="Auth Token">
            <Input.Password placeholder="Authentication token or key" />
          </Form.Item>

          <Form.Item name="auth_type" label="Auth Type">
            <Select options={typeConfig.authOptions} />
          </Form.Item>

          <Form.Item
            name="extra_config"
            label="Extra Config (JSON)"
            rules={[
              {
                validator: (_, value) => {
                  if (!value || value.trim() === "") return Promise.resolve();
                  try {
                    JSON.parse(value);
                    return Promise.resolve();
                  } catch {
                    return Promise.reject("Must be valid JSON");
                  }
                },
              },
            ]}
          >
            <Input.TextArea rows={3} placeholder='{"index": "custom-index"}' />
          </Form.Item>

          <Form.Item name="enabled" label="Enabled" valuePropName="checked">
            <Switch checkedChildren="ON" unCheckedChildren="OFF" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
};
