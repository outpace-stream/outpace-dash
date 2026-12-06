import { fileURLToPath, URL } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

import { mockApi } from "./src/mock/vite-plugin.ts";

// OUTPACE_DASH_MOCK=1 serves synthetic /api/engines and /healthz (dev and preview only).
const mock = process.env.OUTPACE_DASH_MOCK === "1";
// `pnpm dev` talks to a locally running dashboard server for its API.
const backend = "http://127.0.0.1:8080";

export default defineConfig({
  plugins: [react(), tailwindcss(), ...(mock ? [mockApi()] : [])],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  server: {
    proxy: {
      // No changeOrigin: the server checks that Origin matches Host on POST, PUT and DELETE.
      ...(mock ? {} : { "/healthz": backend, "/api": backend, "^/e(/|$)": backend }),
    },
  },
  build: {
    // Hashed files land in /assets/, which the server serves with immutable caching.
    assetsDir: "assets",
    // In kB of minified output. The largest chunk is hls.js (about 580 kB, 180 kB gzip), loaded
    // only when the player opens; the full build is deliberate (see `loadHls` in Player.tsx). The
    // app entry stays under 500 kB. Raise this only after weighing the bundle-size cost.
    chunkSizeWarningLimit: 600,
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    css: false,
  },
});
