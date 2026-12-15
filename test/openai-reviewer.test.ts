import assert from "node:assert/strict";
import { test } from "vitest";

import { reviewWithOpenAI, reviewBehaviours } from "../src/index.js";
import type { CaptureArtifact } from "../src/types.js";

test("requests strict structured output and validates the assessment", async () => {
  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [] },
    head: { ref: "HEAD", tests: [] },
    testChanges: [],
    prBody: "",
    diffs: [],
  };

  let requestBody: unknown;

  const fetcher: typeof fetch = async (_input, init) => {
    requestBody = JSON.parse(String(init?.body));

    return new Response(
      JSON.stringify({
        output: [
          {
            type: "message",
            content: [
              {
                type: "output_text",
                text: JSON.stringify({
                  behaviours: [],
                  gaps: [],
                  intentReviews: [],
                }),
              },
            ],
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };

  const result = await reviewWithOpenAI(capture, {
    apiKey: "test-key",
    model: "gpt-test",
    fetcher,
  });

  assert.deepEqual(result, { behaviours: [], gaps: [], intentReviews: [] });

  // SAFETY: The injected fetcher records reviewWithOpenAI's JSON request body.
  const sent = requestBody as {
    model: unknown;
    store: unknown;
    max_output_tokens: unknown;
    instructions: string;
    text: { format: { type: unknown; strict: unknown } };
  };

  assert.equal(sent.model, "gpt-test");
  assert.equal(sent.store, false);
  assert.equal(sent.max_output_tokens, 64_000);
  assert.match(
    sent.instructions,
    /code verifies them deterministically against their approved test IDs/,
  );
  assert.equal(sent.text.format.type, "json_schema");
  assert.equal(sent.text.format.strict, true);

  // Model output is untrusted: an intent outside the schema is refused, not
  // passed on to policy.
  const outOfSchema: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        output: [
          {
            type: "message",
            content: [
              {
                type: "output_text",
                text: JSON.stringify({
                  behaviours: [],
                  gaps: [],
                  intentReviews: [
                    {
                      path: "e2e/session.spec.ts",
                      testId: null,
                      classification: "approved",
                      prMatches: true,
                      rationale: "Looks fine.",
                    },
                  ],
                }),
              },
            ],
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );

  await assert.rejects(
    reviewWithOpenAI(capture, {
      apiKey: "test-key",
      fetcher: outOfSchema,
    }),
    /classification/,
  );
});

test("a numeric output text is skipped and a later string supplies the assessment", async () => {
  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [] },
    head: { ref: "HEAD", tests: [] },
    testChanges: [],
    prBody: "",
    diffs: [],
  };

  const assessment = { behaviours: [], gaps: [], intentReviews: [] };

  const result = await reviewWithOpenAI(capture, {
    apiKey: "test-key",
    fetcher: async () =>
      Response.json({
        output: [
          {
            type: "message",
            content: [
              { type: "output_text", text: 42 },
              { type: "output_text", text: JSON.stringify(assessment) },
            ],
          },
        ],
      }),
  });

  assert.deepEqual(result, assessment);
});

test("retries once on a transient failure before failing closed", async () => {
  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [] },
    head: { ref: "HEAD", tests: [] },
    testChanges: [],
    prBody: "",
    diffs: [],
  };

  let calls = 0;

  const fetcher: typeof fetch = async () => {
    calls += 1;

    if (calls === 1) return new Response("overloaded", { status: 500 });

    return new Response(
      JSON.stringify({
        output: [
          {
            type: "message",
            content: [
              {
                type: "output_text",
                text: JSON.stringify({
                  behaviours: [],
                  gaps: [],
                  intentReviews: [],
                }),
              },
            ],
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };

  const result = await reviewWithOpenAI(capture, {
    apiKey: "test-key",
    fetcher,
    retryDelayMs: 0,
  });

  assert.equal(calls, 2);
  assert.deepEqual(result, { behaviours: [], gaps: [], intentReviews: [] });

  const alwaysDown: typeof fetch = async () =>
    new Response("overloaded", { status: 500 });

  await assert.rejects(
    reviewWithOpenAI(capture, {
      apiKey: "test-key",
      fetcher: alwaysDown,
      retryDelayMs: 0,
    }),
    /OpenAI review failed \(500\)/,
  );
});

const missingOutput = "OpenAI response contained no structured output text.";

for (const [name, body, message] of [
  ["a non-object body", null, missingOutput],
  ["no message item", { output: [{ type: "reasoning" }] }, missingOutput],
  ["empty output", { output: [] }, missingOutput],
  [
    "a refusal",
    {
      output: [
        {
          type: "message",
          content: [{ type: "refusal", refusal: "Cannot review." }],
        },
      ],
    },
    "OpenAI refused the behaviour review: Cannot review.",
  ],
] as const) {
  test(`the reviewer rejects ${name} with its error text`, async () => {
    await assert.rejects(
      reviewWithOpenAI(
        {
          schemaVersion: 1,
          base: { ref: "main", tests: [] },
          head: { ref: "HEAD", tests: [] },
          testChanges: [],
          prBody: "",
          diffs: [],
        },
        { apiKey: "test-key", fetcher: async () => Response.json(body) },
      ),
      { message },
    );
  });
}

test("Anthropic rejects refusals, truncation and HTTP errors with key redaction", async () => {
  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [] },
    head: { ref: "HEAD", tests: [] },
    testChanges: [],
    prBody: "",
    diffs: [],
  };

  for (const reason of ["refusal", "max_tokens"])
    await assert.rejects(
      reviewBehaviours(capture, {
        provider: "anthropic",
        apiKey: "test-key-abc",
        fetcher: async () => Response.json({ stop_reason: reason }),
      }),
      new RegExp(`gave no usable answer.*${reason}`),
    );

  await assert.rejects(
    reviewBehaviours(capture, {
      provider: "anthropic",
      apiKey: "test-key-abc",
      fetcher: async () => new Response("test-key-abc", { status: 400 }),
    }),
    /\[key\]/,
  );
});
