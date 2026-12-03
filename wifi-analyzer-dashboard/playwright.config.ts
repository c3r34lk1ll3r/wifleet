// [M2] Browser smoke test (e2e/smoke.spec.ts): `npm run test:e2e`.
//
// If the dev servers are already running (`npm run dev:all`), they're reused
// (the test user then lands in that server's database). Otherwise this starts
// both on a throwaway database in the OS temp directory.
import { defineConfig, devices } from "@playwright/test";
import os from "node:os";
import path from "node:path";

const db = path.join(os.tmpdir(), "wifleet-e2e.db");

export default defineConfig({
  testDir: "e2e",
  timeout: 120_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:3000",
    trace: "retain-on-failure",
    // Browsers: `npx playwright install chromium`, or point at an installed
    // Chromium / Chrome with PLAYWRIGHT_CHROMIUM_PATH=/usr/bin/chromium.
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH }
      : {},
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `rm -f "${db}" "${db}-shm" "${db}-wal" && WIFLEET_DB_PATH="${db}" npm run dev:all`,
    url: "http://localhost:3000",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
