// [U5] First-run onboarding — shown on the dashboard instead of empty stat
// tiles and "no devices" cards when the user has not registered any agent yet.

import React from "react";
import { useNavigate } from "react-router-dom";
import { Button, Card, Steps, Typography } from "antd";
import { ApiOutlined, PlusOutlined } from "@ant-design/icons";

const { Title, Paragraph, Text } = Typography;

export const SetupCard: React.FC = () => {
  const navigate = useNavigate();

  return (
    <Card>
      <Title level={4} style={{ marginTop: 0 }}>
        <ApiOutlined style={{ marginRight: 8 }} />
        Connect your first capture device
      </Title>
      <Paragraph type="secondary">
        WiFleet shows data captured by one or more agents running on machines with a
        monitor-mode WiFi adapter. Nothing is shown here until at least one is connected.
      </Paragraph>

      <Steps
        orientation="vertical"
        current={0}
        items={[
          {
            title: "Run the agent on the capture machine",
            content: (
              <Paragraph style={{ marginBottom: 8 }}>
                <Text code>sudo ./target/release/agent</Text> listens on{" "}
                <Text code>127.0.0.1:8080</Text>. To reach it from another host, start it with{" "}
                <Text code>AGENT_BIND=0.0.0.0:8080</Text> and note the API key it prints.
              </Paragraph>
            ),
          },
          {
            title: "Register it as a device",
            content: (
              <div style={{ marginBottom: 8 }}>
                <Paragraph style={{ marginBottom: 8 }}>
                  Use the agent's API URL, e.g. <Text code>http://192.168.1.50:8080/api</Text>,
                  plus the API key if it has one.
                </Paragraph>
                <Button type="primary" icon={<PlusOutlined />} onClick={() => navigate("/settings")}>
                  Add device
                </Button>
              </div>
            ),
          },
          {
            title: "Check it is online",
            content: (
              <Paragraph style={{ marginBottom: 0 }}>
                The device appears in the top bar with a green dot and its current channel.
                The dashboard fills in as soon as it starts capturing.
              </Paragraph>
            ),
          },
        ]}
      />
    </Card>
  );
};
