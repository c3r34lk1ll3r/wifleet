// [F5] The app's single TanStack Query client. Passed to <Refine> via
// options.reactQuery.clientConfig, so Refine's hooks and ours share one cache.
//
// Defaults are tuned for polling agents on a LAN that may go offline:
// - retry once (an offline agent shouldn't be hammered; the UI shows offline);
// - polling pauses while the tab is hidden (refetchIntervalInBackground false);
// - data is considered fresh for 5 s so pages mounting together share one fetch.

import { QueryClient } from "@tanstack/react-query";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5_000,
      retry: 1,
      refetchOnWindowFocus: true,
      refetchIntervalInBackground: false,
    },
  },
});
