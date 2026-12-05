import { defineConfig, devices } from "@playwright/test";

const apiPort = Number(process.env.VIGIL_E2E_API_PORT ?? "8787");
const webPort = Number(process.env.VIGIL_E2E_WEB_PORT ?? "3000");
const apiUrl = `http://127.0.0.1:${apiPort}`;
const webUrl = `http://127.0.0.1:${webPort}`;

export default defineConfig({
  testDir: "./e2e",
  testMatch: /.*\.e2e\.ts/,
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "line" : "list",
  use: {
    baseURL: webUrl,
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: [
    {
      command: "bun e2e/fixture-server.ts",
      url: `${apiUrl}/v1/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
      env: {
        VIGIL_E2E_API_PORT: String(apiPort),
      },
    },
    {
      command: process.env.CI
        ? `bun x next start --hostname 127.0.0.1 --port ${webPort}`
        : `bun x next dev --hostname 127.0.0.1 --port ${webPort}`,
      url: `${webUrl}/bulgular`,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      env: {
        NEXT_TELEMETRY_DISABLED: "1",
        NEXT_PUBLIC_VIGIL_MOCK_API: "0",
        VIGIL_API_URL: apiUrl,
      },
    },
  ],
});
