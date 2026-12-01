// [F1] Refine NotificationProvider on antd 6, replacing @refinedev/antd's
// useNotificationProvider (which resolved antd 5's App context and so fell
// back to antd 5's static notification API). Refine calls this for auth hook
// errors (useLogin / useRegister) and any data-hook notifications.

import type { NotificationProvider } from "@refinedev/core";
import { App } from "antd";

export const useNotificationProvider = (): NotificationProvider => {
  const { notification } = App.useApp();

  return {
    open: ({ key, message, description, type }) => {
      // "progress" is Refine's undoable-mutation countdown. The app has no
      // undoable mutations, so show it as a plain info notification.
      notification.open({
        key,
        type: type === "progress" ? "info" : type,
        title: description ?? message,
        description: description ? message : undefined,
      });
    },
    close: (key) => notification.destroy(key),
  };
};
