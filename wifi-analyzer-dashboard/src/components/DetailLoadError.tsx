// [U2] Error state for single-entity detail pages (AP / client). Turns the
// proxy's status into guidance: 502 = no capture device answered (offline),
// 404 = devices answered but none has this entity. Replaces an endless spinner.

import React from "react";
import { Alert, Button, Space } from "antd";
import { HttpError } from "../services/fetchClient";
import { PageContainer, PageHeader } from "./layout/PageContainer";

interface Props {
  /** e.g. "access point", "client" */
  entity: string;
  /** BSSID / MAC shown in the header. */
  id: string;
  icon: React.ReactNode;
  error: unknown;
  onRetry: () => void;
  back: { label: string; onClick: () => void };
}

const describe = (entity: string, id: string, error: unknown): { title: string; description: string } => {
  const status = error instanceof HttpError ? error.status : undefined;
  if (status === 502) {
    return {
      title: "No capture device could be reached",
      description: `Couldn't load this ${entity} because no enabled device answered. Check that the agent is running and reachable, then retry.`,
    };
  }
  if (status === 404) {
    return {
      title: `${entity[0].toUpperCase()}${entity.slice(1)} not found`,
      description: `No capture device currently knows ${id}. It may have been deleted, or aged out since it was last seen.`,
    };
  }
  return {
    title: `Failed to load ${entity} details`,
    description: error instanceof Error ? error.message : String(error),
  };
};

export const DetailLoadError: React.FC<Props> = ({ entity, id, icon, error, onRetry, back }) => {
  const { title, description } = describe(entity, id, error);
  return (
    <PageContainer>
      <PageHeader back={back} icon={icon} title={id} />
      <Alert
        type={error instanceof HttpError && error.status === 404 ? "warning" : "error"}
        showIcon
        title={title}
        description={description}
        action={
          <Space orientation="vertical">
            <Button size="small" onClick={onRetry}>
              Retry
            </Button>
          </Space>
        }
      />
    </PageContainer>
  );
};
