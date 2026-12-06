import type { Plugin } from "vite";

import { type MockResponse as MockAnswer, mockAnswer } from "./answer.ts";
import { mockEngines } from "./engines.ts";
import { mockEventFeed } from "./events.ts";

interface MockRequest {
  url?: string;
  method?: string;
  on: (event: "close", listener: () => void) => void;
}

interface MockResponse {
  statusCode: number;
  setHeader: (k: string, v: string) => void;
  write: (chunk: string) => void;
  end: (body?: string) => void;
}

/**
 * Serves the synthetic engine list on `/api/engines`, `/healthz`, a greeting on the merged event
 * feed `/api/events`, and engine answers behind the
 * proxy prefix `/e/{engine}/...` from the Vite dev and preview servers, so the app can be
 * developed and screenshotted without a dashboard server or engines. Enabled by
 * `OUTPACE_DASH_MOCK=1`; it never ends up in the built app.
 */
export function mockApi(): Plugin {
  const handler = (req: MockRequest, res: MockResponse, next: () => void) => {
    const url = req.url ?? "";
    const path = url.split("?")[0];
    if (path === "/api/events") {
      // The merged feed's greeting, then a keep-alive comment while the page stays open.
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-store");
      res.write(mockEventFeed());
      const timer = setInterval(() => res.write(": keep-alive\n\n"), 15_000);
      req.on("close", () => clearInterval(timer));
      return;
    }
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
    res.setHeader("Content-Type", answer.contentType ?? "application/json");
    res.end(typeof answer.body === "string" ? answer.body : JSON.stringify(answer.body));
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
