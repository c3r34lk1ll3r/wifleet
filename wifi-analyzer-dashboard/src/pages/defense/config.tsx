import React, { useState } from "react";
import {
  Tabs,
} from "antd";
import {
  CheckCircleOutlined,
  SettingOutlined,
  ToolOutlined,
} from "@ant-design/icons";

import { useSemanticColors } from "../../theme/semantic";
import { PageContainer, PageHeader } from "../../components/layout/PageContainer";
import { WhitelistTab } from "./WhitelistTab";
import { DetectionTab } from "./DetectionTab";

// [M1] Defense Config: the page is a shell; each tab owns its data
// (WhitelistTab.tsx, DetectionTab.tsx; detectors in detectionCatalog.tsx).

export const DefenseConfigPage: React.FC = () => {
  const sc = useSemanticColors();
  const [whitelistCount, setWhitelistCount] = useState<number | null>(null);

  return (
    <PageContainer>
      <PageHeader
        icon={<ToolOutlined style={{ color: sc.token.colorPrimary }} />}
        title="Defense Configuration"
        subtitle="Manage whitelist and detection engine settings"
      />
      <Tabs
        defaultActiveKey="whitelist"
        items={[
          {
            key: "whitelist",
            label: (
              <span>
                <CheckCircleOutlined />
                {` Whitelist${whitelistCount === null ? "" : ` (${whitelistCount})`}`}
              </span>
            ),
            children: <WhitelistTab onCountChange={setWhitelistCount} />,
          },
          {
            key: "detection",
            label: (
              <span>
                <SettingOutlined /> Detection Settings
              </span>
            ),
            children: <DetectionTab />,
          },
        ]}
      />
    </PageContainer>
  );
};
