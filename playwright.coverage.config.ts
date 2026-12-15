import { defineConfig } from "@playwright/test";
import base from "./playwright.config.js";

const port = Number(process.env.FIXTURE_PORT ?? 4183);
const controlPort = Number(process.env.FIXTURE_COVERAGE_PORT ?? 4184);

// Replace the base server. defineConfig(base, overrides) would start both.
export default defineConfig({
  ...base,
  workers: 1,
  fullyParallel: false,
  retries: 0,
  outputDir: "test-results/coverage",
  tsconfig: "./fixture/recorder/tsconfig.recording.json",
  use: { ...base.use, baseURL: `http://localhost:${port}` },
  webServer: {
    command:
      "node --import ./fixture/recorder/server-recorder.mjs fixture/server.mjs",
    env: {
      FIXTURE_PORT: String(port),
      FIXTURE_COVERAGE_PORT: String(controlPort),
    },
    port,
    reuseExistingServer: false,
  },
});
