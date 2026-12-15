import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "vitest";

import { parseConfig, parseLocalConfig } from "../src/artifact.js";
import { resolveAssessmentRuntime } from "../src/index.js";
import type { CaptureArtifact } from "../src/types.js";
import { tempDir } from "./temp-dir.js";

// A throwaway repository with an optional committed config and local key file.
function repository(
  t: TestContext,
  files: { config?: unknown; local?: unknown } = {},
) {
  const cwd = tempDir(t, "behaviorproof-runtime-");
  mkdirSync(path.join(cwd, ".behaviorproof"));

  if (files.config !== undefined)
    writeFileSync(
      path.join(cwd, ".behaviorproof/config.json"),
      JSON.stringify(files.config),
    );

  if (files.local !== undefined)
    writeFileSync(
      path.join(cwd, ".behaviorproof/local.json"),
      JSON.stringify(files.local),
    );

  return cwd;
}

function config(assessment: {
  enabled?: boolean;
  model?: string;
  provider?: "openai" | "anthropic";
}) {
  return { playwrightImports: ["@playwright/test"], assessment };
}

test("parseConfig accepts optional assessment settings and defaults them off", () => {
  const configured = parseConfig(config({ enabled: true, model: "gpt-6" }));
  assert.deepEqual(configured.assessment, { enabled: true, model: "gpt-6" });

  const bare = parseConfig({ playwrightImports: ["@playwright/test"] });
  assert.deepEqual(bare.assessment, { enabled: false });
});

test("parseConfig rejects an API key in the committed config", () => {
  assert.throws(
    () =>
      parseConfig({
        playwrightImports: ["@playwright/test"],
        openaiApiKey: "sk-should-not-be-here",
      }),
    /Invalid BehaviorProof config/,
  );
  assert.throws(
    () =>
      parseConfig({
        playwrightImports: ["@playwright/test"],
        assessment: { openaiApiKey: "sk-should-not-be-here" },
      }),
    /Invalid BehaviorProof config/,
  );
});

test("parseLocalConfig accepts only the API key field", () => {
  assert.deepEqual(parseLocalConfig({ openaiApiKey: " sk-test\n" }), {
    openaiApiKey: "sk-test",
  });
  assert.throws(
    () => parseLocalConfig({ openaiApiKey: "sk-test", model: "nope" }),
    /Invalid BehaviorProof local config/,
  );
});

test("with no config, no local file, and no env, the assessment is off", (t) => {
  assert.deepEqual(resolveAssessmentRuntime({ cwd: repository(t), env: {} }), {
    provider: "openai",
    agent: "none",
  });
});

test("env wins over the local file and the committed config", (t) => {
  const cwd = repository(t, {
    config: config({ enabled: false, model: "config-model" }),
    local: { openaiApiKey: "sk-local" },
  });

  const runtime = resolveAssessmentRuntime({
    cwd,
    env: {
      OPENAI_API_KEY: "sk-env",
      BEHAVIORPROOF_MODEL: "env-model",
      BEHAVIORPROOF_ASSESSMENT: "1",
    },
  });

  assert.deepEqual(runtime, {
    provider: "openai",
    agent: "required",
    model: "env-model",
    apiKey: "sk-env",
  });
});

test("the committed config and local key apply when env is empty", (t) => {
  const cwd = repository(t, {
    config: config({ enabled: true, model: "config-model" }),
    local: { openaiApiKey: "sk-local" },
  });

  // The report action sets these to "" when its inputs are not given.
  const runtime = resolveAssessmentRuntime({
    cwd,
    env: { OPENAI_API_KEY: "", BEHAVIORPROOF_MODEL: "" },
  });

  assert.deepEqual(runtime, {
    provider: "openai",
    agent: "required",
    model: "config-model",
    apiKey: "sk-local",
  });
});

test("an explicit agent mode wins over env and config", (t) => {
  const enabled = repository(t, { config: config({ enabled: true }) });
  assert.equal(
    resolveAssessmentRuntime({
      cwd: enabled,
      agent: "none",
      env: { BEHAVIORPROOF_ASSESSMENT: "1" },
    }).agent,
    "none",
  );

  const disabled = repository(t, { config: config({ enabled: false }) });
  assert.deepEqual(
    resolveAssessmentRuntime({ cwd: disabled, agent: "required", env: {} }),
    { agent: "required", provider: "openai" },
  );
});

test("BEHAVIORPROOF_ASSESSMENT can turn a committed setting off", (t) => {
  const cwd = repository(t, { config: config({ enabled: true }) });
  assert.equal(
    resolveAssessmentRuntime({
      cwd,
      env: { BEHAVIORPROOF_ASSESSMENT: "off" },
    }).agent,
    "none",
  );
});

test("an unreadable BEHAVIORPROOF_ASSESSMENT value fails instead of turning the assessment off", (t) => {
  assert.throws(
    () =>
      resolveAssessmentRuntime({
        cwd: repository(t),
        env: { BEHAVIORPROOF_ASSESSMENT: "ture" },
      }),
    /Invalid BEHAVIORPROOF_ASSESSMENT value "ture"/,
  );
});

test("report fails as an analysis failure when config turns the assessment on without a key", (t) => {
  const cwd = repository(t, { config: config({ enabled: true }) });
  const captureFile = path.join(cwd, "capture.json");

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [] },
    head: { ref: "HEAD", tests: [] },
    testChanges: [],
    prBody: "## Behaviour changes\n\nNone",
    diffs: [],
  };

  writeFileSync(captureFile, JSON.stringify(capture));
  // Strip inherited keys so the test never reaches the network.
  const env = { ...process.env };
  delete env.OPENAI_API_KEY;
  delete env.BEHAVIORPROOF_ASSESSMENT;

  const result = spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      path.resolve("src/cli.ts"),
      "report",
      "--capture",
      captureFile,
      "--out",
      path.join(cwd, "report"),
      "--cwd",
      cwd,
    ],
    { cwd: path.resolve("."), encoding: "utf8", env },
  );

  assert.equal(result.status, 2, result.stdout);
  assert.match(result.stderr, /An API key is required/);
});

test("parseConfig accepts an optional reach map and defaults it to empty", () => {
  const configured = parseConfig({
    playwrightImports: ["@playwright/test"],
    reach: { "src/sessions/": ["session-list", "session-heading"] },
  });

  assert.deepEqual(configured.reach, {
    "src/sessions/": ["session-list", "session-heading"],
  });
  assert.deepEqual(
    parseConfig({ playwrightImports: ["@playwright/test"] }).reach,
    {},
  );

  for (const reach of [
    { "src/": "session-list" },
    { "src/": [""] },
    { "": ["session-list"] },
  ])
    assert.throws(
      () => parseConfig({ playwrightImports: ["@playwright/test"], reach }),
      /Invalid BehaviorProof config/,
    );
  assert.throws(
    () =>
      parseConfig({
        playwrightImports: ["@playwright/test"],
        reaches: {},
      }),
    /Invalid BehaviorProof config/,
  );
});

for (const source of ["null", "", '{"playwrightImports": 3}']) {
  test(`the runtime reads defaults and names the reason for malformed config ${source}`, (t) => {
    const cwd = repository(t);
    writeFileSync(path.join(cwd, ".behaviorproof/config.json"), source);
    const runtime = resolveAssessmentRuntime({ cwd, env: {} });
    assert.equal(runtime.agent, "none");
    assert.equal(runtime.model, undefined);
    assert.match(runtime.configUnread ?? "", /expected|JSON/i);
    assert.ok(runtime.configUnread!.length <= 200);
  });
}

test("the runtime rejects malformed local.json and names the file", (t) => {
  const cwd = repository(t, { local: null });
  assert.throws(
    () => resolveAssessmentRuntime({ cwd, env: {} }),
    /Invalid BehaviorProof local config in \.behaviorproof\/local\.json:/,
  );
  writeFileSync(path.join(cwd, ".behaviorproof/local.json"), "");
  assert.throws(
    () => resolveAssessmentRuntime({ cwd, env: {} }),
    /Invalid BehaviorProof local config in \.behaviorproof\/local\.json:.*Unexpected end of JSON input/,
  );
});

test("an unread reach map keeps assessment settings without a runtime note", (t) => {
  const cwd = repository(t, {
    config: { ...config({ enabled: true, model: "chosen" }), reach: 3 },
  });

  assert.deepEqual(resolveAssessmentRuntime({ cwd, env: {} }), {
    provider: "openai",
    agent: "required",
    model: "chosen",
  });
});

test("provider precedence rejects typos and keeps keys separate", (t) => {
  const cwd = repository(t, { config: config({ provider: "anthropic" }) });

  const runtime = (env: NodeJS.ProcessEnv = {}) =>
    resolveAssessmentRuntime({ cwd, env });

  assert.equal(runtime().provider, "anthropic");
  assert.equal(runtime({ ANTHROPIC_API_KEY: "env-key" }).apiKey, "env-key");
  assert.equal(
    runtime({ BEHAVIORPROOF_PROVIDER: "openai" }).provider,
    "openai",
  );
  assert.equal(runtime({ OPENAI_API_KEY: "other" }).apiKey, undefined);
  assert.throws(
    () => runtime({ BEHAVIORPROOF_PROVIDER: "mistral" }),
    /openai.*anthropic/,
  );

  for (const assessment of [
    { provider: "mistral" },
    { anthropicApiKey: "secret" },
  ])
    assert.ok(
      resolveAssessmentRuntime({
        cwd: repository(t, { config: { assessment } }),
        env: {},
      }).configUnread,
    );
});

test("each provider reads only its own environment and local key", (t) => {
  for (const provider of ["openai", "anthropic"] as const) {
    const own = provider === "openai" ? "openaiApiKey" : "anthropicApiKey";
    const other = provider === "openai" ? "anthropicApiKey" : "openaiApiKey";

    const variable =
      provider === "openai" ? "OPENAI_API_KEY" : "ANTHROPIC_API_KEY";

    const foreign =
      provider === "openai" ? "ANTHROPIC_API_KEY" : "OPENAI_API_KEY";

    const cwd = repository(t, {
      config: config({ provider }),
      local: { [own]: "local-own", [other]: "local-other" },
    });

    assert.equal(
      resolveAssessmentRuntime({
        cwd,
        env: { [variable]: "env-own", [foreign]: "env-other" },
      }).apiKey,
      "env-own",
    );
    assert.equal(
      resolveAssessmentRuntime({
        cwd,
        env: { [variable]: "", [foreign]: "env-other" },
      }).apiKey,
      "local-own",
    );

    const isolated = repository(t, {
      config: config({ provider }),
      local: { [other]: "local-other" },
    });

    assert.equal(
      resolveAssessmentRuntime({
        cwd: isolated,
        env: { [foreign]: "env-other" },
      }).apiKey,
      undefined,
    );

    const runtime = resolveAssessmentRuntime({
      cwd,
      env: { BEHAVIORPROOF_PROVIDER: "  " },
    });

    assert.equal(runtime.provider, provider);
    assert.equal(runtime.agent, "none");
  }
});
