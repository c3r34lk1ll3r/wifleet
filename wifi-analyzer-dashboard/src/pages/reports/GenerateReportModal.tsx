import { getErrorMessage, isFormValidationError } from "../../utils/errors";
import React, { useEffect, useMemo, useState } from "react";
import {
  Modal, Form, Input, Select, Checkbox, DatePicker, Radio, Space, Typography, Alert, message,
} from "antd";
import type { Dayjs } from "dayjs";
import {
  ALL_SECTIONS, SECTION_LABELS, ReportSection, createReport,
} from "../../services/reportApi";
import { listDevices, DevicePublic } from "../../services/deviceApi";

const { Text } = Typography;
const { RangePicker } = DatePicker;
const { TextArea } = Input;

interface Props {
  open: boolean;
  onClose: () => void;
  onCreated: (reportId: number) => void;
}

interface FormValues {
  title: string;
  operator: string;
  scope: string;
  device_ids: number[];
  sections: ReportSection[];
  range: [Dayjs | null, Dayjs | null] | null;
  format: "pdf" | "html" | "both";
}

export const GenerateReportModal: React.FC<Props> = ({ open, onClose, onCreated }) => {
  const [form] = Form.useForm<FormValues>();
  const [devices, setDevices] = useState<DevicePublic[]>([]);
  const [loadingDevices, setLoadingDevices] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setLoadingDevices(true);
    listDevices()
      .then((d) => setDevices(d))
      .catch((e) => message.error(`Failed to load devices: ${getErrorMessage(e)}`))
      .finally(() => setLoadingDevices(false));
  }, [open]);

  const enabledDevices = useMemo(() => devices.filter((d) => d.enabled), [devices]);

  const handleSubmit = async () => {
    try {
      const values = await form.validateFields();
      setSubmitting(true);
      const range = values.range ?? [null, null];
      const report = await createReport({
        title: values.title.trim() || "Wireless Penetration Test Report",
        operator: values.operator?.trim() ?? "",
        scope: values.scope?.trim() ?? "",
        device_ids: values.device_ids ?? [],
        sections: values.sections ?? [...ALL_SECTIONS],
        time_from: range[0] ? range[0].toISOString() : null,
        time_to: range[1] ? range[1].toISOString() : null,
        format: values.format ?? "both",
      });
      message.success(`Report "${report.title}" generated`);
      form.resetFields();
      onCreated(report.id);
      onClose();
    } catch (err: unknown) {
      if (isFormValidationError(err)) return;
      message.error(`Report generation failed: ${getErrorMessage(err)}`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      title="Generate Pen-Test Report"
      open={open}
      onCancel={() => { if (!submitting) { form.resetFields(); onClose(); } }}
      onOk={handleSubmit}
      confirmLoading={submitting}
      okText="Generate"
      width={720}
      destroyOnHidden
    >
      <Form
        form={form}
        layout="vertical"
        initialValues={{
          title: "Wireless Penetration Test Report",
          operator: "",
          scope: "",
          device_ids: [],
          sections: [...ALL_SECTIONS],
          range: null,
          format: "both",
        }}
      >
        {enabledDevices.length === 0 && !loadingDevices && (
          <Alert
            type="warning"
            showIcon
            title="No enabled devices"
            description="Configure at least one device in Settings before generating a report."
            style={{ marginBottom: 16 }}
          />
        )}

        <Form.Item
          label="Report Title"
          name="title"
          rules={[{ required: true, max: 200, message: "Title required (max 200 chars)" }]}
        >
          <Input placeholder="e.g. Acme Corp HQ — Q2 wireless assessment" />
        </Form.Item>

        <Form.Item label="Operator" name="operator" rules={[{ max: 200 }]}>
          <Input placeholder="Lead tester / engagement contact" />
        </Form.Item>

        <Form.Item label="Engagement Scope" name="scope" rules={[{ max: 2000 }]}>
          <TextArea rows={3} placeholder="Targets, RoE notes, in-scope SSIDs / floors / time windows…" />
        </Form.Item>

        <Form.Item
          label="Sensors (multidevice)"
          name="device_ids"
          extra={<Text type="secondary">Empty = all enabled sensors. Each finding is tagged with its source.</Text>}
        >
          <Select
            mode="multiple"
            allowClear
            placeholder="All enabled sensors"
            loading={loadingDevices}
            options={enabledDevices.map((d) => ({ label: `${d.name} (#${d.id})`, value: d.id }))}
          />
        </Form.Item>

        <Form.Item
          label="Time Window"
          name="range"
          extra={<Text type="secondary">Records outside this window are excluded. Leave empty to include the agent's full retained capture.</Text>}
        >
          <RangePicker showTime style={{ width: "100%" }} />
        </Form.Item>

        <Form.Item
          label="Sections to include"
          name="sections"
          rules={[{ required: true, message: "Select at least one section" }]}
        >
          <Checkbox.Group
            style={{ width: "100%" }}
            options={ALL_SECTIONS.map((s) => ({ label: SECTION_LABELS[s], value: s }))}
          />
        </Form.Item>

        <Form.Item label="Output Format" name="format">
          <Radio.Group>
            <Space orientation="vertical">
              <Radio value="both">PDF + HTML (recommended)</Radio>
              <Radio value="pdf">PDF only</Radio>
              <Radio value="html">HTML only</Radio>
            </Space>
          </Radio.Group>
        </Form.Item>
      </Form>
    </Modal>
  );
};
