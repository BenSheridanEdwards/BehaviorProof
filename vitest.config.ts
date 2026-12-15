import { defineConfig } from "vitest/config";

// test/github-e2e.test.ts runs as four projects so its shards run in parallel;
// see test/github-e2e-shard.ts.
const SLOW_FILE = "test/github-e2e.test.ts";

const shard = (name: string) => ({
  extends: true,
  test: {
    name: `github-e2e-${name}`,
    include: [SLOW_FILE],
    env: { GITHUB_E2E_SHARD: name },
  },
});

export default defineConfig({
  test: {
    pool: "forks",
    // No timeout for tests or hooks, so a slow machine never fails a test
    // that would pass.
    testTimeout: 0,
    hookTimeout: 0,
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["test/*.test.ts"],
          exclude: [SLOW_FILE],
        },
      },
      shard("approval-0"),
      shard("approval-1"),
      shard("rest-0"),
      shard("rest-1"),
    ],
  },
});
