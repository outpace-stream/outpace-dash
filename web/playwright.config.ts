import { defineConfig, devices } from "@playwright/test";

const port = 4173;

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
    url: `http://127.0.0.1:${port}/streams`,
    reuseExistingServer: !process.env.CI,
  },
});
