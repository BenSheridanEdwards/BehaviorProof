import assert from "node:assert/strict";
import { test } from "vitest";
import { reviewWithOpenAI } from "../src/index.js";

test("failed model calls redact every echoed authorisation key", async () => {
  await assert.rejects(
    reviewWithOpenAI(
      JSON.parse(
        '{"schemaVersion":1,"base":{"ref":"main","tests":[]},"head":{"ref":"HEAD","tests":[]},"testChanges":[],"prBody":"","diffs":[]}',
      ),
      {
        apiKey: "test-key-123",
        retryDelayMs: 0,
        fetcher: async (_input, init) =>
          new Response(
            String(new Headers(init?.headers).get("authorization")),
            {
              status: 500,
            },
          ),
      },
    ),
    (error: Error) => {
      assert.match(error.message, /\[key\]/);
      assert.ok(!error.message.includes("test-key-123"));

      return true;
    },
  );
});
