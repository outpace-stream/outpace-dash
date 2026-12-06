import type { Plugin } from "vite";

import { mockEngines } from "./engines.ts";
import { opsMockResponse } from "./ops.ts";

/**
 * Serves the synthetic engine list on `/api/engines` (and `/healthz`) from the Vite dev and preview servers, so
 * the shell can be developed and screenshotted without a dashboard server. Enabled by
 * `OUTPACE_DASH_MOCK=1`; it never ends up in the built app.
 */
export function mockApi(): Plugin {
  const handler = (
    req: { url?: string; method?: string },
    res: {
      statusCode: number;
      setHeader: (k: string, v: string) => void;
      end: (body?: string) => void;
    },
    next: () => void,
  ) => {
    const path = req.url?.split("?")[0];
    const engineRoute = path?.match(/^\/e\/([a-z0-9-]+)(\/.*)$/);
    if (engineRoute) {
      const reply = opsMockResponse(
        req.method ?? "GET",
        engineRoute[1] ?? "",
        engineRoute[2] ?? "",
      );
      if (reply === null) return next();
      res.statusCode = reply.status;
      if (reply.body === undefined) return res.end();
      const text = typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body);
      res.setHeader("Content-Type", reply.contentType ?? "application/json");
      return res.end(text);
    }
    const body =
      path === "/api/engines"
        ? mockEngines
        : path === "/healthz"
          ? { status: "ok", version: "mock" }
          : null;
    if (body === null) return next();
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(body));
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
