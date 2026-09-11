// [B14] Page-level error boundary.
// Catches render errors in children and shows a recovery UI instead of a blank screen.
import React from "react";
import { Result, Button } from "antd";
import { ReloadOutlined } from "@ant-design/icons";

interface Props {
  children: React.ReactNode;
  // Optional title override for pages that want a custom message.
  title?: string;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends React.Component<Props, State> {
  state: State = { hasError: false, error: null };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    // Surfaced to devtools; no silent swallowing.
    console.error('[ErrorBoundary] render error:', error, info.componentStack);
  }

  handleReset = () => this.setState({ hasError: false, error: null });

  render() {
    if (this.state.hasError) {
      return (
        <Result
          status="error"
          title={this.props.title || "Something went wrong"}
          subTitle={this.state.error?.message || "An unexpected render error occurred."}
          extra={
            <Button type="primary" icon={<ReloadOutlined />} onClick={this.handleReset}>
              Try Again
            </Button>
          }
        />
      );
    }
    return this.props.children;
  }
}
