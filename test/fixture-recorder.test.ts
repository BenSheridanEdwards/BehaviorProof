import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { resolve } from "node:path";
import { test } from "vitest";
import { buildEvidence, rawDumpSchema } from "../fixture/recorder/evidence.js";

for (const [title, action, reason] of [
  [
    "one document and successful snapshots keep evidence complete",
    "",
    undefined,
  ],
  [
    "a second navigation loses a document and marks evidence incomplete",
    'page.emit("framenavigated", page.mainFrame());',
    "browser-incomplete",
  ],
  [
    "a failed server snapshot marks evidence incomplete",
    "serverUnavailable = true;",
    "server-unavailable",
  ],
] as const) {
  test(title, async (t) => {
    const root = process.cwd();
    await mkdir(".scratch", { recursive: true });
    const directory = await mkdtemp(resolve(".scratch/fixture-recorder-"));
    t.onTestFinished(() => rm(directory, { recursive: true, force: true }));
    await writeFile(
      `${directory}/playwright.config.mjs`,
      `export default {
        testDir: ".", workers: 1, retries: 0, reporter: "line",
        projects: [{ name: "chromium", use: { browserName: "chromium" } }],
      };`,
    );
    // Run the exported fixture with fake browser and HTTP boundaries. This
    // exercises its listeners and saved dumps without launching a browser.
    await writeFile(
      `${directory}/recording.spec.ts`,
      `import { EventEmitter } from "node:events";
      import { test as base } from ${JSON.stringify(resolve("fixture/recorder/test.ts"))};

      let serverUnavailable = false;
      globalThis.fetch = async () => new Response(
        serverUnavailable ? "snapshot failed" : "[]",
        { status: serverUnavailable ? 503 : 200 },
      );
      const test = base.extend({
        page: async ({}, use) => {
          const frame = {};
          const targets = Object.assign(new EventEmitter(), {
            send: async () => ({ targetInfo: { browserContextId: "recorded" } }),
            detach: async () => {},
          });
          const context = Object.assign(new EventEmitter(), {
            pages: () => [page],
            serviceWorkers: () => [],
            newCDPSession: async () => targets,
          });
          const page = Object.assign(new EventEmitter(), {
            mainFrame: () => frame,
            context: () => context,
            workers: () => [],
            coverage: {
              startJSCoverage: async () => {},
              stopJSCoverage: async () => [],
            },
          });
          await use(page);
          serverUnavailable = false;
        },
      });
      test("records a document", async ({ page }) => {
        page.emit("framenavigated", page.mainFrame());
        ${action}
      });`,
    );
    execFileSync(
      process.execPath,
      [
        resolve("node_modules/playwright/cli.js"),
        "test",
        "--config",
        `${directory}/playwright.config.mjs`,
      ],
      { cwd: directory, encoding: "utf8" },
    );
    const rawDirectory = `${directory}/coverage/fixture/raw`;

    const dumps = await Promise.all(
      (await readdir(rawDirectory)).map(async (file) =>
        rawDumpSchema.parse(
          JSON.parse(await readFile(`${rawDirectory}/${file}`, "utf8")),
        ),
      ),
    );

    const result = buildEvidence({
      commitSha: "a".repeat(40),
      root,
      origin: "http://localhost:4183",
      headFile: () => undefined,
      executions: [{ project: "chromium", shard: "1/1" }],
      dumps,
    });

    assert.deepEqual(result.executions, [
      { project: "chromium", shard: "1/1", reported: true },
    ]);
    assert.equal(result.tests.length, 1);
    assert.equal(result.complete, reason === undefined);
    assert.deepEqual(
      result.omitted,
      reason ? [{ reason, count: 1, testId: result.tests[0]!.testId }] : [],
    );
  });
}
