import { execFileSync } from "node:child_process";
import { defineConfig, devices } from "@playwright/test";

/**
 * CI uses the fixed port 4173. Locally every run picks a free port, so it never reuses a preview
 * server another checkout left running (and silently tests that build). The choice is passed on
 * through the environment, because each Playwright worker evaluates this file again.
 */
function freePort(): number {
  const out = execFileSync(process.execPath, [
    "-e",
    'const s=require("node:net").createServer().listen(0,"127.0.0.1",()=>{process.stdout.write(String(s.address().port));s.close()})',
  ]);
  return Number(out.toString());
}

if (!process.env.CI && !process.env.OUTPACE_DASH_E2E_PORT) {
  process.env.OUTPACE_DASH_E2E_PORT = String(freePort());
}
const port = process.env.CI ? 4173 : Number(process.env.OUTPACE_DASH_E2E_PORT);

/**
 * Layout smoke tests against the production build (`pnpm build` first), served by `vite preview`
 * with the synthetic engine list (OUTPACE_DASH_MOCK=1).
 */
export default defineConfig({
  testDir: "e2e",
  outputDir: "test-results",
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    ...devices["Desktop Chrome"],
  },
  webServer: {
    command: `vite preview --host 127.0.0.1 --port ${port} --strictPort`,
    env: { OUTPACE_DASH_MOCK: "1" },
    url: `http://127.0.0.1:${port}/overview`,
    reuseExistingServer: false,
  },
});
