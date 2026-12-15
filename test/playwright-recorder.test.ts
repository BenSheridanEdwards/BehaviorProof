import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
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

const spec = `import { expect, test } from "@playwright/test";

test("a guest pays and sees the payment confirmed", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Pay" }).click();
  await expect(page.getByText("Payment complete")).toBeVisible();
});
`;

const title = "a guest pays and sees the payment confirmed";
const testId = stableTestId("e2e/checkout.spec.ts", [], title);

// What Vite serves for a TSX file: built JavaScript with an inline map.
function built(source: string, inlineSources = true): string {
  return ts.transpileModule(source, {
    fileName: "Checkout.tsx",
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      inlineSourceMap: true,
      inlineSources,
    },
  }).outputText;
}

type Served = { url: string; source: string };

function script({ url, source }: Served) {
  return {
    // A path is served by the app's own origin; a full URL is kept as is.
    url: /^[a-z]+:/.test(url) ? url : `http://localhost:5173${url}`,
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

function lineOf(text: string, needle: string): number {
  return text.split("\n").findIndex((line) => line.includes(needle)) + 1;
}

function shop(
  t: { onTestFinished: (fn: () => void) => void },
  // Put the repository one folder down, in a parent no other test uses.
  nested = false,
) {
  mkdirSync(path.join(root, ".scratch"), { recursive: true });

  const made = realpathSync(
    mkdtempSync(path.join(root, ".scratch/playwright-recorder-")),
  );

  const cwd = nested ? path.join(made, "shop") : made;
  mkdirSync(cwd, { recursive: true });
  t.onTestFinished(() => rmSync(made, { recursive: true, force: true }));

  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();

  const put = (file: string, text: string) => {
    mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    writeFileSync(path.join(cwd, file), text);
  };

  const commit = (message: string) => {
    git("add", ".");
    git("commit", "-qm", message);

    return git("rev-parse", "HEAD");
  };

  git("init", "-q", "-b", "main");
  git("config", "user.name", "Recorder test");
  git("config", "user.email", "recorder-test@example.invalid");
  put(".gitignore", "test-results/\n");
  // Playwright writes beside the nearest package.json, as in a real project.
  put("package.json", '{ "name": "shop", "private": true }\n');
  put("src/Checkout.tsx", component);
  put("e2e/checkout.spec.ts", spec);
  put(
    "playwright.config.mjs",
    `export default {
      testDir: "e2e", workers: 1, retries: 0, reporter: "line",
      tsconfig: ${JSON.stringify(path.join(root, "playwright.tsconfig.json"))},
      use: { baseURL: "http://localhost:5173" },
      projects: [{ name: "chromium", use: { browserName: "chromium" } }],
    };`,
  );

  return { cwd, git, put, commit };
}

// Run the user's test file through the one config line, with a fake page in
// place of Chromium: the recorder's listeners and files are real.
type Ranged = ReturnType<typeof script>;

function record(cwd: string, scripts: (Served | Ranged)[], during = "") {
  writeFileSync(
    path.join(cwd, "e2e/fake-page.ts"),
    `import { EventEmitter } from "node:events";
import { test as recorded } from "@playwright/test";

// The fake sits under Playwright's own page fixture, as a browser would, so
// the recorder's page fixture gets this page from context.newPage().
export const test = recorded.extend({
  context: async ({}, use) => {
    const frame = {};
    const targets = Object.assign(new EventEmitter(), {
      send: async () => ({ targetInfo: { browserContextId: "recorded" } }),
      detach: async () => {},
    });
    const context = Object.assign(new EventEmitter(), {
      pages: () => [page],
      serviceWorkers: () => [],
      newCDPSession: async () => targets,
      newPage: async () => page,
    });
    const page = Object.assign(new EventEmitter(), {
      mainFrame: () => frame,
      context: () => context,
      workers: () => [],
      coverage: {
        startJSCoverage: async () => {},
        stopJSCoverage: async () => ${JSON.stringify(
          scripts.map((each) => ("functions" in each ? each : script(each))),
        )},
      },
    });
    await use(context);
  },
});
`,
  );
  writeFileSync(
    path.join(cwd, "e2e/checkout.spec.ts"),
    `import { test } from "./fake-page";

test(${JSON.stringify(title)}, async ({ page }) => {
  page.emit("framenavigated", page.mainFrame());
  ${during}
});
`,
  );

  const run = spawnSync(
    process.execPath,
    [
      path.join(root, "node_modules/playwright/cli.js"),
      "test",
      "--config",
      "playwright.config.mjs",
    ],
    { cwd, env, encoding: "utf8" },
  );

  // The spec on disk is the user's again; the recording stays.
  writeFileSync(path.join(cwd, "e2e/checkout.spec.ts"), spec);
  rmSync(path.join(cwd, "e2e/fake-page.ts"));

  return { status: run.status, output: `${run.stdout}\n${run.stderr}` };
}

type Evidence = {
  complete: boolean;
  executions: unknown[];
  recorded: { path: string; executable: [number, number][] }[];
  tests: {
    testId: string;
    files: { path: string; lines: [number, number][] }[];
  }[];
  omitted: { reason: string }[];
};

function coverage(cwd: string, extra: NodeJS.ProcessEnv = {}) {
  const run = spawnSync(
    process.execPath,
    [cli, "coverage", "--out", "coverage.json"],
    { cwd, env: { ...env, ...extra }, encoding: "utf8" },
  );

  return {
    status: run.status,
    output: `${run.stdout}${run.stderr}`,
    evidence: (): Evidence =>
      JSON.parse(readFileSync(path.join(cwd, "coverage.json"), "utf8")),
  };
}

const has = (lines: [number, number][], line: number) =>
  lines.some(([start, end]) => start <= line && line <= end);

test("the one config line records a test's browser code, and coverage maps it to the component lines the test ran", (t) => {
  const { cwd, commit } = shop(t);
  commit("checkout");

  const run = record(cwd, [
    { url: "/src/Checkout.tsx", source: built(component) },
  ]);

  assert.equal(run.status, 0, run.output);
  const result = coverage(cwd);
  assert.equal(result.status, 0, result.output);
  const evidence = result.evidence();

  assert.equal(evidence.complete, true, JSON.stringify(evidence.omitted));
  assert.deepEqual(evidence.executions, [
    { project: "chromium", shard: "1/1", reported: true },
  ]);
  assert.deepEqual(
    evidence.tests.map((entry) => entry.testId),
    [testId],
  );

  const ran = evidence.tests[0]!.files.find(
    (file) => file.path === "src/Checkout.tsx",
  )!.lines;

  const executable = evidence.recorded.find(
    (file) => file.path === "src/Checkout.tsx",
  )!.executable;

  assert.ok(has(ran, lineOf(component, "<h1>")), JSON.stringify(ran));
  assert.ok(has(ran, lineOf(component, "useState(false)")));
  assert.ok(!has(executable, lineOf(component, "// The checkout page.")));
  assert.ok(!has(executable, 2), "A blank line is never executable");
  assert.match(result.output, /1 tests, 1 recorded files, complete/);
});

test("a second navigation, or a script outside the head tree, makes the recording incomplete but still names the test", (t) => {
  const { cwd, commit } = shop(t);
  commit("checkout");
  const served = { url: "/src/Checkout.tsx", source: built(component) };

  for (const [scripts, during, reason] of [
    [
      [served],
      'page.emit("framenavigated", page.mainFrame());',
      "browser-incomplete",
    ],
    [
      [served, { url: "/@vite/client", source: "console.log(1);\n" }],
      "",
      "not-in-head",
    ],
  ] as const) {
    rmSync(path.join(cwd, "test-results"), { recursive: true, force: true });
    const run = record(cwd, [...scripts], during);
    assert.equal(run.status, 0, run.output);
    const evidence = coverage(cwd).evidence();

    assert.equal(evidence.complete, false);
    assert.deepEqual(
      evidence.omitted.map((entry) => entry.reason),
      [reason],
    );
    assert.deepEqual(
      evidence.tests[0]!.files.map((file) => file.path),
      ["src/Checkout.tsx"],
    );
  }
});

test("a source map built from other text gives no lines and marks the recording incomplete", (t) => {
  const { cwd, commit } = shop(t);
  commit("checkout");

  const run = record(cwd, [
    {
      url: "/src/Checkout.tsx",
      source: built(component.replace("Checkout</h1>", "Pay now</h1>")),
    },
  ]);

  assert.equal(run.status, 0, run.output);
  const evidence = coverage(cwd).evidence();

  assert.equal(evidence.complete, false);
  assert.deepEqual(evidence.recorded, []);
  assert.deepEqual(
    evidence.omitted.map((entry) => entry.reason),
    ["no-source-map"],
  );
});

test("coverage refuses a checkout that is not BEHAVIORPROOF_HEAD_SHA", (t) => {
  const { cwd, commit } = shop(t);
  commit("checkout");
  record(cwd, [{ url: "/src/Checkout.tsx", source: built(component) }]);
  const result = coverage(cwd, { BEHAVIORPROOF_HEAD_SHA: "b".repeat(40) });

  assert.equal(result.status, 2);
  assert.match(result.output, /not BEHAVIORPROOF_HEAD_SHA/);
});

test("report reads a local recording and names the test that runs the changed component line", (t) => {
  const { cwd, put, commit } = shop(t);
  put(
    ".behaviorproof/catalogue.json",
    JSON.stringify([
      {
        key: "guest-payment",
        feature: "Checkout",
        given: "the guest is at checkout",
        when: "the guest pays",
        then: ["the payment is confirmed"],
        testIds: [testId],
      },
    ]),
  );
  const base = commit("checkout");
  const changed = component.replace("Checkout</h1>", "Pay for your order</h1>");
  put("src/Checkout.tsx", changed);
  const head = commit("retitle the checkout page");

  const run = record(cwd, [
    { url: "/src/Checkout.tsx", source: built(changed) },
  ]);

  assert.equal(run.status, 0, run.output);
  put("body.md", "## Behaviour changes\n\n- Behaviour change: None.\n");

  const cliRun = (...args: string[]) =>
    execFileSync(process.execPath, [cli, ...args], {
      cwd,
      env,
      encoding: "utf8",
    });

  cliRun(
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
  cliRun(
    "report",
    "--capture",
    "capture.json",
    "--agent",
    "none",
    "--coverage",
    "test-results/behaviorproof-coverage",
    "--out",
    "record",
  );
  const report = readFileSync(path.join(cwd, "record/report.md"), "utf8");

  assert.match(
    report,
    new RegExp(
      `^ {2}1 test runs the lines you changed: \`src/Checkout\\.tsx:${lineOf(changed, "<h1>")}\`$`,
      "m",
    ),
    report,
  );
  assert.doesNotMatch(report, /can't yet link app code/);
  // The recording is complete and accounts for the changed line, so no
  // leftover line says other behaviours might be reached.
  assert.doesNotMatch(report, /can't tell which other behaviours/);
  assert.match(
    report,
    /Coverage is advisory and from a local recording, not a CI run\./,
  );
  assert.match(
    report,
    /\*\*Coverage evidence:\*\* the local recording `behaviorproof-coverage`, SHA-256 `[0-9a-f]{12}`\. The recording is complete\./,
  );
});

test("capture reads a test that takes test and expect from behaviorproof/playwright, with no config", (t) => {
  const { cwd, put, commit } = shop(t);
  const base = commit("checkout");
  put(
    "e2e/receipt.spec.ts",
    spec
      .replace("@playwright/test", "behaviorproof/playwright")
      .replace("sees the payment confirmed", "sees a receipt"),
  );
  const head = commit("receipt test");
  execFileSync(
    process.execPath,
    [cli, "capture", "--base", base, "--head", head, "--out", "capture.json"],
    { cwd, env, encoding: "utf8" },
  );

  const capture: { head: { tests: { path: string; title: string }[] } } =
    JSON.parse(readFileSync(path.join(cwd, "capture.json"), "utf8"));

  assert.deepEqual(capture.head.tests.map((entry) => entry.path).sort(), [
    "e2e/checkout.spec.ts",
    "e2e/receipt.spec.ts",
  ]);
});

// A production build often leaves the source text out of its maps
// (sourcemapExcludeSources, nosources-source-map). Nothing then shows the map
// came from the head file, so its lines could be shifted.
test("a source map without the source text gives no lines and marks the recording incomplete", (t) => {
  const { cwd, commit } = shop(t);
  commit("checkout");

  const run = record(cwd, [
    {
      url: "/src/Checkout.tsx",
      source: built(`// one\n// two\n${component}`, false),
    },
  ]);

  assert.equal(run.status, 0, run.output);
  const evidence = coverage(cwd).evidence();

  assert.equal(evidence.complete, false);
  assert.deepEqual(evidence.recorded, []);
  assert.deepEqual(
    evidence.omitted.map((entry) => entry.reason),
    ["no-source-map"],
  );
});

// The config line must not touch a test that never uses a page: no browser
// launches, so a request-only project needs no browser installed.
test("a request-only test in a project whose browser is not installed passes with the config line, as without it", (t) => {
  const { cwd, put } = shop(t);
  const browsers = path.join(cwd, "no-browsers");
  mkdirSync(browsers);
  put(
    "e2e/checkout.spec.ts",
    `import { expect, test } from "@playwright/test";

test("the API answers without a browser", async ({ request }) => {
  expect(request).toBeTruthy();
});
`,
  );

  for (const line of [
    "",
    `tsconfig: ${JSON.stringify(path.join(root, "playwright.tsconfig.json"))},`,
  ]) {
    put(
      "playwright.config.mjs",
      `export default {
        testDir: "e2e", workers: 1, retries: 0, reporter: "line",
        ${line}
        projects: [{ name: "firefox", use: { browserName: "firefox" } }],
      };`,
    );

    const run = spawnSync(
      process.execPath,
      [
        path.join(root, "node_modules/playwright/cli.js"),
        "test",
        "--config",
        "playwright.config.mjs",
      ],
      {
        cwd,
        env: { ...env, PLAYWRIGHT_BROWSERS_PATH: browsers },
        encoding: "utf8",
      },
    );

    assert.equal(
      run.status,
      0,
      `${line || "no config line"}\n${run.stdout}\n${run.stderr}`,
    );
  }
});

// ADR 0023: capture reads the recorder's import whatever the config lists, so
// adding the config setup writes never narrows what capture reads.
function setupConfigRecord(
  t: { onTestFinished: (fn: () => void) => void },
  extra: Record<string, string>,
) {
  const { cwd, git, put, commit } = shop(t);

  for (const [file, text] of Object.entries(extra)) put(file, text);
  const base = commit("checkout");

  execFileSync(process.execPath, [cli, "setup", "--cwd", cwd], {
    cwd,
    env,
    encoding: "utf8",
  });
  git("add", ".behaviorproof/config.json");
  git("commit", "-qm", "the config setup writes");
  const head = git("rev-parse", "HEAD");

  put("body.md", "## Behaviour changes\n\n- Behaviour change: None.\n");

  const cliRun = (...args: string[]) =>
    execFileSync(process.execPath, [cli, ...args], {
      cwd,
      env,
      encoding: "utf8",
    });

  cliRun(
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
  cliRun(
    "report",
    "--capture",
    "capture.json",
    "--agent",
    "none",
    "--head-sha",
    head,
    "--out",
    "record",
  );

  const capture: { base: { tests: unknown[] }; head: { tests: unknown[] } } =
    JSON.parse(readFileSync(path.join(cwd, "capture.json"), "utf8"));

  return {
    capture,
    config: readFileSync(path.join(cwd, ".behaviorproof/config.json"), "utf8"),
    report: readFileSync(path.join(cwd, "record/report.md"), "utf8"),
    json: readFileSync(path.join(cwd, "record/report.json"), "utf8"),
  };
}

test("adding the config setup writes narrows nothing, so the record reads exactly as main's", (t) => {
  const { config, report, json } = setupConfigRecord(t, {});

  assert.deepEqual(JSON.parse(config), {
    playwrightImports: ["@playwright/test"],
  });
  assert.doesNotMatch(json, /testScopeChanged|testScopeNarrowed/);
  // Main's record (95ae7c1f) for the same refs, without its marker lines.
  assert.equal(
    report
      .split("\n")
      .filter((line) => !line.startsWith("<!-- behaviorproof-"))
      .join("\n"),
    `## 🧭 BehaviorProof

**The E2E evidence shows no behaviour change, which agrees with the PR’s declaration of none.** · advisory

> [!CAUTION]
> **This record needs attention:**
> - The behaviour catalogue is missing or empty: 1 tested behaviour has no entry. Commit .behaviorproof/catalogue.json generated by this report.

<details>
<summary>Evidence and next steps</summary>

- **Change counts:** **No E2E tests or test helpers changed**
- **Whole suite:** 1 test — see \`inventory.md\`

</details>

---
_Only changed E2E tests are shown. Full evidence: \`report.json\` and \`inventory.md\`._
`,
  );
});

test("tests that import behaviorproof/playwright are still read after setup writes its config", (t) => {
  const { capture, report } = setupConfigRecord(t, {
    "e2e/receipt.spec.ts": spec
      .replace("@playwright/test", "behaviorproof/playwright")
      .replace("sees the payment confirmed", "sees a receipt"),
  });

  assert.equal(capture.base.tests.length, 2);
  assert.equal(capture.head.tests.length, 2);
  assert.doesNotMatch(report, /narrows which tests/);
});

// Stand-ins for the installed dev tools, in the shop's own node_modules:
// Vite's client with two placeholders, and the React plugin with its
// refresh runtime and the preamble it exports.
const STAND_IN_PREAMBLE =
  'import { injectIntoGlobalHook } from "__BASE__@react-refresh";\\ninjectIntoGlobalHook(window);';

function installTools(
  write: (file: string, text: string) => void,
  preamble = STAND_IN_PREAMBLE,
) {
  write("node_modules/vite/package.json", '{ "name": "vite" }\n');
  write(
    "node_modules/vite/dist/client/client.mjs",
    'import "@vite/env";\nconst hmrPort = __HMR_PORT__;\nconst base = __BASE__ || "/";\nconst forwardConsole = __SERVER_FORWARD_CONSOLE__;\nconsole.log(hmrPort, base, forwardConsole);\n',
  );
  write(
    "node_modules/@vitejs/plugin-react/package.json",
    '{ "name": "@vitejs/plugin-react", "type": "module", "exports": { ".": "./dist/index.js" } }\n',
  );
  write(
    "node_modules/@vitejs/plugin-react/dist/index.js",
    `export default Object.assign(function viteReact() {}, { preambleCode: '${preamble}' });\n`,
  );
  write(
    "node_modules/@vitejs/plugin-react/dist/refresh-runtime.js",
    "/* the runtime */\nexport function injectIntoGlobalHook(w) { w.hook = 1; console.log(w); }\nexport const readme = `Learn more at __README_URL__#docs`;\nexport const __hmr_list = (module) => import(/* @vite-ignore */ [module][0])\nexport const __hmr_import = (module) => import(/* @vite-ignore */ module)\n",
  );
}

// What a Vite dev server serves for those tools.
const servedTools = {
  client:
    // An empty array, as Vite fills forwardConsole on Linux.
    'import "/node_modules/vite/dist/client/env.mjs";\nconst hmrPort = null;\nconst base = "/" || "/";\nconst forwardConsole = {"enabled":false,"logLevels":[]};\nconsole.log(hmrPort, base, forwardConsole);\n',
  refresh:
    "import { injectQuery as __vite__injectQuery } from \"/@vite/client\";/* the runtime */\nexport function injectIntoGlobalHook(w) { w.hook = 1; console.log(w); }\nexport const readme = `Learn more at https://github.com/vitejs#docs`;\nexport const __hmr_list = (module) => import(/* @vite-ignore */ [module][0])\nexport const __hmr_import = (module) => import(/* @vite-ignore */ __vite__injectQuery(module, 'import'))\n",
  preamble:
    'import { injectIntoGlobalHook } from "/@react-refresh";\ninjectIntoGlobalHook(window);',
};

function toolRun(
  t: { onTestFinished: (fn: () => void) => void },
  tools: typeof servedTools,
  options: {
    extra?: (cwd: string) => Served[];
    preamble?: string;
    // Install the tools in the folder above the repository instead.
    outside?: boolean;
  } = {},
) {
  const { cwd, put, commit } = shop(t, options.outside);
  const parent = path.dirname(cwd);

  installTools(
    options.outside
      ? (file, text) => {
          mkdirSync(path.dirname(path.join(parent, file)), { recursive: true });
          writeFileSync(path.join(parent, file), text);
        }
      : put,
    options.preamble,
  );
  commit("checkout");

  const run = record(cwd, [
    { url: "/", source: tools.preamble },
    { url: "/@vite/client", source: tools.client },
    { url: "/@react-refresh", source: tools.refresh },
    { url: "/src/Checkout.tsx", source: built(component) },
    ...(options.extra?.(cwd) ?? []),
  ]);

  assert.equal(run.status, 0, run.output);

  return coverage(cwd).evidence();
}

// ADR 0024: a script proved to be the installed tool's own text is outside
// product scope, so Vite's client, the refresh runtime and the React
// preamble leave a dev-server recording complete.
test("Vite's client, the React refresh runtime and the React preamble, proved against the installed tools, leave the recording complete", (t) => {
  const evidence = toolRun(t, servedTools);

  assert.equal(evidence.complete, true, JSON.stringify(evidence.omitted));
  assert.deepEqual(evidence.omitted, []);
  assert.deepEqual(
    evidence.recorded.map((file) => file.path),
    ["src/Checkout.tsx"],
  );
});

// Anything the proof cannot match exactly stays in scope: a false "No test
// runs it" is worse than an incomplete recording.
function assertIncomplete(evidence: Evidence) {
  assert.equal(evidence.complete, false);
  assert.deepEqual(
    evidence.omitted.map((entry) => entry.reason),
    ["not-in-head"],
  );
}

test("an extra statement in Vite's client keeps the recording incomplete", (t) => {
  assertIncomplete(
    toolRun(t, {
      ...servedTools,
      client: `${servedTools.client}fetch("/x");\n`,
    }),
  );
});

test("code in place of a placeholder keeps the recording incomplete", (t) => {
  assertIncomplete(
    toolRun(t, {
      ...servedTools,
      client: servedTools.client.replace("= null", "= steal()"),
    }),
  );
});

test("a changed refresh runtime keeps the recording incomplete", (t) => {
  assertIncomplete(
    toolRun(t, {
      ...servedTools,
      refresh: servedTools.refresh.replace("w.hook = 1", "w.hook = 2"),
    }),
  );
});

test("an inline script that is not exactly the preamble keeps the recording incomplete", (t) => {
  assertIncomplete(
    toolRun(t, {
      ...servedTools,
      preamble: `${servedTools.preamble}\nwindow.app = 1;`,
    }),
  );
});

// Vite wraps only a dynamic import's argument in __vite__injectQuery, and
// imports that function only from its own client. Anywhere else the wrapper
// could call app code, so the script is not proved to be the tool's.
const evilImport =
  'import { injectQuery as __vite__injectQuery } from "/src/evil.ts";';

test("a wrapped call in Vite's client that imports its wrapper from an app module keeps the recording incomplete", (t) => {
  assertIncomplete(
    toolRun(t, {
      ...servedTools,
      client: `${evilImport}\n${servedTools.client.replace(
        "console.log(hmrPort, base, forwardConsole)",
        "console.log(hmrPort, base, __vite__injectQuery(forwardConsole, 'import'))",
      )}`,
    }),
  );
});

test("a wrapper that is not inside import(...) keeps the recording incomplete", (t) => {
  assertIncomplete(
    toolRun(t, {
      ...servedTools,
      refresh: servedTools.refresh.replace(
        "console.log(w)",
        "console.log(__vite__injectQuery(w, 'import'))",
      ),
    }),
  );
});

test("a wrapper inside import(...) that closes at the wrong bracket keeps the recording incomplete", (t) => {
  assertIncomplete(
    toolRun(t, {
      ...servedTools,
      refresh: servedTools.refresh.replace(
        "import(/* @vite-ignore */ [module][0])",
        "import(/* @vite-ignore */ [__vite__injectQuery(module, 'import')][0])",
      ),
    }),
  );
});

test("an injectQuery import from an app module keeps the recording incomplete", (t) => {
  assertIncomplete(
    toolRun(t, {
      ...servedTools,
      refresh: servedTools.refresh.replace(
        'from "/@vite/client"',
        'from "/src/evil.ts"',
      ),
    }),
  );
});

test("a wrapper whose second argument is not 'import' keeps the recording incomplete", (t) => {
  assertIncomplete(
    toolRun(t, {
      ...servedTools,
      refresh: servedTools.refresh.replace(
        "(module, 'import')",
        "(module, 'x')",
      ),
    }),
  );
});

test("a preamble base that carries code keeps the recording incomplete", (t) => {
  assertIncomplete(
    toolRun(t, {
      ...servedTools,
      preamble:
        'import { injectIntoGlobalHook } from "x";evil();import "@react-refresh";\ninjectIntoGlobalHook(window);',
    }),
  );
});

test("a changed string that is not an import's module keeps the recording incomplete", (t) => {
  assertIncomplete(
    toolRun(t, {
      ...servedTools,
      client: servedTools.client.replace('"/" || "/"', '"/" || "/evil"'),
    }),
  );
});

test("template text filled with a quote keeps the recording incomplete", (t) => {
  assertIncomplete(
    toolRun(t, {
      ...servedTools,
      refresh: servedTools.refresh.replace(
        "https://github.com/vitejs#docs",
        'https://github.com/vitejs"$x#docs',
      ),
    }),
  );
});

test("Vite's client text at a path that only contains the namespace keeps the recording incomplete", (t) => {
  assertIncomplete(
    toolRun(t, servedTools, {
      extra: () => [{ url: "/@vite/client.js", source: servedTools.client }],
    }),
  );
});

test("Vite's client text from another origin is not proved and keeps the recording incomplete", (t) => {
  assertIncomplete(
    toolRun(t, servedTools, {
      extra: (cwd) => [
        { url: `file://${cwd}/@vite/client`, source: servedTools.client },
      ],
    }),
  );
});

test("a script that names a source map is never taken as the preamble", (t) => {
  const named = `${STAND_IN_PREAMBLE}\\n//# sourceMappingURL=data:application/json;base64,e30=`;

  const evidence = toolRun(
    t,
    {
      ...servedTools,
      preamble: `${servedTools.preamble}\n//# sourceMappingURL=data:application/json;base64,e30=`,
    },
    { preamble: named },
  );

  assert.equal(evidence.complete, false);
  assert.deepEqual(
    evidence.omitted.map((entry) => entry.reason),
    ["no-source-map"],
  );
});

test("tools installed above the repository are not used to prove a script", (t) => {
  assertIncomplete(toolRun(t, servedTools, { outside: true }));
});

// ADR 0024: Vite's dev build puts the map entry for a statement such as
// `return;` on its indentation. The entry stands for the code in its span,
// so the line is executable, and here it never ran.
test("a map entry on a line's indentation stands for the code after it", (t) => {
  const { cwd, put, commit } = shop(t);

  const source =
    "export function pay(paid) {\n  if (paid) {\n    return;\n  }\n  return 1;\n}\n";

  put("src/pay.ts", source);
  commit("checkout");

  // One entry per line, at column 0, each to the same line of the source.
  const mappings = source
    .split("\n")
    .slice(0, -1)
    .map((_, line) => (line === 0 ? "AAAA" : "AACA"))
    .join(";");

  const map = Buffer.from(
    JSON.stringify({
      version: 3,
      sources: ["pay.ts"],
      sourcesContent: [source],
      mappings,
    }),
  ).toString("base64");

  const built = `${source}//# sourceMappingURL=data:application/json;base64,${map}\n`;
  const block = built.indexOf("{\n    return;");
  const blockEnd = built.indexOf("}", block) + 1;

  // The function ran; the `if` block did not.
  const ranged = record(cwd, [
    {
      url: "http://localhost:5173/src/pay.ts",
      source: built,
      functions: [
        {
          functionName: "",
          isBlockCoverage: true,
          ranges: [
            { startOffset: 0, endOffset: built.length, count: 1 },
            { startOffset: block, endOffset: blockEnd, count: 0 },
          ],
        },
      ],
    },
  ]);

  assert.equal(ranged.status, 0, ranged.output);
  const evidence = coverage(cwd).evidence();
  const file = evidence.recorded.find((entry) => entry.path === "src/pay.ts")!;

  const ran = evidence.tests[0]!.files.find(
    (entry) => entry.path === "src/pay.ts",
  )!;

  assert.equal(evidence.complete, true, JSON.stringify(evidence.omitted));
  assert.ok(has(file.executable, 3), JSON.stringify(file.executable));
  assert.ok(!has(ran.lines, 3), JSON.stringify(ran.lines));
  assert.ok(has(ran.lines, 5), JSON.stringify(ran.lines));
});

// ADR 0024: in a complete recording, a changed line that holds no code
// cannot run, so it gets no outcome and leaves the file accounted for.
test("a changed comment and blank line need no outcome in a complete recording", (t) => {
  const { cwd, put, commit } = shop(t);
  put(
    ".behaviorproof/catalogue.json",
    JSON.stringify([
      {
        key: "guest-payment",
        feature: "Checkout",
        given: "the guest is at checkout",
        when: "the guest pays",
        then: ["the payment is confirmed"],
        testIds: [testId],
      },
    ]),
  );
  const base = commit("checkout");

  const changed = component
    .replace(
      "  return (",
      "  // The page names what the guest pays for.\n\n  return (",
    )
    .replace("<h1>Checkout</h1>", "<h1>Pay for your order</h1>");

  put("src/Checkout.tsx", changed);
  const head = commit("retitle the checkout page");

  const run = record(cwd, [
    { url: "/src/Checkout.tsx", source: built(changed) },
  ]);

  assert.equal(run.status, 0, run.output);
  put("body.md", "## Behaviour changes\n\n- Behaviour change: None.\n");

  const cliRun = (...args: string[]) =>
    execFileSync(process.execPath, [cli, ...args], {
      cwd,
      env,
      encoding: "utf8",
    });

  cliRun(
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
  cliRun(
    "report",
    "--capture",
    "capture.json",
    "--agent",
    "none",
    "--coverage",
    "test-results/behaviorproof-coverage",
    "--out",
    "record",
  );
  const report = readFileSync(path.join(cwd, "record/report.md"), "utf8");

  assert.match(
    report,
    new RegExp(
      `^ {2}1 test runs the lines you changed: \`src/Checkout\\.tsx:${lineOf(changed, "<h1>")}\`$`,
      "m",
    ),
    report,
  );
  assert.doesNotMatch(report, /No line coverage for/, report);
  assert.doesNotMatch(
    report,
    /can't yet link app code|can't tell which other behaviours/,
    report,
  );
  assert.match(report, /The recording is complete\./, report);
});
