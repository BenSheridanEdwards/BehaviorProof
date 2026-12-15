import { defineConfig } from "@playwright/test";

const port = Number(process.env.SAMPLE_PORT ?? 5173);
const vite = "node node_modules/vite/bin/vite.js";

// The dev server by default; SAMPLE_SERVER=preview serves a production build.
const server =
  process.env.SAMPLE_SERVER === "preview"
    ? `${vite} build && ${vite} preview --port ${port} --strictPort`
    : `${vite} --port ${port} --strictPort`;

export default defineConfig({
  testDir: "e2e",
  // The one line that records each test's browser code for BehaviorProof.
  tsconfig: "./node_modules/behaviorproof/playwright.tsconfig.json",
  use: {
    baseURL: `http://localhost:${port}`,
    ...(process.env.PLAYWRIGHT_CHROMIUM
      ? { launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM } }
      : {}),
  },
  webServer: {
    command: server,
    url: `http://localhost:${port}`,
    reuseExistingServer: false,
  },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
});
