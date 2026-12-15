import { defineConfig } from "@playwright/test";

const port = 3217;

// Runs against a dev server on real testnet. Set E2E_URL to use a server that is already running.
// E2E_BROWSER picks the browser channel, for example chrome; unset it to use Playwright's own Chromium.
const running = process.env.E2E_URL;
export default defineConfig({
  testDir: "e2e",
  timeout: 600_000,
  expect: { timeout: 120_000 },
  workers: 1,
  reporter: "list",
  use: {
    baseURL: running ?? `http://localhost:${port}`,
    viewport: { width: 1280, height: 900 },
    ...(process.env.E2E_BROWSER ? { channel: process.env.E2E_BROWSER } : {}),
  },
  ...(running
    ? {}
    : {
        webServer: {
          command: `npx next dev -p ${port}`,
          url: `http://localhost:${port}/open`,
          timeout: 180_000,
          reuseExistingServer: true,
        },
      }),
});
