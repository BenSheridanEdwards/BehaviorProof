// The shipped Playwright recorder is a guest in the user's test run
// (ADR 0023). Whatever fails inside it, the user's test keeps its own result
// and the recording reads as incomplete, never as complete. It also keeps
// only the scripts the reader could link to app code.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { test } from "vitest";
import { stableTestId } from "../src/extract.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const cli = path.join(root, "bin/behaviorproof.mjs");

// Only the fixture's own repository: a hook's Git variables would send these
// commands to the caller's repository.
const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([name]) =>
      !execFileSync("git", ["rev-parse", "--local-env-vars"], {
        encoding: "utf8",
      })
        .split("\n")
        .includes(name),
  ),
);

const ORIGIN = "http://localhost:5173";
const OTHER = "http://cdn.example.test";
const USER_ERROR = "the user's own assertion failed";
const WARNING = /BehaviorProof recorder: /g;

const component = `import { useState } from "react";

// The checkout page.
export function Checkout() {
  const [paid, setPaid] = useState(false);

  return (
    <main>
      <h1>Checkout</h1>
      <button onClick={() => setPaid(true)}>Pay</button>
      {paid ? <p role="status">Payment complete</p> : null}
    </main>
  );
}
`;

// What Vite serves for a TSX file: built JavaScript with an inline map.
function built(source: string): string {
  return ts.transpileModule(source, {
    fileName: "Checkout.tsx",
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      inlineSourceMap: true,
      inlineSources: true,
    },
  }).outputText;
}

type Served = { url: string; source: string };

function covered({ url, source }: Served) {
  return {
    url,
    source,
    functions: [
      {
        functionName: "",
        isBlockCoverage: false,
        ranges: [{ startOffset: 0, endOffset: source.length, count: 1 }],
      },
    ],
  };
}

const checkout: Served = {
  url: `${ORIGIN}/src/Checkout.tsx`,
  source: built(component),
};

// What the recorder stored for a script before this change.
const kept = (served: Served, sourceMap?: string) => ({
  url: served.url,
  functions: covered(served).functions,
  text: served.source,
  ...(sourceMap ? { sourceMap } : {}),
});

// A third-party script, as a page loads from a CDN: large, with a map.
const widget: Served = {
  url: `${OTHER}/widget.js`,
  source: `${"window.widget = (window.widget || 0) + 1;\n".repeat(400)}//# sourceMappingURL=widget.js.map\n`,
};

const widgetMap = JSON.stringify({
  version: 3,
  sources: ["widget.ts"],
  sourcesContent: ["export {};\n"],
  mappings: "AAAA",
});

// How the fake page fails. Each one is a fault a real browser or disk can
// give the recorder.
type Faults = {
  cdpSession?: boolean;
  // A call that rejects, one that never settles, as on a busy page, or a
  // healthy one that takes half a second, as on a large page.
  stopCoverage?: "reject" | "hang" | "slow";
  detach?: "reject" | "hang";
  mapFetch?: "hang";
};

type Shop = {
  cwd: string;
  put: (file: string, text: string) => void;
  commit: (message: string) => string;
  base: string;
};

function shop(t: { onTestFinished: (fn: () => void) => void }): Shop {
  mkdirSync(path.join(root, ".scratch"), { recursive: true });

  const cwd = realpathSync(
    mkdtempSync(path.join(root, ".scratch/playwright-recorder-safety-")),
  );

  t.onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));

  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();

  const put = (file: string, text: string) => {
    mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    writeFileSync(path.join(cwd, file), text);
  };

  git("init", "-q", "-b", "main");
  git("config", "user.name", "Recorder test");
  git("config", "user.email", "recorder-test@example.invalid");
  put(".gitignore", "test-results/\nbefore/\nrecord-*/\n");
  put("package.json", '{ "name": "shop", "private": true }\n');
  put("src/Checkout.tsx", component);
  put("e2e/checkout.spec.ts", "");

  const commit = (message: string) => {
    git("add", ".");
    git("commit", "-qm", message);

    return git("rev-parse", "HEAD");
  };

  // Coverage reads the head commit's tree.
  return { cwd, put, commit, base: commit("checkout") };
}

function config(
  cwd: string,
  options: {
    baseURL?: boolean;
    workers?: number;
    retries?: number;
    timeout?: number;
    globalSetup?: string;
  } = {},
) {
  writeFileSync(
    path.join(cwd, "playwright.config.mjs"),
    `export default {
      testDir: "e2e", workers: ${options.workers ?? 1}, retries: ${options.retries ?? 0},
      ${options.timeout ? `timeout: ${options.timeout},` : ""}
      ${options.workers && options.workers > 1 ? "fullyParallel: true," : ""}
      ${options.globalSetup ? `globalSetup: ${JSON.stringify(options.globalSetup)},` : ""}
      tsconfig: ${JSON.stringify(path.join(root, "playwright.tsconfig.json"))},
      ${options.baseURL === false ? "" : `use: { baseURL: ${JSON.stringify(ORIGIN)} },`}
      projects: [{ name: "chromium", use: { browserName: "chromium" } }],
    };`,
  );
}

// A fake page under Playwright's own page fixture, as a browser would be, so
// the recorder's page fixture gets it from context.newPage(). The recorder's
// listeners, files and folders are real.
function fakePage(cwd: string, scripts: Served[], faults: Faults = {}) {
  const maps = { [`${OTHER}/widget.js.map`]: widgetMap };

  writeFileSync(
    path.join(cwd, "e2e/fake-page.ts"),
    `import { EventEmitter } from "node:events";
import { appendFileSync } from "node:fs";
import { test as recorded } from "@playwright/test";

const faults = ${JSON.stringify(faults)};
const maps: Record<string, string> = ${JSON.stringify(maps)};
const refuse = async () => { throw new Error("the browser refused"); };
const never = () => new Promise<never>(() => {});
const fail = (fault?: string) => (fault === "hang" ? never : refuse);

export const test = recorded.extend({
  context: async ({}, use) => {
    const frame = {};
    const targets = Object.assign(new EventEmitter(), {
      send: async () => ({ targetInfo: { browserContextId: "recorded" } }),
      detach: faults.detach ? fail(faults.detach) : async () => {},
    });
    const context = Object.assign(new EventEmitter(), {
      pages: () => [page],
      serviceWorkers: () => [],
      newCDPSession: faults.cdpSession ? refuse : async () => targets,
      newPage: async () => page,
    });
    const page = Object.assign(new EventEmitter(), {
      mainFrame: () => frame,
      context: () => context,
      workers: () => [],
      coverage: {
        startJSCoverage: async () => {},
        stopJSCoverage: faults.stopCoverage && faults.stopCoverage !== "slow"
          ? fail(faults.stopCoverage)
          : async () => {
              if (faults.stopCoverage === "slow")
                await new Promise((done) => setTimeout(done, 500));
              return ${JSON.stringify(scripts.map(covered))};
            },
      },
      // Every map the recorder asks for, so a test can see which hosts it
      // reached from the user's run.
      request: {
        get: async (url: string) => {
          appendFileSync(${JSON.stringify(path.join(cwd, "requests.log"))}, url + "\\n");
          if (faults.mapFetch === "hang") return never();
          return { ok: () => url in maps, text: async () => maps[url] ?? "" };
        },
      },
    });
    await use(context);
  },
});
`,
  );
}

type Outcome = {
  title: string;
  status: string;
  duration: number;
  errors: string[];
  stderr: string;
};

type JsonSuite = {
  specs?: {
    title: string;
    tests: {
      results: {
        status: string;
        duration: number;
        errors: { message?: string }[];
        stderr: { text?: string }[];
      }[];
    }[];
  }[];
  suites?: JsonSuite[];
};

function outcomes(suites: JsonSuite[]): Outcome[] {
  return suites.flatMap((suite) => [
    ...(suite.specs ?? []).flatMap((spec) =>
      spec.tests.flatMap((each) =>
        each.results.map((result) => ({
          title: spec.title,
          status: result.status,
          duration: result.duration,
          errors: result.errors.map((error) => error.message ?? ""),
          stderr: result.stderr.map((chunk) => chunk.text ?? "").join(""),
        })),
      ),
    ),
    ...outcomes(suite.suites ?? []),
  ]);
}

// Run the user's spec as Playwright would, with the one config line.
function playwright(cwd: string, spec: string) {
  writeFileSync(path.join(cwd, "e2e/checkout.spec.ts"), spec);

  const run = spawnSync(
    process.execPath,
    [
      path.join(root, "node_modules/playwright/cli.js"),
      "test",
      "--config",
      "playwright.config.mjs",
      "--reporter",
      "json",
    ],
    { cwd, env, encoding: "utf8" },
  );

  const report: { suites: JsonSuite[]; errors: { message?: string }[] } =
    JSON.parse(run.stdout);

  return {
    status: run.status,
    output: `${run.stdout}\n${run.stderr}`,
    // What the workers printed, in the run and in each test's output.
    stderr: [
      run.stderr,
      ...outcomes(report.suites).map((each) => each.stderr),
    ].join(""),
    tests: outcomes(report.suites).sort((a, b) => (a.title < b.title ? -1 : 1)),
    // Errors outside any test, such as a worker fixture's teardown.
    runErrors: report.errors.map((error) => error.message ?? ""),
  };
}

type Evidence = {
  complete: boolean;
  tests: { testId: string }[];
  omitted: { reason: string }[];
};

function coverage(cwd: string, folder = "test-results/behaviorproof-coverage") {
  const run = spawnSync(
    process.execPath,
    [cli, "coverage", "--from", folder, "--out", "coverage.json"],
    { cwd, env, encoding: "utf8" },
  );

  assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);

  const evidence: Evidence = JSON.parse(
    readFileSync(path.join(cwd, "coverage.json"), "utf8"),
  );

  return {
    ...evidence,
    reasons: evidence.omitted.map((entry) => entry.reason).sort(),
  };
}

const header = `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { test } from "./fake-page";

const folder = (info: { project: { outputDir: string } }) =>
  path.join(info.project.outputDir, "behaviorproof-coverage");

// The recorder's folder refuses every write, as a full or read-only disk
// does. The fault is injected, because root ignores file modes.
const real = { writeFileSync: fs.writeFileSync, renameSync: fs.renameSync };
const lock = (info: { project: { outputDir: string } }) => {
  const inside = (file: unknown) => String(file).startsWith(folder(info));
  const refuse = (file: unknown) => {
    throw Object.assign(new Error(\`EACCES: permission denied, open '\${String(file)}'\`), { code: "EACCES" });
  };
  fs.writeFileSync = ((file: string, ...rest: never[]) =>
    inside(file) ? refuse(file) : real.writeFileSync(file, ...rest)) as never;
  fs.renameSync = ((from: string, to: string) =>
    inside(to) ? refuse(to) : real.renameSync(from, to)) as never;
  syncBuiltinESMExports();
};
const unlock = (_info?: unknown) => {
  Object.assign(fs, real);
  syncBuiltinESMExports();
};
`;

const passes = (title: string, body = "") =>
  `test(${JSON.stringify(title)}, async ({ page }) => {
  page.emit("framenavigated", page.mainFrame());
  ${body}
});
`;

function passed(run: ReturnType<typeof playwright>, titles: string[]) {
  const seen = JSON.stringify(
    { tests: run.tests, runErrors: run.runErrors, stderr: run.stderr },
    null,
    2,
  );

  assert.deepEqual(
    run.tests.map(({ title, status, errors }) => ({ title, status, errors })),
    titles.map((title) => ({ title, status: "passed", errors: [] })),
    seen,
  );
  assert.deepEqual(run.runErrors, [], seen);
  assert.equal(run.status, 0, seen);
}

test("given the recording folder cannot be created, when passing tests run, then they pass, the recorder warns once, and no recording is read as complete", (t) => {
  const { cwd, put } = shop(t);
  // A file stands where the recorder's folder would go, so nothing it
  // writes can land. Global setup runs after Playwright empties its output.
  put(
    "setup.mjs",
    `import { mkdirSync, writeFileSync } from "node:fs";
export default () => {
  mkdirSync("test-results", { recursive: true });
  writeFileSync("test-results/behaviorproof-coverage", "not a folder");
};
`,
  );
  config(cwd, { globalSetup: "./setup.mjs" });
  fakePage(cwd, [checkout]);

  const run = playwright(
    cwd,
    header + passes("a guest pays") + passes("a guest pays again"),
  );

  passed(run, ["a guest pays", "a guest pays again"]);
  assert.equal(run.stderr.match(WARNING)?.length, 1, run.stderr);

  // With no recording at all, the reader refuses: there is nothing to call
  // complete.
  const read = spawnSync(process.execPath, [cli, "coverage"], {
    cwd,
    env,
    encoding: "utf8",
  });

  assert.notEqual(read.status, 0);
  assert.match(read.stderr, /No recording in /);
});

test("given the recording folder cannot be written, when a passing test runs, then it passes and the recording reads incomplete", (t) => {
  const { cwd } = shop(t);
  config(cwd);
  fakePage(cwd, [checkout]);

  // The folder locks before the page fixture writes the test's dump.
  const run = playwright(
    cwd,
    header +
      `test.beforeEach(({}, info) => lock(info));
test.afterAll(({}, info) => unlock(info));
` +
      passes("a guest pays"),
  );

  passed(run, ["a guest pays"]);
  assert.equal(run.stderr.match(WARNING)?.length, 1, run.stderr);
  const evidence = coverage(cwd);

  assert.equal(evidence.complete, false);
  // The test left no dump, so the worker's done file says so.
  assert.deepEqual(evidence.reasons, ["browser-incomplete"]);
});

test("given the browser refuses a second CDP session, when a passing test runs, then it passes and the recording reads incomplete", (t) => {
  const { cwd } = shop(t);
  config(cwd);
  fakePage(cwd, [checkout], { cdpSession: true });

  const run = playwright(cwd, header + passes("a guest pays"));

  passed(run, ["a guest pays"]);
  const evidence = coverage(cwd);

  assert.equal(evidence.complete, false);
  assert.deepEqual(evidence.reasons, ["browser-incomplete"]);
  assert.equal(evidence.tests.length, 1);
});

test("given the last write fails after the test body passed, when the test ends, then it passes and its unfinished dump reads incomplete", (t) => {
  const { cwd } = shop(t);
  config(cwd);
  fakePage(cwd, [checkout]);

  const run = playwright(
    cwd,
    `${header}test.afterAll(({}, info) => unlock(info));
${passes("a guest pays", "lock(test.info());")}`,
  );

  passed(run, ["a guest pays"]);
  const evidence = coverage(cwd);

  assert.equal(evidence.complete, false);
  // The dump still says finished: false; the done file says a write failed.
  assert.deepEqual(evidence.reasons, [
    "browser-incomplete",
    "execution-missing",
  ]);
});

test("given the done file cannot be written, when the worker ends, then the run passes and the recording reads incomplete", (t) => {
  const { cwd } = shop(t);
  config(cwd);
  fakePage(cwd, [checkout]);

  const run = playwright(
    cwd,
    `${header}test.afterAll(({}, info) => lock(info));
${passes("a guest pays")}`,
  );

  passed(run, ["a guest pays"]);
  const evidence = coverage(cwd);

  assert.equal(evidence.complete, false);
  assert.deepEqual(evidence.reasons, ["browser-incomplete"]);
});

test("given one of two workers cannot write its done file, when the run ends, then it passes and the recording reads incomplete", (t) => {
  const { cwd } = shop(t);
  config(cwd, { workers: 2 });
  fakePage(cwd, [checkout]);
  const barrier = JSON.stringify(path.join(cwd, "barrier"));

  // Each test waits for the other, so the two run in two workers. The
  // worker that ran the second test can write nothing once its tests end.
  const run = playwright(
    cwd,
    `import { existsSync, writeFileSync } from "node:fs";
${header}
let second = false;

async function meet(name: string) {
  writeFileSync(${barrier} + name, "");
  const other = ${barrier} + (name === "1" ? "2" : "1");
  for (let i = 0; i < 400 && !existsSync(other); i++)
    await new Promise((done) => setTimeout(done, 50));
}

test.afterAll(({}, info) => {
  if (second) lock(info);
});
${passes("a guest pays", 'await meet("1");')}
${passes("a guest pays again", 'await meet("2"); second = true;')}`,
  );

  passed(run, ["a guest pays", "a guest pays again"]);
  const evidence = coverage(cwd);

  assert.equal(evidence.tests.length, 2);
  assert.equal(evidence.complete, false);
  assert.deepEqual(evidence.reasons, ["browser-incomplete"]);
});

test("given the user's test fails and the recorder's clean-up fails too, when the test ends, then Playwright reports only the user's error", (t) => {
  const { cwd } = shop(t);
  config(cwd);
  fakePage(cwd, [checkout], { stopCoverage: "reject", detach: "reject" });

  const run = playwright(
    cwd,
    `${header}test.afterAll(({}, info) => unlock(info));
test("a guest pays", async ({ page }) => {
  page.emit("framenavigated", page.mainFrame());
  lock(test.info());
  throw new Error(${JSON.stringify(USER_ERROR)});
});
`,
  );

  const seen = JSON.stringify({ tests: run.tests, runErrors: run.runErrors });
  assert.equal(run.status, 1, seen);
  assert.deepEqual(run.runErrors, [], seen);
  assert.equal(run.tests.length, 1, seen);
  assert.equal(run.tests[0]!.status, "failed");
  assert.equal(run.tests[0]!.errors.length, 1, seen);
  assert.match(run.tests[0]!.errors[0]!, new RegExp(USER_ERROR));
});

// A busy page never answers the recorder: the test ends as without it.
const QUICK_MS = 5_000;

const ownMap: Served = {
  url: `${ORIGIN}/src/own.js`,
  source: "export {};\n//# sourceMappingURL=own.js.map\n",
};

function endsQuickly(
  t: { onTestFinished: (fn: () => void) => void },
  scripts: Served[],
  faults: Faults,
) {
  const { cwd } = shop(t);
  config(cwd, { timeout: 10_000 });
  fakePage(cwd, scripts, faults);

  const run = playwright(cwd, header + passes("a guest pays"));

  passed(run, ["a guest pays"]);
  assert.ok(
    run.tests[0]!.duration < QUICK_MS,
    `took ${run.tests[0]!.duration} ms`,
  );
  const evidence = coverage(cwd);

  assert.equal(evidence.complete, false);
  assert.ok(
    evidence.reasons.includes("browser-incomplete"),
    evidence.reasons.join(", "),
  );
}

test("given stopping coverage never ends, when a passing test ends, then it passes quickly and the recording reads incomplete", (t) => {
  endsQuickly(t, [checkout], { stopCoverage: "hang" });
});

test("given detaching never ends, when a passing test ends, then it passes quickly and the recording reads incomplete", (t) => {
  endsQuickly(t, [checkout], { detach: "hang" });
});

test("given fetching a source map never ends, when a passing test ends, then it passes quickly and the recording reads incomplete", (t) => {
  endsQuickly(t, [checkout, ownMap], { mapFetch: "hang" });
});

// Playwright tears fixtures down in a time slot of their own, as long as the
// test's or the project's timeout, so ending late costs the recording nothing.
test("given a healthy test ends shortly before its timeout, when coverage takes half a second, then the test passes and the recording reads complete", (t) => {
  const { cwd } = shop(t);
  config(cwd);
  fakePage(cwd, [checkout], { stopCoverage: "slow" });

  const run = playwright(
    cwd,
    `${header}test("a guest pays", async ({ page }) => {
  test.setTimeout(4000);
  page.emit("framenavigated", page.mainFrame());
  await new Promise((done) => setTimeout(done, 3500));
});
`,
  );

  passed(run, ["a guest pays"]);
  const evidence = coverage(cwd);

  assert.deepEqual(evidence.reasons, []);
  assert.equal(evidence.complete, true);
});

// That slot is as short as the timeouts, so the recorder waits at most half
// of it and Playwright's own teardown keeps the rest.
test("given a project timeout of a second and a half, when a busy page holds coverage near the end, then the test passes with only its own outcome", (t) => {
  const { cwd } = shop(t);
  config(cwd, { timeout: 1500 });
  fakePage(cwd, [checkout], { stopCoverage: "hang" });

  const run = playwright(
    cwd,
    header +
      passes(
        "a guest pays",
        "await new Promise((done) => setTimeout(done, 1000));",
      ),
  );

  passed(run, ["a guest pays"]);
  const evidence = coverage(cwd);

  assert.deepEqual(evidence.reasons, ["browser-incomplete"]);
});

// Only that one step fails, so nothing else marks the recording incomplete.
function onlyStepFails(
  t: { onTestFinished: (fn: () => void) => void },
  faults: Faults,
) {
  const { cwd } = shop(t);
  config(cwd);
  fakePage(cwd, [checkout], faults);

  passed(playwright(cwd, header + passes("a guest pays")), ["a guest pays"]);
  const evidence = coverage(cwd);

  assert.equal(evidence.complete, false);
  assert.deepEqual(evidence.reasons, ["browser-incomplete"]);
}

test("given only stopping coverage fails, when a passing test ends, then the recording reads incomplete", (t) => {
  onlyStepFails(t, { stopCoverage: "reject" });
});

test("given only detaching fails, when a passing test ends, then the recording reads incomplete", (t) => {
  onlyStepFails(t, { detach: "reject" });
});

// Each test waits for the other, so the two run in two workers.
function meeting(cwd: string) {
  const barrier = JSON.stringify(path.join(cwd, "barrier"));

  return `
async function meet(name: string) {
  writeFileSync(${barrier} + name, "");
  const other = ${barrier} + (name === "1" ? "2" : "1");
  for (let i = 0; i < 400 && !existsSync(other); i++)
    await new Promise((done) => setTimeout(done, 50));
}
`;
}

test("given worker 0 can write nothing from its first write, when two workers run, then the run passes and the recording reads incomplete", (t) => {
  const { cwd } = shop(t);
  config(cwd, { workers: 2 });
  fakePage(cwd, [checkout]);
  const outputDir = JSON.stringify(path.join(cwd, "test-results"));

  // Worker 0 loads the spec before any fixture runs, so its very first
  // write already fails. Worker 1 is healthy.
  const run = playwright(
    cwd,
    `import { existsSync, writeFileSync } from "node:fs";
${header}
if (process.env.TEST_WORKER_INDEX === "0") lock({ project: { outputDir: ${outputDir} } });
${meeting(cwd)}
${passes("a guest pays", 'await meet("1");')}
${passes("a guest pays again", 'await meet("2");')}`,
  );

  passed(run, ["a guest pays", "a guest pays again"]);
  const evidence = coverage(cwd);

  assert.equal(evidence.tests.length, 1);
  assert.equal(evidence.complete, false);
  assert.deepEqual(evidence.reasons, ["execution-missing"]);
});

test("given a test fails once and passes on retry, when two workers and the restarted worker all record, then the recording reads complete", (t) => {
  const { cwd } = shop(t);
  config(cwd, { workers: 2, retries: 1 });
  fakePage(cwd, [checkout]);

  // Playwright starts a third worker process for the retry.
  const run = playwright(
    cwd,
    `import { existsSync, writeFileSync } from "node:fs";
${header}
${meeting(cwd)}
${passes("a guest pays", 'await meet("1"); if (test.info().retry === 0) throw new Error("flaky");')}
${passes("a guest pays again", 'await meet("2");')}`,
  );

  assert.deepEqual(
    run.tests.map(({ title, status }) => [title, status]),
    [
      ["a guest pays", "failed"],
      ["a guest pays", "passed"],
      ["a guest pays again", "passed"],
    ],
    run.output.slice(-2000),
  );

  const done = readdirSync(
    path.join(cwd, "test-results/behaviorproof-coverage"),
  )
    .filter((name) => name.startsWith("done-"))
    .map((name) => name.split("-")[1])
    .sort();

  assert.deepEqual(done, ["0", "1", "2"]);
  const evidence = coverage(cwd);

  assert.deepEqual(evidence.reasons, []);
  assert.equal(evidence.complete, true);
});

type StoredDump = {
  browser: {
    url: string;
    text: string;
    functions: unknown[];
    sourceMap?: string;
  }[];
};

// What a dump on disk holds for each script.
function dumps(cwd: string, folder = "test-results/behaviorproof-coverage") {
  const dir = path.join(cwd, folder);

  return readdirSync(dir)
    .filter((name) => name.endsWith(".json") && !name.startsWith("done-"))
    .map((name) => {
      const dump: StoredDump = JSON.parse(
        readFileSync(path.join(dir, name), "utf8"),
      );

      return { file: path.join(dir, name), dump };
    });
}

function requests(cwd: string): string[] {
  try {
    return readFileSync(path.join(cwd, "requests.log"), "utf8")
      .split("\n")
      .filter(Boolean);
  } catch {
    return [];
  }
}

function readRecord(cwd: string, base: string, head: string, from: string) {
  const out = `record-${path.basename(path.dirname(from))}`;
  writeFileSync(
    path.join(cwd, "body.md"),
    "## Behaviour changes\n\n- Behaviour change: None.\n",
  );

  const run = (...args: string[]) =>
    execFileSync(process.execPath, [cli, ...args], {
      cwd,
      env,
      encoding: "utf8",
    });

  run(
    "capture",
    "--base",
    base,
    "--head",
    head,
    "--pr-body-file",
    "body.md",
    "--out",
    "capture.json",
  );
  run(
    "report",
    "--capture",
    "capture.json",
    "--agent",
    "none",
    "--coverage",
    from,
    "--out",
    out,
  );

  return {
    markdown: readFileSync(path.join(cwd, out, "report.md"), "utf8"),
    json: readFileSync(path.join(cwd, out, "report.json"), "utf8"),
  };
}

test("given a page loads a script from another origin, when the test runs, then the dump keeps only its URL, no map is fetched from that origin, and the record is byte-identical", (t) => {
  const { cwd, put, commit } = shop(t);
  config(cwd);
  put(
    ".behaviorproof/catalogue.json",
    JSON.stringify([
      {
        key: "guest-payment",
        feature: "Checkout",
        given: "the guest is at checkout",
        when: "the guest pays",
        then: ["the payment is confirmed"],
        testIds: [stableTestId("e2e/checkout.spec.ts", [], "a guest pays")],
      },
    ]),
  );
  // The user's spec as committed; the run swaps in the fake page.
  put(
    "e2e/checkout.spec.ts",
    `import { test } from "@playwright/test";

test("a guest pays", async ({ page }) => {
  await page.goto("/");
});
`,
  );
  const base = commit("accept the payment wording");
  const changed = component.replace("Checkout</h1>", "Pay for your order</h1>");
  put("src/Checkout.tsx", changed);
  const head = commit("retitle the checkout page");

  // An own script whose map is on the test's origin, and one whose map is
  // on another origin.
  const own: Served = {
    url: `${ORIGIN}/src/own.js`,
    source: "export {};\n//# sourceMappingURL=own.js.map\n",
  };

  const elsewhere: Served = {
    url: `${ORIGIN}/src/elsewhere.js`,
    source: `export {};\n//# sourceMappingURL=${OTHER}/elsewhere.js.map\n`,
  };

  const served = [
    { url: checkout.url, source: built(changed) },
    widget,
    own,
    elsewhere,
  ];

  fakePage(cwd, served);
  passed(playwright(cwd, header + passes("a guest pays")), ["a guest pays"]);

  const [recorded] = dumps(cwd);
  assert.ok(recorded);
  const byUrl = new Map(recorded.dump.browser.map((s) => [s.url, s]));

  // The third-party script keeps its URL, but not its text or counts.
  assert.deepEqual(byUrl.get(widget.url), {
    url: widget.url,
    functions: [],
    text: "",
  });
  // Own-origin scripts keep their full text.
  assert.equal(byUrl.get(checkout.url)?.text, built(changed));
  assert.equal(byUrl.get(own.url)?.text, own.source);
  // Maps come only from the test's own origin.
  assert.deepEqual(requests(cwd), [`${ORIGIN}/src/own.js.map`]);

  // What the recorder stored before: the script's text, counts and map.
  const before = path.join(cwd, "before/behaviorproof-coverage");
  mkdirSync(before, { recursive: true });
  cpSync(path.join(cwd, "test-results/behaviorproof-coverage"), before, {
    recursive: true,
  });
  const [copy] = dumps(cwd, "before/behaviorproof-coverage");
  assert.ok(copy);
  copy.dump.browser = copy.dump.browser.map((script) =>
    script.url === widget.url ? kept(widget, widgetMap) : script,
  );
  writeFileSync(copy.file, JSON.stringify(copy.dump));

  assert.ok(
    statSync(recorded.file).size < statSync(copy.file).size - 10_000,
    `${statSync(recorded.file).size} vs ${statSync(copy.file).size}`,
  );

  const now = readRecord(
    cwd,
    base,
    head,
    "test-results/behaviorproof-coverage",
  );

  const then = readRecord(cwd, base, head, "before/behaviorproof-coverage");

  assert.equal(now.markdown, then.markdown);
  assert.equal(now.json, then.json);
  assert.match(now.markdown, /1 test runs the lines you changed/);
});

test("given the test has no origin, when a page loads a script from another origin, then the recorder keeps it and its map as before", (t) => {
  const { cwd } = shop(t);
  config(cwd, { baseURL: false });
  fakePage(cwd, [checkout, widget]);
  passed(playwright(cwd, header + passes("a guest pays")), ["a guest pays"]);

  const [recorded] = dumps(cwd);
  assert.ok(recorded);

  assert.deepEqual(
    recorded.dump.browser.find((s) => s.url === widget.url),
    kept(widget, widgetMap),
  );
  assert.deepEqual(requests(cwd), [`${OTHER}/widget.js.map`]);
});
