import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "vitest";
import { pathToFileURL } from "node:url";
import { ESLint } from "eslint";

const eslint = new ESLint();

// The boundary errors lint reports for `code` written at `file`.
async function boundaryErrors(file: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: file });

  return result!.messages
    .filter(
      (message) =>
        message.ruleId === "@typescript-eslint/no-restricted-imports" ||
        message.ruleId === "no-restricted-globals",
    )
    .map((message) => message.message);
}

test("ESLint leaves the shared rules to Oxlint and still enforces the role walls", async () => {
  const [result] = await eslint.lintText(
    'import { reviewWithOpenAI } from "./openai-reviewer.js";\nconst _unused = 1;\nexport const r = reviewWithOpenAI;\n',
    { filePath: "src/policy.ts" },
  );

  const rules = result!.messages.map((message) => message.ruleId);
  assert.ok(rules.includes("@typescript-eslint/no-restricted-imports"));
  assert.ok(!rules.includes("@typescript-eslint/no-unused-vars"));
});

test("model output reaches policy only through the CLI's wiring", async () => {
  const value =
    'import { reviewWithOpenAI } from "./openai-reviewer.js";\nexport const r = reviewWithOpenAI;\n';

  const [error, ...rest] = await boundaryErrors("src/policy.ts", value);
  assert.match(
    error!,
    /A policy module may not import the model module openai-reviewer/,
  );
  assert.deepEqual(rest, []);
  assert.deepEqual(await boundaryErrors("src/cli.ts", value), []);

  // A type carries no runtime coupling, so it crosses.
  const type =
    'import type { reviewWithOpenAI } from "./openai-reviewer.js";\nexport type Review = typeof reviewWithOpenAI;\n';

  assert.deepEqual(await boundaryErrors("src/policy.ts", type), []);
});

test("only the entry reads the runtime config", async () => {
  const value =
    'import { resolveAssessmentRuntime } from "./runtime-config.js";\nexport const r = resolveAssessmentRuntime;\n';

  for (const [file, message] of [
    [
      "src/policy.ts",
      /A policy module may not import the config module runtime-config/,
    ],
    [
      "src/report.ts",
      /A report module may not import the config module runtime-config/,
    ],
    [
      "src/coverage.ts",
      /An evidence module may not import the config module runtime-config/,
    ],
    [
      "src/capture.ts",
      /A capture module may not import the config module runtime-config/,
    ],
    [
      "src/openai-reviewer.ts",
      /A model module may not import the config module runtime-config/,
    ],
    [
      "src/artifact.ts",
      /A base module may not import the config module runtime-config/,
    ],
  ] as const) {
    const errors = await boundaryErrors(file, value);
    assert.equal(errors.length, 1, file);
    assert.match(errors[0]!, message);
  }

  assert.deepEqual(await boundaryErrors("src/cli.ts", value), []);
  assert.deepEqual(await boundaryErrors("src/index.ts", value), []);
});

test("the run-artifact lookup reads no disk, calls no network, and only the entry imports it", async () => {
  const disk = await boundaryErrors(
    "src/run-artifact.ts",
    'import { readFileSync } from "node:fs";\nexport const r = readFileSync;\n',
  );

  assert.equal(disk.length, 1);
  assert.match(
    disk[0]!,
    /Only cli, runtime-config, capture, agent-kit\/init-agents, claim-request, cli-output, cli-coverage, playwright touch the disk/,
  );
  assert.deepEqual(
    await boundaryErrors(
      "src/run-artifact.ts",
      'export const get = () => fetch("https://example.com");\n',
    ),
    ["Unexpected use of 'fetch'. Only model-call calls the network."],
  );

  const value =
    'import { lookupRunArtifact } from "./run-artifact.js";\nexport const l = lookupRunArtifact;\n';

  for (const [file, subject] of [
    ["src/policy.ts", "A policy"],
    ["src/report.ts", "A report"],
    ["src/coverage.ts", "An evidence"],
    ["src/capture.ts", "A capture"],
    ["src/openai-reviewer.ts", "A model"],
    ["src/results.ts", "A base"],
    ["src/runtime-config.ts", "A config"],
  ] as const) {
    const errors = await boundaryErrors(file, value);
    assert.equal(errors.length, 1, file);
    assert.match(
      errors[0]!,
      new RegExp(
        `${subject} module may not import the lookup module run-artifact`,
      ),
    );
  }

  assert.deepEqual(await boundaryErrors("src/cli.ts", value), []);
  assert.deepEqual(await boundaryErrors("src/index.ts", value), []);
});

test("a stage never imports a later stage or the entry points", async () => {
  for (const [file, target, message] of [
    [
      "src/capture.ts",
      "./policy.js",
      /capture module may not import the policy module policy/,
    ],
    [
      "src/extract.ts",
      "./report",
      /capture module may not import the report module report/,
    ],
    [
      "src/contract.ts",
      "./inventory.js",
      /policy module may not import the report module inventory/,
    ],
    [
      "src/english.ts",
      "./contract.js",
      /base module may not import the policy module contract/,
    ],
    [
      "src/report.ts",
      "./cli.js",
      /report module may not import the entry module cli/,
    ],
    [
      "src/agent-kit/init-agents.ts",
      "../policy.js",
      /kit module may not import the policy module policy/,
    ],
  ] as const) {
    const errors = await boundaryErrors(
      file,
      `import * as planted from "${target}";\nexport const p = planted;\n`,
    );

    assert.equal(errors.length, 1, `${file} -> ${target}`);
    assert.match(errors[0]!, message);
  }

  // A later stage may import an earlier one.
  assert.deepEqual(
    await boundaryErrors(
      "src/report.ts",
      'import * as policy from "./policy.js";\nexport const p = policy;\n',
    ),
    [],
  );
});

test("only the I/O modules touch the disk or run processes, and only the model reviewer calls the network", async () => {
  for (const specifier of [
    "node:fs",
    "fs",
    "node:fs/promises",
    "node:child_process",
    "child_process",
    "node:https",
  ]) {
    const errors = await boundaryErrors(
      "src/policy.ts",
      `import * as io from "${specifier}";\nexport const i = io;\n`,
    );

    assert.equal(errors.length, 1, specifier);
    assert.match(
      errors[0]!,
      /Only cli, runtime-config, capture, agent-kit\/init-agents, claim-request, cli-output, cli-coverage, playwright touch the disk/,
    );
  }

  const fs =
    'import { readFileSync } from "node:fs";\nexport const r = readFileSync;\n';

  assert.deepEqual(await boundaryErrors("src/runtime-config.ts", fs), []);

  const call = 'export const get = () => fetch("https://example.com");\n';
  assert.deepEqual(await boundaryErrors("src/report.ts", call), [
    "Unexpected use of 'fetch'. Only model-call calls the network.",
  ]);
  assert.deepEqual(await boundaryErrors("src/openai-reviewer.ts", call), [
    "Unexpected use of 'fetch'. Only model-call calls the network.",
  ]);
  assert.deepEqual(await boundaryErrors("src/model-call.ts", call), []);
});

test("lint refuses to start when a module in src/ has no role", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "behaviorproof-boundaries-"));
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, "src"));
  writeFileSync(path.join(root, "src", "stray.ts"), "export {};\n");
  const config = pathToFileURL(path.resolve("eslint.config.js")).href;

  const run = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", `await import(${JSON.stringify(config)});`],
    {
      cwd: root,
      encoding: "utf8",
    },
  );

  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /src\/stray\.ts has no role in eslint\.config\.js/);
});

test("the package never imports from outside src/", async () => {
  for (const [file, specifier] of [
    ["src/report.ts", "../test/temp-dir.js"],
    ["src/cli.ts", "../scripts/check-rules.js"],
    ["src/agent-kit/init-agents.ts", "../../fixture/server.mjs"],
    ["src/types.ts", "../dist/index.js"],
  ] as const) {
    const errors = await boundaryErrors(
      file,
      `import { x } from "${specifier}";\nexport const y = x;\n`,
    );

    assert.equal(errors.length, 1, `${file} → ${specifier}`);
    assert.match(errors[0]!, /src\/ is the package/);
  }

  // A module inside the agent kit still reaches the rest of src/.
  assert.deepEqual(
    await boundaryErrors(
      "src/agent-kit/init-agents.ts",
      'import { x } from "./skeletons.js";\nexport const y = x;\n',
    ),
    [],
  );
});
