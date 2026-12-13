// The page's one TanStack Query client (docs/design-web.md §3.11).

import { QueryClient } from "@tanstack/react-query";
import { ReadError } from "../chain/rpc.ts";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 2_000,
      // the RPC client already retried a transport failure twice: one more round, and only for those
      retry: (n, e) => n < 1 && e instanceof ReadError && e.transport,
      refetchOnWindowFocus: true,
      refetchIntervalInBackground: false,
    },
  },
});
