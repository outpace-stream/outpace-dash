import type { Plugin } from "vite";

import { mockPlayAnswer } from "./play.ts";

/** Serves the Play page's synthetic engine answers (see `play.ts`) when `OUTPACE_DASH_MOCK=1`. */
export function mockPlayApi(): Plugin {
  const handler = (
    req: { url?: string; method?: string },
    res: {
      statusCode: number;
      setHeader: (k: string, v: string) => void;
      end: (body?: string) => void;
    },
    next: () => void,
  ) => {
    const answer = mockPlayAnswer(req.method ?? "GET", req.url ?? "");
    if (answer === null) return next();
    res.statusCode = answer.status;
    const type = answer.contentType ?? "application/json";
    res.setHeader("Content-Type", type);
    for (const [name, value] of Object.entries(answer.headers ?? {})) res.setHeader(name, value);
    if (answer.body === undefined) return res.end();
    res.end(type === "application/json" ? JSON.stringify(answer.body) : String(answer.body));
  };
  return {
    name: "outpace-dash-mock-play",
    configureServer(server) {
      server.middlewares.use(handler);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handler);
    },
  };
}
