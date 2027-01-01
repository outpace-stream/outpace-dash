import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory } from "@tanstack/react-router";
import { render } from "@testing-library/react";
import { vi } from "vitest";

import { App } from "@/App";
import { withSavedScope } from "@/lib/scope";
import { mockAddresses } from "@/mock/addresses";
import { mockAnswer } from "@/mock/answer";
import { mockEngines } from "@/mock/engines";
import { mockGeoip } from "@/mock/geoip";
import { mockHistory } from "@/mock/history";
import { createAppRouter } from "@/router";

export interface FakeApi {
  health?: () => Response;
  engines?: () => Response;
  history?: (method: string, url: string) => Response;
  addresses?: (method: string, url: string, body?: string) => Response;
  geoip?: (url: string) => Response;
  /** Engine routes behind the proxy; return undefined to fall back to the mock engines. */
  engine?: (method: string, url: string, body?: string) => Response | undefined;
}

/**
 * Stubs `fetch` by URL: the dashboard health check, the engine list, and engine routes under
 * `/e/` (answered by the synthetic engines in `src/mock/` unless overridden).
 */
export function stubApi(api: FakeApi = {}) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? "GET";
    if (url.startsWith("/e/")) {
      const body = typeof init?.body === "string" ? init.body : undefined;
      const custom = api.engine?.(method, url, body);
      if (custom) return custom;
      const answer = mockAnswer(method, url, body);
      if (!answer) return new Response("not found", { status: 404 });
      if (answer.body === undefined) return new Response(null, { status: answer.status });
      if (typeof answer.body === "string") {
        return new Response(answer.body, {
          status: answer.status,
          headers: { ...answer.headers, "Content-Type": answer.contentType ?? "text/plain" },
        });
      }
      return Response.json(answer.body, { status: answer.status, headers: answer.headers });
    }
    if (url.startsWith("/healthz")) {
      return api.health?.() ?? Response.json({ status: "ok", version: "0.1.0" });
    }
    if (url.startsWith("/api/engines")) {
      return api.engines?.() ?? Response.json(mockEngines);
    }
    if (url.startsWith("/api/addresses")) {
      const body = typeof init?.body === "string" ? init.body : undefined;
      if (api.addresses) return api.addresses(method, url, body);
      const answer = mockAddresses("", method, url, body);
      return Response.json(answer.body, { status: answer.status });
    }
    if (url.startsWith("/api/geoip")) {
      return api.geoip?.(url) ?? Response.json(mockGeoip(url));
    }
    if (url.startsWith("/api/history")) {
      return api.history?.(method, url) ?? Response.json(mockHistory());
    }
    return new Response("not found", { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
/** Renders the whole app at `url`, restoring the saved scope as `main.tsx` does. */
export function renderApp(url = "/overview") {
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
