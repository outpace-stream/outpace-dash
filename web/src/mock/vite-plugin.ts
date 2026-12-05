import type { Plugin } from "vite";

import { mockEngines } from "./engines.ts";

/**
 * Serves the synthetic engine list on `/api/engines` (and `/healthz`) from the Vite dev and preview servers, so
 * the shell can be developed and screenshotted without a dashboard server. Enabled by
 * `OUTPACE_DASH_MOCK=1`; it never ends up in the built app.
 */
export function mockApi(): Plugin {
  const handler = (
    req: { url?: string },
    res: { setHeader: (k: string, v: string) => void; end: (body: string) => void },
    next: () => void,
  ) => {
    const path = req.url?.split("?")[0];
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
