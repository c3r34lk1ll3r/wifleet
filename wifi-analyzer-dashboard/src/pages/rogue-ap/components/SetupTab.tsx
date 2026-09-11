// [B4] Extracted from rogue-ap/index.tsx
import React from "react";
import {
  Card, Typography, Form, Input, InputNumber, Select, Row, Col,
  Divider, Space, Button, Table, Tag, Spin, Empty, Popconfirm,
} from "antd";
import { SafetyCertificateOutlined, UploadOutlined, DeleteOutlined } from "@ant-design/icons";
import type { SetupTabProps, HostapdCertInfo } from "./types";
import {
  DEFAULT_CERT_NAME, DEFAULT_CERT_CN, DEFAULT_CERT_COUNTRY, DEFAULT_CERT_ORG,
  DEFAULT_CERT_KEY_SIZE, DEFAULT_CERT_VALIDITY_DAYS,
} from "../constants";

const { Title, Text, Paragraph } = Typography;
const { Option } = Select;

export const SetupTab: React.FC<SetupTabProps> = ({
  certForm, actionLoading, handleGenerateCerts, handleUploadCerts,
  certsLoading, certs, handleDeleteCerts, activeCertName, onSelectCert,
}) => (
  <Card title="Certificate Management">
    <Paragraph type="secondary">
      Generate or upload TLS certificates for WPA-Enterprise (EAP) mode. Certificates are stored on this server
      and automatically uploaded to the agent when starting a Rogue AP with EAP enabled.
    </Paragraph>

    <Form form={certForm} layout="vertical"
      initialValues={{
        cert_name: DEFAULT_CERT_NAME, cn: DEFAULT_CERT_CN, country: DEFAULT_CERT_COUNTRY,
        org: DEFAULT_CERT_ORG, key_size: DEFAULT_CERT_KEY_SIZE, days: DEFAULT_CERT_VALIDITY_DAYS,
      }}>
      <Row gutter={16}>
        <Col xs={24} md={8}>
          <Form.Item name="cert_name" label="Name" rules={[{ required: true }]}>
            <Input placeholder={DEFAULT_CERT_NAME} aria-label="Certificate set name" />
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          <Form.Item name="cn" label="Common Name (CN)">
            <Input placeholder={DEFAULT_CERT_CN} aria-label="Certificate common name" />
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          <Form.Item name="org" label="Organization">
            <Input placeholder={DEFAULT_CERT_ORG} aria-label="Certificate organization" />
          </Form.Item>
        </Col>
      </Row>
      <Row gutter={16}>
        <Col xs={24} md={8}>
          <Form.Item name="country" label="Country (2-letter)">
            <Input placeholder={DEFAULT_CERT_COUNTRY} maxLength={2} aria-label="Certificate country code" />
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          <Form.Item name="key_size" label="Key Size">
            <Select aria-label="Certificate key size in bits">
              <Option value={2048}>2048</Option>
              <Option value={4096}>4096</Option>
            </Select>
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          <Form.Item name="days" label="Validity (days)">
            <InputNumber min={1} max={3650} style={{ width: '100%' }} aria-label="Certificate validity in days" />
          </Form.Item>
        </Col>
      </Row>
      <Space>
        <Button type="primary" icon={<SafetyCertificateOutlined />}
          onClick={handleGenerateCerts} loading={actionLoading === 'gen-certs'}
          aria-label="Generate TLS certificates">
          Generate Certificates
        </Button>
        <Button icon={<UploadOutlined />}
          onClick={handleUploadCerts} loading={actionLoading === 'upload-certs'}
          aria-label="Upload existing certificate files">
          Upload Certificate Files
        </Button>
      </Space>
    </Form>

    <Divider />
    <Title level={5}>Existing Certificates</Title>
    {certsLoading ? <Spin /> : certs.length > 0 ? (
      <Table dataSource={certs} rowKey="name" size="small" pagination={false}
        columns={[
          // [C9] Active badge when this cert set is selected in the Config tab form
          { title: 'Name', dataIndex: 'name', key: 'name', render: (v: string) => (
            <Space>
              <Text strong>{v}</Text>
              {activeCertName === v && <Tag color="gold">Active</Tag>}
            </Space>
          ) },
          // [C8] Show full subject on hover — was silently truncated before
          { title: 'Subject', dataIndex: 'subject', key: 'subject', ellipsis: { showTitle: true } },
          { title: 'Files', key: 'files', render: (_: unknown, r: HostapdCertInfo) => (
            <Space size={2}>
              {r.has_ca && <Tag color="green">CA</Tag>}
              {r.has_server && <Tag color="blue">Srv</Tag>}
              {r.has_key && <Tag color="orange">Key</Tag>}
              {r.has_dh && <Tag color="purple">DH</Tag>}
            </Space>
          )},
          { title: 'Source', dataIndex: 'source', key: 'source', width: 90, render: (v: string) =>
            <Tag color={v === 'uploaded' ? 'cyan' : 'green'}>{v === 'uploaded' ? 'Uploaded' : 'Generated'}</Tag>
          },
          { title: 'Expires', dataIndex: 'not_after', key: 'exp', render: (v: string) => v || '-' },
          // [C9] "Use this" action — writes the cert name into the Config tab form
          { title: '', key: 'use', width: 90, render: (_: unknown, r: HostapdCertInfo) => (
            activeCertName === r.name
              ? <Text type="secondary" style={{ fontSize: 12 }}>In use</Text>
              : <Button size="small" type="link" onClick={() => onSelectCert(r.name)}
                  aria-label={`Use certificate set ${r.name}`}>Use this</Button>
          )},
          { title: '', key: 'del', width: 50, render: (_: unknown, r: HostapdCertInfo) => (
            <Popconfirm title={`Delete '${r.name}'?`} onConfirm={() => handleDeleteCerts(r.name)}>
              <Button size="small" danger icon={<DeleteOutlined />}
                aria-label={`Delete certificate set ${r.name}`} />
            </Popconfirm>
          )},
        ]} />
    ) : (
      <Empty description="No certificates. Generate one above to use EAP mode." image={Empty.PRESENTED_IMAGE_SIMPLE} />
    )}
  </Card>
);
