// Settings: the signed-in user's profile and preferences.
// [U4] Capture devices moved to /devices (list) and /devices/:id (controls).

import React, { useEffect, useState } from "react";
import { useGetIdentity } from "@refinedev/core";
import { useNavigate } from "react-router-dom";
import { Button, Card, Form, Input, Radio, Space, Typography, message } from "antd";
import { BgColorsOutlined, DesktopOutlined, MoonOutlined, SettingOutlined, SunOutlined, UserOutlined } from "@ant-design/icons";
import { getErrorMessage } from "../../utils/errors";
import { getProfileApi, saveProfileApi } from "../../services/authApi";
import { AuthUser } from "../../services/authProvider";
import { useThemeMode, type ThemeMode } from "../../theme/ThemeModeProvider";
import { PageContainer, PageHeader } from "../../components/layout/PageContainer";

const { Title, Text } = Typography;

export const SettingsPage: React.FC = () => {
  const { data: user } = useGetIdentity<AuthUser>();
  const navigate = useNavigate();
  const [profileForm] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const { mode, resolved, setMode } = useThemeMode();

  useEffect(() => {
    if (!user) return;
    getProfileApi()
      .then((p) => profileForm.setFieldsValue({ displayName: p.display_name || "" }))
      .catch(() => undefined);
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const onFinish = async (values: { displayName: string }) => {
    setSaving(true);
    try {
      await saveProfileApi({ display_name: values.displayName || null });
      message.success("Profile saved");
    } catch (error: unknown) {
      message.error(getErrorMessage(error) || "Failed to save profile");
    } finally {
      setSaving(false);
    }
  };

  return (
    <PageContainer health={false}>
      <PageHeader
        icon={<SettingOutlined />}
        title="Settings"
        subtitle="Your profile and preferences"
        extra={
          <Button icon={<DesktopOutlined />} onClick={() => navigate("/devices")}>
            Capture devices
          </Button>
        }
      />

      <Card>
        <Title level={4} style={{ marginTop: 0 }}>
          <UserOutlined style={{ marginRight: 8 }} />
          Profile
        </Title>
        {user?.email && (
          <div style={{ marginBottom: 16 }}>
            <Text type="secondary">Email</Text>
            <div>
              <Text strong>{user.email}</Text>
            </div>
          </div>
        )}
        <Form form={profileForm} layout="vertical" onFinish={onFinish}>
          <Form.Item name="displayName" label="Display name" style={{ maxWidth: 400 }}>
            <Input prefix={<UserOutlined />} placeholder="Operator name" />
          </Form.Item>
          <Button type="primary" htmlType="submit" loading={saving}>
            Save profile
          </Button>
        </Form>
      </Card>

      <Card>
        <Title level={4} style={{ marginTop: 0 }}>
          <BgColorsOutlined style={{ marginRight: 8 }} />
          Appearance
        </Title>
        <Space orientation="vertical" size={8}>
          <Radio.Group
            value={mode}
            onChange={(e) => setMode(e.target.value as ThemeMode)}
            optionType="button"
            aria-label="Theme"
            options={[
              { value: "light", label: <Space size={6}><SunOutlined />Light</Space> },
              { value: "dark", label: <Space size={6}><MoonOutlined />Dark</Space> },
              { value: "system", label: <Space size={6}><DesktopOutlined />System</Space> },
            ]}
          />
          <Text type="secondary">
            {mode === "system" ? `Follows your system (currently ${resolved}). ` : ""}
            Saved to your profile, so it follows you to other browsers. Also in the avatar menu.
          </Text>
        </Space>
      </Card>
    </PageContainer>
  );
};
