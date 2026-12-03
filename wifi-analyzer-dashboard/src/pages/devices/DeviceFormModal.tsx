// [U4] Add / edit a capture device, with "Test connection" before saving.
//
// The test probes `${api_url}/info` through the server (POST /api/devices/test),
// so it checks exactly what the proxy will use. It reports latency, agent
// version and monitor interfaces, or what to fix (missing /api, wrong key,
// nothing listening). Saving doesn't require a passing test: an agent may be
// offline right now and still be the right address.

import React, { useEffect, useState } from "react";
import { Alert, Button, Form, Input, Modal, Space, Typography, message } from "antd";
import { ApiOutlined, KeyOutlined, ThunderboltOutlined } from "@ant-design/icons";
import { useQueryClient } from "@tanstack/react-query";
import {
  createDevice,
  testDeviceConnection,
  updateDevice,
  type DevicePublic,
  type PingResult,
} from "../../services/deviceApi";
import { qk } from "../../hooks/queries";
import { getErrorMessage, isFormValidationError } from "../../utils/errors";

const { Text } = Typography;

interface Values {
  name: string;
  api_url: string;
  api_key?: string;
}

/** One line for a successful probe: "Online · 12 ms · agent 0.1.0 · pi-sensor · 1 monitor interface". */
export const describeProbe = (r: PingResult): string => {
  const parts = [`Online · ${r.latency_ms} ms`];
  if (r.agent_version) parts.push(`agent ${r.agent_version}`);
  if (r.hostname) parts.push(r.hostname);
  if (r.monitor_interfaces !== undefined) {
    parts.push(`${r.monitor_interfaces} monitor interface${r.monitor_interfaces === 1 ? "" : "s"}`);
  }
  return parts.join(" · ");
};

export const DeviceFormModal: React.FC<{
  open: boolean;
  /** null = add a new device. */
  device: DevicePublic | null;
  onClose: () => void;
  onSaved?: (device: DevicePublic) => void;
}> = ({ open, device, onClose, onSaved }) => {
  const [form] = Form.useForm<Values>();
  const queryClient = useQueryClient();
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<PingResult | null>(null);

  useEffect(() => {
    if (!open) return;
    setResult(null);
    if (device) form.setFieldsValue({ name: device.name, api_url: device.api_url, api_key: "" });
    else form.resetFields();
  }, [open, device, form]);

  const test = async () => {
    try {
      const { api_url, api_key } = await form.validateFields(["api_url", "api_key"]);
      setTesting(true);
      setResult(
        await testDeviceConnection({
          api_url,
          ...(api_key ? { api_key } : {}),
          // Blank key while editing = keep the stored one: test with it.
          ...(!api_key && device ? { device_id: device.id } : {}),
        }),
      );
    } catch (err) {
      if (!isFormValidationError(err)) message.error(getErrorMessage(err) || "Test failed");
    } finally {
      setTesting(false);
    }
  };

  const save = async () => {
    try {
      const values = await form.validateFields();
      setSaving(true);
      const saved = device
        ? await updateDevice(device.id, {
            name: values.name,
            api_url: values.api_url,
            // Blank = keep the existing key.
            ...(values.api_key ? { api_key: values.api_key } : {}),
          })
        : await createDevice(values.name, values.api_url, values.api_key || undefined);
      // [F5] Header, scope, WebSocket connections all read the shared list.
      await queryClient.invalidateQueries({ queryKey: qk.devices });
      void queryClient.invalidateQueries({ queryKey: qk.device(saved.id) });
      message.success(device ? "Device updated" : "Device added");
      onSaved?.(saved);
      onClose();
    } catch (err) {
      if (!isFormValidationError(err)) message.error(getErrorMessage(err) || "Failed to save device");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={device ? `Edit ${device.name}` : "Add capture device"}
      open={open}
      onCancel={onClose}
      destroyOnHidden
      footer={
        <Space wrap>
          <Button icon={<ThunderboltOutlined />} onClick={test} loading={testing}>
            Test connection
          </Button>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="primary" onClick={save} loading={saving}>
            {device ? "Save" : "Add device"}
          </Button>
        </Space>
      }
    >
      <Form
        form={form}
        layout="vertical"
        style={{ marginTop: 16 }}
        // A changed URL or key makes an earlier test result stale.
        onValuesChange={(changed) => {
          if ("api_url" in changed || "api_key" in changed) setResult(null);
        }}
      >
        <Form.Item name="name" label="Device name" rules={[{ required: true, message: "Name is required" }]}>
          <Input placeholder="e.g. Alfa card – living room" />
        </Form.Item>
        <Form.Item
          name="api_url"
          label="API URL"
          extra="The agent's address including its /api prefix."
          rules={[
            { required: true, message: "API URL is required" },
            { type: "url", message: "Must be a valid URL (e.g. http://192.168.1.100:8080/api)" },
          ]}
        >
          <Input prefix={<ApiOutlined />} placeholder="http://192.168.1.100:8080/api" />
        </Form.Item>
        <Form.Item
          name="api_key"
          label="API key (optional)"
          extra={
            device?.has_api_key
              ? "A key is set: leave blank to keep it, or enter a new one to replace it."
              : "Needed when the agent listens on a network address (it prints the key on start)."
          }
        >
          <Input.Password
            prefix={<KeyOutlined />}
            placeholder={device?.has_api_key ? "Leave blank to keep the current key" : "Leave empty if not required"}
          />
        </Form.Item>
      </Form>

      {result && (
        <Alert
          role="status"
          showIcon
          type={result.online ? "success" : "error"}
          title={result.online ? "Connected" : result.error ?? "Not reachable"}
          description={
            result.online ? (
              <Space orientation="vertical" size={0}>
                <Text>{describeProbe(result)}</Text>
                {result.monitor_interfaces === 0 && (
                  <Text type="warning">No interface is in monitor mode yet: set one on the device page before capturing.</Text>
                )}
              </Space>
            ) : (
              result.hint
            )
          }
        />
      )}
    </Modal>
  );
};
