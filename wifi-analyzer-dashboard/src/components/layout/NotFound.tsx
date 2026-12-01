// [F1] 404 page rendered inside the app shell (replaces @refinedev/antd's
// ErrorComponent).

import React from "react";
import { useNavigate } from "react-router-dom";
import { Button, Result } from "antd";

export const NotFound: React.FC = () => {
  const navigate = useNavigate();
  return (
    <Result
      status="404"
      title="Page not found"
      subTitle="The page you are looking for doesn't exist or has moved."
      extra={
        <Button type="primary" onClick={() => navigate("/")}>
          Back to dashboard
        </Button>
      }
    />
  );
};
