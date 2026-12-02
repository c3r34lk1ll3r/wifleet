// [F2] Severity icon in its theme colour — icon shape + colour, so severity is
// never conveyed by colour alone.

import React from "react";
import { ClockCircleOutlined, ExclamationCircleOutlined, WarningOutlined } from "@ant-design/icons";
import { useSemanticColors, type Severity } from "../theme/semantic";

export const SeverityIcon: React.FC<{ severity: Severity; size?: number }> = ({ severity, size }) => {
  const sc = useSemanticColors();
  const style = { color: sc.severity(severity), ...(size ? { fontSize: size } : {}) };
  if (severity === "high") return <ExclamationCircleOutlined style={style} />;
  if (severity === "medium") return <WarningOutlined style={style} />;
  return <ClockCircleOutlined style={style} />;
};
