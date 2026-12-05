import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory } from "@tanstack/react-router";
import { render } from "@testing-library/react";
import { vi } from "vitest";

import { App } from "@/App";
import { withSavedScope } from "@/lib/scope";
import { mockEngines } from "@/mock/engines";
import { createAppRouter } from "@/router";

export interface FakeApi {
  health?: () => Response;
  engines?: () => Response;
}

/** Stubs `fetch` by URL: the dashboard health check and the engine list. */
export function stubApi(api: FakeApi = {}) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith("/healthz")) {
      return api.health?.() ?? Response.json({ status: "ok", version: "0.1.0" });
    }
    if (url.startsWith("/api/engines")) {
      return api.engines?.() ?? Response.json(mockEngines);
    }
    return new Response("not found", { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

/** Renders the whole app at `url`, restoring the saved scope as `main.tsx` does. */
export function renderApp(url = "/streams") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const history = createMemoryHistory({ initialEntries: [withSavedScope(url)] });
  const router = createAppRouter(history);
  const view = render(
    <QueryClientProvider client={client}>
      <App router={router} />
    </QueryClientProvider>,
  );
  return { ...view, router, history };
}
