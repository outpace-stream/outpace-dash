import type { Plugin } from "vite";

import { mockAddresses, mockAddressSession } from "./addresses.ts";
import { type MockResponse as MockAnswer, mockAnswer } from "./answer.ts";
import { mockEngines } from "./engines.ts";
import { mockFeedSession } from "./events.ts";
import { mockGeoip } from "./geoip.ts";
import { mockHistoryDelete, mockHistoryFor, mockHistorySession } from "./history.ts";

interface MockRequest {
  url?: string;
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
  on(event: "close" | "end", listener: () => void): void;
  on(event: "data", listener: (chunk: unknown) => void): void;
}

interface MockResponse {
  statusCode: number;
  setHeader: (k: string, v: string) => void;
  write: (chunk: string) => void;
  end: (body?: string) => void;
}

function send(res: MockResponse, answer: MockAnswer) {
  res.statusCode = answer.status;
  for (const [name, value] of Object.entries(answer.headers ?? {})) res.setHeader(name, value);
  if (answer.body === undefined) return res.end();
  res.setHeader("Content-Type", answer.contentType ?? "application/json");
  res.end(typeof answer.body === "string" ? answer.body : JSON.stringify(answer.body));
}

/**
 * Serves the synthetic engine list on `/api/engines`, `/healthz`, a moving merged event feed on
 * `/api/events` (see `events.ts`), the play history on `/api/history` (see `history.ts`),
 * saved link addresses on `/api/addresses` (see `addresses.ts`), and
 * engine answers behind the
 * proxy prefix `/e/{engine}/...` from the Vite dev and preview servers, so the app can be
 * developed and screenshotted without a dashboard server or engines. Enabled by
 * `OUTPACE_DASH_MOCK=1`; it never ends up in the built app.
 */
export function mockApi(): Plugin {
  const handler = (req: MockRequest, res: MockResponse, next: () => void) => {
    const url = req.url ?? "";
    const path = url.split("?")[0] ?? "";
    if (path === "/api/events") {
      // The merged feed's greeting, then once a second the live engine's snapshot and the
      // requested streams' detail, until the page closes the connection.
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-store");
      // Tests set the cookie `outpace-dash-mock-feed=idle` for a feed whose data never changes.
      const cookie = String(req.headers?.cookie ?? "");
      const session = mockFeedSession(url, {
        idle: /(?:^|;\s*)outpace-dash-mock-feed=idle/.test(cookie),
      });
      res.write(session.greeting());
      const timer = setInterval(() => res.write(session.tick()), 1_000);
      req.on("close", () => clearInterval(timer));
      return;
    }
    const method = req.method ?? "GET";
    const addresses = (body?: string) =>
      mockAddresses(mockAddressSession(String(req.headers?.cookie ?? "")), method, url, body);
    // Property, list and address writes read their JSON body; nothing else here needs one.
    if (
      (method === "PATCH" || method === "POST") &&
      /^(?:\/e\/[^/]+\/(?:properties|lists)|\/api\/addresses$)/.test(path)
    ) {
      let body = "";
      req.on("data", (chunk) => {
        body += String(chunk);
      });
      req.on("end", () => {
        const answer = path === "/api/addresses" ? addresses(body) : mockAnswer(method, url, body);
        if (!answer) return next();
        send(res, answer);
      });
      return;
    }
    const historySession = () => mockHistorySession(String(req.headers?.cookie ?? ""));
    const engine = mockAnswer(method, url);
    const answer: MockAnswer | null =
      engine ??
      (path === "/api/engines"
        ? { status: 200, body: mockEngines }
        : path === "/api/addresses"
          ? addresses()
          : path === "/api/history"
            ? method === "DELETE"
              ? mockHistoryDelete(historySession(), url)
              : { status: 200, body: mockHistoryFor(historySession(), url) }
            : path === "/api/geoip"
              ? { status: 200, body: mockGeoip(url) }
              : path === "/healthz"
                ? { status: 200, body: { status: "ok", version: "mock" } }
                : null);
    if (answer === null) return next();
    send(res, answer);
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
