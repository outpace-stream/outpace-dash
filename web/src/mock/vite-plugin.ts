import type { Plugin } from "vite";

import { type MockAnswer, mockAnswer } from "./answer.ts";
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
    const engine = mockAnswer(req.method ?? "GET", url);
    const answer: MockAnswer | null =
      engine ??
      (path === "/api/engines"
        ? { status: 200, body: mockEngines }
        : path === "/healthz"
          ? { status: 200, body: { status: "ok", version: "mock" } }
          : null);
    if (answer === null) return next();
    res.statusCode = answer.status;
    for (const [name, value] of Object.entries(answer.headers ?? {})) res.setHeader(name, value);
    if (answer.body === undefined) return res.end();
    const type = answer.contentType ?? "application/json";
    res.setHeader("Content-Type", type);
    res.end(type === "application/json" ? JSON.stringify(answer.body) : String(answer.body));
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
