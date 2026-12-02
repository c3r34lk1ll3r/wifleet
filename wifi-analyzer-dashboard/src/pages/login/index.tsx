import React, { useState } from "react";
import { useLogin } from "@refinedev/core";
import { Form, Input, Button, Card, Typography, Alert, theme } from "antd";
import { UserOutlined, LockOutlined, WifiOutlined } from "@ant-design/icons";
import { Link } from "react-router-dom";
import { AUTH_BACKGROUND } from "../../theme";

const { Title, Text } = Typography;

export const LoginPage: React.FC = () => {
  const { token } = theme.useToken();
  const { mutateAsync: login } = useLogin();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const onFinish = async (values: { email: string; password: string }) => {
    setError(null);
    setLoading(true);
    try {
      const result = await login(values);
      if (!result.success) {
        setError(result.error?.message || "Invalid email or password");
      }
    } catch {
      setError("Invalid email or password");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ 
      display: "flex", 
      justifyContent: "center", 
      alignItems: "center", 
      minHeight: "100vh",
      background: AUTH_BACKGROUND
    }}>
      <Card style={{ width: 400, boxShadow: token.boxShadow }}>
        <div style={{ textAlign: "center", marginBottom: 24 }}>
          <WifiOutlined style={{ fontSize: 40, color: token.colorPrimary, marginBottom: 8 }} />
          <Title level={2}>WiFleet</Title>
          <Text type="secondary">Sign in to your account</Text>
        </div>

        {error && (
          <Alert
            title={error}
            type="error"
            showIcon
            closable={{ onClose: () => setError(null) }}
            style={{ marginBottom: 24 }}
          />
        )}

        <Form
          name="login"
          onFinish={onFinish}
          layout="vertical"
          requiredMark={false}
        >
          <Form.Item
            name="email"
            label="Email"
            rules={[
              { required: true, message: "Please input your email!" },
              { type: "email", message: "Please enter a valid email!" }
            ]}
          >
            <Input
              autoComplete="email"
              prefix={<UserOutlined />} 
              placeholder="Email" 
              size="large"
            />
          </Form.Item>

          <Form.Item
            name="password"
            label="Password"
            rules={[{ required: true, message: "Please input your password!" }]}
          >
            <Input.Password
              autoComplete="current-password"
              prefix={<LockOutlined />}
              placeholder="Password"
              size="large"
            />
          </Form.Item>

          <Form.Item>
            <Button
              type="primary"
              htmlType="submit"
              block
              size="large"
              loading={loading}
            >
              Sign In
            </Button>
          </Form.Item>

          <div style={{ textAlign: "center" }}>
            <Text>
              Don't have an account? <Link to="/signup">Sign up</Link>
            </Text>
          </div>
        </Form>
      </Card>
    </div>
  );
};
