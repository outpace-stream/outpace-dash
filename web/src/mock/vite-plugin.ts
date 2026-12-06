import type { Plugin } from "vite";

import { mockBroadcastAnswer } from "./broadcasts.ts";
import { mockEngines } from "./engines.ts";

interface MockRequest {
  url?: string;
  method?: string;
}

interface MockResponse {
  statusCode: number;
  setHeader: (k: string, v: string) => void;
  end: (body?: string) => void;
}

/**
 * Serves the synthetic engine list on `/api/engines`, `/healthz`, and engine answers behind the
 * proxy prefix `/e/{engine}/...` from the Vite dev and preview servers, so the app can be
 * developed and screenshotted without a dashboard server or engines. Enabled by
 * `OUTPACE_DASH_MOCK=1`; it never ends up in the built app.
 */
export function mockApi(): Plugin {
  const handler = (req: MockRequest, res: MockResponse, next: () => void) => {
    const url = req.url ?? "";
    const path = url.split("?")[0];
    const engine = mockBroadcastAnswer(req.method ?? "GET", url);
    const answer =
      engine ??
      (path === "/api/engines"
        ? { status: 200, body: mockEngines }
        : path === "/healthz"
          ? { status: 200, body: { status: "ok", version: "mock" } }
          : null);
    if (answer === null) return next();
    res.statusCode = answer.status;
    if (answer.body === undefined) return res.end();
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(answer.body));
  };
  return {
    name: "outpace-dash-mock-api",
    configureServer(server) {
      server.middlewares.use(handler);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handler);
    },
  };
}
