import { defineConfig } from "@playwright/test";

const port = Number(process.env.FIXTURE_PORT ?? 4173);

// The fixture simulation environment (fixture/server.mjs) and its E2E suite
// (fixture/e2e). BehaviorProof dogfoods itself against this suite.
export default defineConfig({
  testDir: "fixture/e2e",
  fullyParallel: true,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: `http://localhost:${port}`,
    ...(process.env.PLAYWRIGHT_CHROMIUM
      ? { launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM } }
      : {}),
  },
  webServer: {
    command: "node fixture/server.mjs",
    port,
    reuseExistingServer: !process.env.CI,
  },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
});
