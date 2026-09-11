import React from "react";
import { Tooltip, Typography } from "antd";
import dayjs from "dayjs";

const { Text } = Typography;

interface RelativeTimeProps {
  value: string | number | Date | null | undefined;
  placeholder?: string;
  muted?: boolean;
}

export const RelativeTime: React.FC<RelativeTimeProps> = ({ value, placeholder = "—", muted }) => {
  if (!value) {
    return <Text type="secondary">{placeholder}</Text>;
  }
  const d = dayjs(value);
  if (!d.isValid()) {
    return <Text type="secondary">{placeholder}</Text>;
  }
  const absolute = d.format("YYYY-MM-DD HH:mm:ss");
  const relative = d.fromNow();
  return (
    <Tooltip title={absolute}>
      {muted ? <Text type="secondary">{relative}</Text> : <span>{relative}</span>}
    </Tooltip>
  );
};
