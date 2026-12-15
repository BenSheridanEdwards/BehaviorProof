import { actsAndAsserts } from "../src/fact-proof.js";
import assert from "node:assert/strict";
import { test, vi, type TestContext } from "vitest";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { run } from "../src/cli.js";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "./temp-dir.js";
import {
  captureRepository,
  captureSuite,
  CAPTURE_LIMITS,
} from "../src/capture.js";
import { renderReport } from "../src/report.js";
import { paginateReport } from "../src/github-report.js";
import { createBehaviourReport } from "../src/policy.js";
import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { readScriptTest, isScriptTestPath } from "../src/script-tests.js";
import { extractTestFacts } from "../src/extract.js";
import { englishFromFact } from "../src/deterministic-reviewer.js";
import {
  parseConfig,
  parseCaptureArtifact,
  DEFAULT_CONFIG,
} from "../src/artifact.js";

const path = "scripts/saved-basket-e2e.ts";
const imports = `import assert from 'node:assert/strict';\nimport { chromium } from 'playwright-core';\n`;

function fact(source: string) {
  const read = readScriptTest(path, source);
  assert.equal(read.parses, true);
  assert.equal(read.facts.length, 1);

  return read.facts[0]!;
}

test("reads a script title from the first comment sentence and keeps its ID across a title edit", () => {
  const before = fact(
    `/** A saved basket outlives a closed tab. More detail. */\n${imports}assert.ok(saved);`,
  );

  const after = fact(
    `// A saved account survives restart.\n${imports}assert.ok(saved);`,
  );

  assert.equal(before.title, "A saved basket outlives a closed tab");
  assert.equal(after.title, "A saved account survives restart");
  assert.equal(before.id, after.id);
  assert.match(before.id, /^scripts\/saved-basket-e2e\.ts::[a-f0-9]{12}$/);
  assert.notEqual(before.sourceHash, after.sourceHash);
  assert.equal(before.needsResults, undefined);
});

test("uses an honest file-name title and reads the first comment after imports", () => {
  assert.equal(fact(`${imports}assert.ok(saved);`).title, "saved basket");
  assert.equal(
    fact(
      `${imports}\n// Settings remain readable. Extra words.\n\nassert.ok(saved);`,
    ).title,
    "Settings remain readable",
  );
});

test("reads playwright-core page actions and node:assert locator outcomes", () => {
  const read = fact(`${imports}
    const browser = await chromium.connectOverCDP(endpoint);
    const page = await browser.newPage();
    await page.getByRole('button', {name: 'Save'}).click();
    assert.equal(await page.getByRole('status').textContent(), 'Saved');
  `);

  assert.deepEqual(read.steps, ['clicks the "Save" button']);
  assert.deepEqual(read.expectations, ['the status shows "Saved"']);
});

test("reads data assertion messages and literal source phrases only in scripts", () => {
  const body = `assert.strictEqual(snapshot.homeFolder.state, "ok");
    assert.deepStrictEqual(result, expected, '  saved accounts remain available  ');
    assert.ok(ready, 'ready to connect');
    assert.rejects(() => connect(), /refused/, 'connection is refused');
    assert.throws(() => load(), /broken/);`;

  assert.deepEqual(fact(imports + body).expectations, [
    'snapshot.homeFolder.state is "ok"',
    "saved accounts remain available",
    "ready to connect",
    "connection is refused",
    "() => load() throws /broken/",
  ]);
  assert.deepEqual(
    extractTestFacts(
      path,
      `${imports}import {test} from '@playwright/test';
    test('keeps saved accounts available', async () => { ${body} });`,
    )[0]?.expectations,
    [],
  );
});

test("reads local named checks and called helpers but leaves unused functions unread", () => {
  const read = fact(`${imports}
    async function check(name, run) { await run(); }
    function neverCalled() { assert.ok(false, 'unused failure'); }
    async function save() { await page.getByRole('button', {name:'Save'}).click(); }
    await check('outlives a closed tab', async () => { await save(); assert.ok(saved, 'settings survive'); });
  `);

  assert.deepEqual(read.steps, [
    "outlives a closed tab",
    'clicks the "Save" button',
  ]);
  assert.deepEqual(read.expectations, ["settings survive"]);
  assert.equal(read.stepHelpers?.['clicks the "Save" button'], "save");
});

test("follows existing companion entries one hop and records the step's file", () => {
  for (const entry of [
    '"scripts/settings-electron.ts"',
    'join(import.meta.dirname, "settings-electron.ts")',
  ]) {
    const read = readScriptTest(path, `spawn(${entry});`, {
      resolve: (specifier) => {
        if (specifier !== "/scripts/settings-electron.ts") return undefined;

        return {
          path: "scripts/settings-electron.ts",
          source: `${imports}
        await page.getByRole('button', {name:'Save'}).click();
        assert.ok(saved, 'settings survive'); spawn('scripts/second-hop.ts');`,
        };
      },
    });

    assert.deepEqual(read.facts[0]?.steps, ['clicks the "Save" button']);
    assert.deepEqual(read.facts[0]?.expectations, ["settings survive"]);
    assert.equal(
      read.facts[0]?.stepHelpers?.['clicks the "Save" button'],
      "scripts/settings-electron.ts",
    );
  }
});

test("names scripts with nothing readable and syntax errors instead of inventing a test", () => {
  assert.deepEqual(readScriptTest(path, 'console.log("done");'), {
    parses: true,
    facts: [],
    unparsed: [
      {
        path,
        line: 1,
        reason: "script test reads no steps or outcomes",
      },
    ],
  });
  assert.equal(readScriptTest(path, "const x = ;").parses, false);
});

test("matches repository path globs with literal punctuation and segment boundaries", () => {
  const patterns = [
    "scripts/*-e2e.ts",
    "apps/*/scripts/*-smoke.ts",
    "**/checks/*.js",
  ];

  for (const name of [
    "scripts/save-e2e.ts",
    "apps/auth/scripts/save-smoke.ts",
    "checks/save.js",
    "apps/auth/checks/save.js",
  ])
    assert.equal(isScriptTestPath(name, patterns), true, name);

  for (const name of [
    "scripts/nested/save-e2e.ts",
    "apps/auth/nested/scripts/save-smoke.ts",
    "scripts/save-e2eXts",
  ])
    assert.equal(isScriptTestPath(name, patterns), false, name);
});

test("script capture is off by default and refuses invalid script patterns", () => {
  assert.deepEqual(
    parseConfig({ playwrightImports: ["@playwright/test"] }).scripts,
    [],
  );
  assert.deepEqual(DEFAULT_CONFIG.scripts, []);

  for (const scripts of [
    true,
    "scripts/*.ts",
    [7],
    ["/scripts/*.ts"],
    ["../scripts/*.ts"],
    ["scripts/../*.ts"],
    ["C:/scripts/*.ts"],
    ["scripts\\*.ts"],
    [":(exclude)*"],
  ])
    assert.throws(
      () => parseConfig({ playwrightImports: ["@playwright/test"], scripts }),
      /scripts/,
    );
});

test("a script PR records changed outcomes, additions, removals and unread entries from Git", (t) => {
  const cwd = tempDir(t, "behaviorproof-scripts-");

  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

  const write = (path: string, text: string) =>
    writeFileSync(join(cwd, path), text);

  git("init", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.com");
  mkdirSync(join(cwd, "scripts"));
  mkdirSync(join(cwd, ".behaviorproof"));
  write(
    "scripts/settings-e2e.ts",
    `${imports}await page.getByRole('button', {name:'Save'}).click(); assert.equal(await page.getByRole('status').textContent(), 'Saved');`,
  );
  write(
    "scripts/removed-e2e.ts",
    `import {ok} from 'node:assert'; ok(removed, 'old account is removed');`,
  );
  git("add", ".");
  git("commit", "-m", "base");
  const baseRef = git("rev-parse", "HEAD");
  assert.equal(captureSuite({ cwd, ref: baseRef }).tests.length, 0);
  write(
    ".behaviorproof/config.json",
    JSON.stringify({
      playwrightImports: ["@playwright/test"],
      scripts: ["scripts/*-e2e.ts"],
    }),
  );
  write(
    "scripts/settings-e2e.ts",
    `${imports}await page.getByRole('button', {name:'Save'}).click(); assert.equal(await page.getByRole('status').textContent(), 'Synced');`,
  );
  write(
    "scripts/new-e2e.ts",
    `${imports}await page.getByRole('button', {name:'Create'}).click(); assert.ok(created, 'new account is available');`,
  );
  write("scripts/unread-e2e.ts", 'console.log("nothing readable");');
  git("rm", "scripts/removed-e2e.ts");
  git("add", ".");
  git("commit", "-m", "head");

  const capture = captureRepository({
    cwd,
    baseRef,
    headRef: "HEAD",
    prBody: "## Behaviour changes\n\nNone",
  });

  assert.equal(capture.base.tests.length, 2, "head config governs both refs");
  assert.equal(capture.head.tests.length, 2);
  assert.deepEqual(
    capture.testChanges.map(({ path, status }) => [path, status]),
    [
      ["scripts/new-e2e.ts", "added"],
      ["scripts/removed-e2e.ts", "deleted"],
      ["scripts/settings-e2e.ts", "modified"],
    ],
  );
  assert.ok(
    !capture.codeChanges?.some(({ path }) => path.startsWith("scripts/")),
  );

  const record = renderReport(
    createBehaviourReport(capture, reviewDeterministically(capture)),
  );

  assert.match(record, /New behaviours proven by E2E/);
  assert.match(record, /Behaviour intent changes/);
  assert.match(record, /Behaviours no longer pinned/);
  assert.match(record, /Saved/);
  assert.match(record, /Synced/);
  // The PR adds the unread script, so the record lists it (#641).
  assert.match(
    record,
    /- \*\*Unread test entries:\*\*\n {2}- `scripts\/unread-e2e\.ts:1` — script test reads no steps or outcomes\n/,
  );
  assert.match(record, /1 unread/);
  assert.deepEqual(captureSuite({ cwd, ref: "HEAD" }).unparsed, [
    {
      path: "scripts/unread-e2e.ts",
      line: 1,
      reason: "script test reads no steps or outcomes",
    },
  ]);
  write(
    ".behaviorproof/config.json",
    JSON.stringify({
      playwrightImports: ["@playwright/test"],
      scripts: ["scripts/*-e2e.ts"],
      ignore: ["scripts/settings-"],
    }),
  );
  git("add", ".");
  git("commit", "-m", "ignore settings");

  const ignored = captureRepository({
    cwd,
    baseRef: "HEAD^",
    headRef: "HEAD",
    prBody: "",
  });

  assert.deepEqual(ignored.base.newlyIgnored, [
    { path: "scripts/settings-e2e.ts", tests: 1 },
  ]);
  assert.ok(
    !ignored.head.tests.some(({ path }) => path === "scripts/settings-e2e.ts"),
  );
  assert.throws(
    () =>
      captureSuite({ cwd, ref: "HEAD" }, { ...CAPTURE_LIMITS, fileBytes: 8 }),
    /cap/,
  );
});

test("boolean check reporters expose named outcomes without an invented checkbox action", () => {
  const read =
    fact(`${imports}function check(name, passed) { checks.push({name,passed}); }
    check('the receipt lists every scanned item', event.total === 42);`);

  assert.deepEqual(read.steps, []);
  assert.deepEqual(read.interactions, []);
  assert.deepEqual(read.expectations, ["the receipt lists every scanned item"]);
});

test("large scripts retain bounded steps and outcomes with a digest of every item", () => {
  const checks = Array.from(
    { length: 120 },
    (_, index) =>
      `check('condition ${index} remains true', value${index});
check('step ${index}', async () => {});`,
  ).join("\n");

  const source = `${imports}function check(name, passed) { checks.push({name, passed}); }\n${checks}`;
  const read = fact(source);
  const changed = fact(source.replace("condition 119", "last condition"));
  const moved = fact(source.replace("step 119", "last step"));
  assert.equal(read.expectations.length, 100);
  assert.equal(read.steps.length, 100);
  assert.equal(read.expectations[98], "condition 98 remains true");
  assert.equal(read.steps[98], "step 98");
  assert.match(
    read.expectations[99]!,
    /^…and 21 more \(sha256 [a-f0-9]{12}\)$/,
  );
  assert.match(read.steps[99]!, /^…and 21 more \(sha256 [a-f0-9]{12}\)$/);
  assert.notEqual(read.expectations[99], changed.expectations[99]);
  assert.notEqual(read.steps[99], moved.steps[99]);
  assert.notEqual(read.sourceHash, changed.sourceHash);
});

test("direct failure guards read their required condition instead of claiming their error message passed", () => {
  const read =
    fact(`if (snapshot.state !== "ok") throw new Error("snapshot is broken");
    if (!saved) { throw new Error("settings were lost"); }
    if (failed.length > 0) throw new Error("some checks failed");`);

  assert.deepEqual(read.expectations, [
    'snapshot.state is "ok"',
    "saved is truthy",
    "failed.length > 0 is false",
  ]);
  assert.ok(!read.expectations.includes("snapshot is broken"));
});

test("reads the short message overload for throws and rejects", () => {
  assert.deepEqual(
    fact(
      `${imports}assert.rejects(connect, 'connection is refused'); assert.throws(load, 'invalid settings are refused');`,
    ).expectations,
    ["connection is refused", "invalid settings are refused"],
  );
});

test("does not turn a called production helper's safety guard into a script outcome", () => {
  const read = readScriptTest(
    path,
    `import {run} from './operation'; await run();`,
    {
      resolve: () => ({
        path: "scripts/operation.ts",
        source:
          'export function run() { if (closed) throw new Error("closed"); }',
      }),
    },
  );

  assert.deepEqual(read.facts, []);
  assert.equal(
    read.unparsed[0]?.reason,
    "script test reads no steps or outcomes",
  );
});

test("reads nested local check titles without inventing checkbox actions", () => {
  const read = fact(`async function main() {
    function check(name, passed) { checks.push({name,passed}); }
    check('an invited member can join', member.joined);
  } await main();`);

  assert.deepEqual(read.steps, []);
  assert.deepEqual(read.interactions, []);
  assert.deepEqual(read.expectations, ["an invited member can join"]);
});

test("titles ignore declaration comments, instructions and directives and join header lines", () => {
  for (const comment of [
    "Basket totals on this page round to whole pence before tax.",
    "Each receipt line the fake till prints for a coupon.",
    "Shelf labels in this list sort by the author's surname.",
  ]) {
    assert.equal(
      fact(
        `${imports}// ${comment}\ndeclare global { interface Window {} }\nassert.ok(saved);`,
      ).title,
      "saved basket",
    );
  }

  for (const verb of [
    "Run",
    "Runs",
    "Run:",
    "Drives",
    "Starts",
    "Uses",
    "Writes",
    "Launches",
    "Spawns",
  ]) {
    assert.equal(
      fact(
        `// ${verb} the service. Saved accounts\n// remain readable.\n${imports}assert.ok(saved);`,
      ).title,
      "Saved accounts remain readable",
    );
  }

  for (const directive of [
    "@ts-check",
    "eslint no-console",
    "SPDX-License-Identifier: MIT",
    "Copyright 2026",
  ]) {
    assert.equal(
      fact(`// ${directive}\n${imports}assert.ok(saved);`).title,
      "saved basket",
    );
  }
});

test("boolean check names are outcomes and condition-first messages never claim success", () => {
  const read =
    fact(`${imports}function check(name, passed) { checks.push({name, passed}); }
check('a guest joins with the shared list link', joined, detail);
check(ready && allowed, 'no delivery address form is shown');
check(\`saved accounts remain available\`, available);
check(\`a guest joins with \${link}\`, joined);
check('opens the account', async () => { assert.ok(saved, 'the account is visible'); });`);

  assert.deepEqual(read.expectations, [
    "a guest joins with the shared list link",
    "ready && allowed is truthy",
    "saved accounts remain available",
    "a guest joins with <link>",
    "the account is visible",
  ]);
  assert.deepEqual(read.steps, ["opens the account"]);
  assert.ok(!read.preferredOutcomes?.includes("ready && allowed is truthy"));
});

test("local function reach follows arguments, callback references, nested arrows and cycles", () => {
  const read = fact(`${imports}
    function unused() { assert.ok(false, 'unreachable'); }
    const unusedArrow = () => assert.ok(false, 'unreachable arrow');
    function runCase(item) { assert.ok(item, 'the case is accepted'); }
    async function main() {
      const nested = (value) => { deep(value); };
      function deep(value) { deeper(value); }
      const deeper = (value) => { final(value); };
      function final(value) { assert.ok(value, 'a nested account is available'); main(value); }
      cases.map(runCase);
      nested(account);
    }
    main(input).catch(console.error);
  `);

  assert.deepEqual(read.expectations, [
    "the case is accepted",
    "a nested account is available",
  ]);
});

test("local function names respect nested bindings and parameter shadowing", () => {
  const read = fact(`${imports}
    function operation() { assert.ok(false, 'outer function is unreachable'); }
    function main() {
      const operation = () => assert.ok(inner, 'the inner operation succeeds');
      operation();
      function run(operation) { operation(); }
      run(external);
    }
    main();
  `);

  assert.deepEqual(read.expectations, ["the inner operation succeeds"]);
});

test("script wording prefers human outcomes and keeps complete facts outside the short statement", () => {
  const long =
    "the account remains visible " + "after a saved change ".repeat(10);

  const read =
    fact(`${imports}function check(name, passed) { checks.push({name, passed}); }
assert.equal(status, 200);
assert.ok(saved, 'the account is saved');
check('a guest joins with the shared list link', joined);
assert.ok(visible, ${JSON.stringify(long)});
assert.ok(done, 'the operation ends');`);

  const wording = englishFromFact(read);
  assert.equal(wording.given, "a fresh run");
  assert.equal(wording.when, "saved basket runs");
  assert.deepEqual(wording.then.slice(0, 2), [
    "the account is saved",
    "a guest joins with the shared list link",
  ]);
  assert.ok(long.startsWith(wording.then[2]!.slice(0, -1) + " "));
  assert.ok(wording.then[2]!.length <= 100);
  assert.equal(wording.then[3], "2 more");
  assert.equal(read.expectations[3], long.trim());
  assert.equal(read.source, undefined);
});

test("changed script records show bounded deltas and full folded facts even past line eighty", (t) => {
  const cwd = tempDir(t, "behaviorproof-script-record-");

  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

  git("init", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.com");
  mkdirSync(join(cwd, "scripts"));
  mkdirSync(join(cwd, ".behaviorproof"));
  writeFileSync(
    join(cwd, ".behaviorproof/config.json"),
    JSON.stringify({
      playwrightImports: ["@playwright/test"],
      scripts: ["scripts/**/*-e2e.ts"],
    }),
  );

  writeFileSync(join(cwd, ".behaviorproof/catalogue.json"), "[]\n");

  const setup =
    `${imports}function check(name, passed) { checks.push({name, passed}); }\n` +
    "// setup\n".repeat(90);

  writeFileSync(
    join(cwd, path),
    setup +
      `await page.getByRole('button', {name:'Old'}).click(); check('the old account remains', saved);`,
  );
  git("add", ".");
  git("commit", "-m", "base");
  const baseRef = git("rev-parse", "HEAD");

  const checks = Array.from(
    { length: 7 },
    (_, index) => `check('member ${index} can join', joined);`,
  ).join("\n");

  const head =
    setup +
    `await page.getByRole('button', {name:'Create'}).click(); ${checks}`;

  writeFileSync(join(cwd, path), head);
  git("add", ".");
  git("commit", "-m", "head");

  const capture = captureRepository({
    cwd,
    baseRef,
    headRef: "HEAD",
    prBody: "",
  });

  assert.equal(
    capture.head.tests.length,
    1,
    "recursive globs include root scripts",
  );
  assert.equal(capture.head.tests[0]!.source, undefined);

  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
  );

  const record = renderReport(report);

  const visible = record.split("<details><summary>All captured")[0]!;
  assert.match(
    visible,
    /\*\*Now also checks:\*\* member 0 can join;.*member 4 can join, and 2 more/,
  );
  assert.doesNotMatch(visible, /member 5 can join/);
  assert.match(visible, /\*\*No longer checks:\*\* the old account remains/);
  assert.match(visible, /\*\*Now also does:\*\* clicks the "Create" button/);
  assert.match(visible, /\*\*No longer does:\*\* clicks the "Old" button/);
  assert.doesNotMatch(
    record,
    /\*\*Was:|\*\*Now:|Show test|Only code the capture does not read changed/,
  );
  assert.match(record, /member 6 can join/);
  assert.match(record, /\[scripts\/saved-basket-e2e.ts:1\]\(/);
  assert.equal(report.changeRecords?.[0]?.facts?.expectations.length, 7);
  writeFileSync(join(cwd, path), head + "\nconst reportFolder = 'after';");
  git("add", ".");
  git("commit", "-m", "change report folder");

  const tidied = captureRepository({
    cwd,
    baseRef: "HEAD^",
    headRef: "HEAD",
    prBody: "",
  });

  const uncertainRecord = renderReport(
    createBehaviourReport(tidied, reviewDeterministically(tidied)),
  );

  assert.match(
    uncertainRecord,
    /Code changed that capture does not read, so preservation is not proven/,
  );
  assert.match(uncertainRecord, /^\*\*Behaviour change is not established\./m);
});

test("a file that only exports its scenarios is read from those scenarios", () => {
  const read = readScriptTest(
    path,
    `${imports}export async function runScenario() { assert.ok(saved, "the login stays saved"); }`,
  );

  assert.equal(read.unparsed.length, 0);
  assert.deepEqual(read.facts[0]?.expectations, ["the login stays saved"]);
});

test("a file with no exports and nothing to read stays unread with its reason", () => {
  const read = readScriptTest(path, `${imports}const unused = 1;`);

  assert.deepEqual(read.facts, []);
  assert.equal(
    read.unparsed[0]?.reason,
    "script test reads no steps or outcomes",
  );
});

test("a script test needs outcomes, not a captured user action, to prove a behaviour", () => {
  const fact = readScriptTest(
    path,
    `${imports}assert.equal(status, 200, "the service answers");`,
  ).facts[0]!;

  assert.deepEqual(fact.interactions, []);
  assert.equal(actsAndAsserts(fact), true);
  assert.equal(
    fact.orientation.deductions.some(({ principle }) => principle === "P2"),
    false,
  );
});

test("a boolean condition reads as what it states", () => {
  const read = readScriptTest(
    path,
    `${imports}assert.ok(page.delivery === "express"); assert.ok(page.coupon !== ""); assert.ok(saved);`,
  );

  assert.deepEqual(read.facts[0]?.expectations, [
    'page.delivery is "express"',
    'page.coupon is not ""',
    "saved is truthy",
  ]);
});

test("a long comment sentence does not become the title", () => {
  const sentence = "word ".repeat(30).trim();

  const read = readScriptTest(
    path,
    `// ${sentence}.\n${imports}assert.ok(saved);`,
  );

  assert.notEqual(read.facts[0]?.title, sentence);
});

test("human outcomes after the item cap still lead the short script statement", () => {
  const values = Array.from(
    { length: 120 },
    (_, index) => `assert.ok(value${index});`,
  ).join("\n");

  const read = fact(
    `${imports}${values} assert.ok(joined, 'a guest joins with the shared list link');`,
  );

  assert.equal(read.expectations.length, 100);
  assert.deepEqual(englishFromFact(read).then, [
    "a guest joins with the shared list link",
  ]);
});

test("an unreachable launcher cannot add its companion's outcomes", () => {
  const read = readScriptTest(
    path,
    `${imports}function unused() { spawn('scripts/unreachable.ts'); } assert.ok(saved, 'the account remains');`,
    {
      resolve: () => ({
        path: "scripts/unreachable.ts",
        source: `${imports}assert.ok(false, 'unreachable companion');`,
      }),
    },
  );

  assert.deepEqual(read.facts[0]?.expectations, ["the account remains"]);
});

test("large script lists also retain unphrased outcomes and matcher names", () => {
  const unphrased = Array.from(
    { length: 110 },
    (_, index) =>
      `expect(page.getByText('message ${index}')).toBeVisible({visible: shown});`,
  ).join("\n");

  const read = fact(unphrased);
  assert.equal(read.unphrasedOutcomes?.length, 100);
  assert.match(
    read.unphrasedOutcomes![99]!,
    /^…and 11 more \(sha256 [a-f0-9]{12}\)$/,
  );

  const matchers = Array.from(
    { length: 110 },
    (_, index) => `expect(result).matcher${index}();`,
  ).join("\n");

  const other = fact(
    `await page.getByRole('button', {name:'Save'}).click(); ${matchers}`,
  );

  assert.equal(other.assertions.length, 100);
  assert.match(other.assertions[99]!, /^…and 11 more \(sha256 [a-f0-9]{12}\)$/);
});

test("type names, property keys and uncalled aliases supply no local proof", () => {
  const read = fact(`${imports}
    function unused() { assert.ok(false, 'unreachable function'); }
    type Shape = typeof unused;
    const alias = unused;
    register({unused: true});
    assert.ok(saved, 'the account remains');
  `);

  assert.deepEqual(read.expectations, ["the account remains"]);
});

test("Playwright keeps ignoring array destructuring of node assert", () => {
  const read = extractTestFacts(
    path,
    `import {test} from '@playwright/test';
    const [ok] = require('node:assert');
    test('the account remains visible', async ({page}) => { ok(await page.getByRole('status').isVisible()); });`,
  );

  assert.deepEqual(read[0]?.expectations, []);
});

test("scripts follow scenario arrays and browser-serialised callbacks only when used", () => {
  const read = fact(`${imports}
    function unused() { assert.ok(false, 'unused'); }
    const unusedCases = [unused];
    function join() { assert.ok(joined, 'a member joins'); }
    const leave = () => assert.ok(left, 'a member leaves');
    const scenarios = [join, leave];
    for (const scenario of scenarios) await scenario();
    function browserCheck() { if (delivered !== expected) throw new Error('wrong payload'); }
    await window.webContents.executeJavaScript(\`(\${browserCheck.toString()})(input)\`);
  `);

  assert.deepEqual(read.expectations, [
    "a member joins",
    "a member leaves",
    "delivered is expected",
  ]);
});

// Inputs from review/probes-src: keep the reproduced failures at public seams.
function reviewRepo(
  t: Parameters<typeof tempDir>[0],
  base: Record<string, string>,
  head: Record<string, string | null>,
  scripts = ["scripts/*-e2e.ts"],
  limits = CAPTURE_LIMITS,
) {
  const cwd = tempDir(t, "behaviorproof-script-review-");

  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();

  git("init", "-q", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.invalid");

  const put = (files: Record<string, string | null>) => {
    for (const [name, text] of Object.entries(files)) {
      if (text === null) {
        git("rm", name);
        continue;
      }

      mkdirSync(join(cwd, name, ".."), { recursive: true });
      writeFileSync(join(cwd, name), text);
    }

    git("add", ".");
    git("commit", "-qm", "fixture", "--allow-empty");
  };

  put({
    ".behaviorproof/config.json": JSON.stringify({
      playwrightImports: ["@playwright/test"],
      scripts,
    }),
    ...base,
  });
  const baseRef = git("rev-parse", "HEAD");
  put(head);

  const capture = captureRepository(
    {
      cwd,
      baseRef,
      headRef: "HEAD",
      prBody: "## Behaviour changes\n\nNone",
    },
    limits,
  );

  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
  );

  return { capture, report, markdown: renderReport(report), cwd };
}

const checking =
  "function check(name, ok) { if (!ok) throw new Error(name); }\n";

test("a named check retains its condition and a changed condition breaks its contract", (t) => {
  const r = reviewRepo(
    t,
    { [path]: checking + 'check("a removed member is refused", s === 403);' },
    { [path]: checking + 'check("a removed member is refused", true);' },
  );

  assert.equal(r.report.changeRecords?.[0]?.contract?.verdict, "changed");
  assert.equal(r.report.changeRecords?.[0]?.contract?.breaksContract, true);
  assert.match(
    r.markdown,
    /\*\*Check changed:\*\* a removed member is refused: `s === 403` → `true`/,
  );
  assert.doesNotMatch(
    r.markdown,
    /1 tidied|its captured steps and outcomes did not/,
  );
  assert.equal(actsAndAsserts(r.capture.head.tests[0]!), false);
});

test("a named assertion retains its values and assertion method in the record", (t) => {
  for (const next of [
    'assert.equal(s, 200, "a removed member is refused")',
    'assert.notEqual(s, 403, "a removed member is refused")',
  ]) {
    const r = reviewRepo(
      t,
      {
        [path]:
          imports + 'assert.equal(s, 403, "a removed member is refused");',
      },
      { [path]: imports + next },
    );

    assert.equal(r.report.changeRecords?.[0]?.contract?.verdict, "changed");
    assert.equal(r.report.changeRecords?.[0]?.contract?.breaksContract, true);
    assert.match(r.markdown, /\*\*Check changed:\*\*/);
    assert.doesNotMatch(r.markdown, /its captured steps and outcomes did not/);
  }
});

test("an unchanged script reports a companion or imported helper change and deletion", (t) => {
  for (const companion of [true, false]) {
    const entry = companion
      ? 'spawn("bun", ["scripts/entry.ts"]);'
      : 'import {verify} from "./entry.ts"; verify();';

    const helper = companion
      ? imports + 'assert.ok(saved, "the row stays");'
      : imports +
        'export function verify(){assert.ok(saved, "the row stays");}';

    const r = reviewRepo(
      t,
      {
        [path]: entry + imports + 'assert.ok(z, "z stays");',
        "scripts/entry.ts": helper,
      },
      {
        "scripts/entry.ts": helper.replace(
          'assert.ok(saved, "the row stays");',
          "",
        ),
      },
    );

    assert.ok(
      r.capture.testChanges.some(
        (c) => c.path === path && c.status === "modified",
      ),
    );
    assert.ok(!r.capture.codeChanges?.length);
    assert.match(r.markdown, /No longer checks.*the row stays/);
  }

  const r = reviewRepo(
    t,
    {
      [path]: 'spawn("bun", ["scripts/entry.ts"]);',
      "scripts/entry.ts": imports + 'assert.ok(saved, "the row stays");',
    },
    { "scripts/entry.ts": null },
  );

  assert.ok(
    r.capture.testChanges.some(
      (c) => c.path === path && c.status === "deleted",
    ),
  );
  assert.match(r.markdown, /Behaviours no longer pinned/);
  assert.ok(!r.capture.codeChanges?.length);
});

test("helper source changes list no script when its captured facts stay the same", (t) => {
  const r = reviewRepo(
    t,
    {
      [path]: 'import {verify} from "./lib.ts"; verify();',
      "scripts/lib.ts":
        imports + "export function verify(){assert.ok(saved); console.log(1);}",
    },
    {
      "scripts/lib.ts":
        imports + "export function verify(){assert.ok(saved); console.log(2);}",
    },
  );

  assert.ok(!r.capture.testChanges.some((c) => c.path === path));
  assert.ok(!r.capture.codeChanges?.length);
});

test("preconditions literal checks and logging checks never pin a behaviour", () => {
  for (const body of [
    'if (!process.env.TOKEN) throw new Error("usage");',
    'if (!process.argv.includes("--write-orders")) throw new Error("usage");',
    'if (process.platform !== "darwin") throw new Error("platform");',
    'if (Date.now() > deadline) throw new Error("timeout");',
    "assert.ok(true);",
    "assert.ok(1);",
    'assert.ok("yes");',
    "assert.ok(process.env.TOKEN);",
    checking + 'check("the row survives", true);',
    checking + 'check("the row survives", false);',
    'function check(n, ok){console.log(n, ok)} check("the row survives", row.saved);',
  ]) {
    const read = readScriptTest(path, imports + body);
    assert.ok(
      read.facts.every((f) => !actsAndAsserts(f)),
      body,
    );
    assert.deepEqual(
      read.facts.flatMap((f) => f.expectations),
      [],
      body,
    );
  }
});

test("a standalone script that asserts a constant gets advice to check a product outcome", (t) => {
  const { markdown } = reviewRepo(
    t,
    {},
    {
      [path]: imports + 'assert.ok(true, "the payment is recorded");',
    },
  );

  assert.match(markdown, /New behaviours not pinned/);
  assert.match(
    markdown,
    /Action improvements\*\* — make changed tests check observable results/,
  );
});

test("failure guards and exported roots stay captured without claiming proof", (t) => {
  for (const body of [
    'if (!saved) throw new Error("lost");',
    'export function need(v){if(!v) throw new Error("missing");}',
    imports + "export function scenario(){assert.ok(saved);}",
  ]) {
    const r = reviewRepo(t, {}, { [path]: body });
    assert.equal(r.capture.head.tests.length, 1);
    assert.equal(actsAndAsserts(r.capture.head.tests[0]!), false);
    assert.match(r.markdown, /New behaviours not pinned/);
    assert.match(
      r.markdown.split("<details")[0]!,
      /it only has failure guards, no asserted outcome|exported functions without a call/,
    );
    assert.doesNotMatch(r.markdown, /New behaviours proven by E2E/);
  }
});

test("only launcher arguments within script scope or the same directory supply companions", () => {
  const resolve = () => ({
    path: "src/lib.ts",
    source: imports + 'assert.ok(saved); await page.click("x");',
  });

  for (const body of [
    'const f = "src/lib.ts";',
    'spawn("bun", ["src/lib.ts"]);',
  ]) {
    const read = readScriptTest(path, body, { resolve });
    assert.deepEqual(read.facts, []);
  }

  const read = readScriptTest(
    path,
    'run(process.execPath, ["build", join(scriptsRoot, "entry-electron.ts")]);',
    {
      resolve: () => ({
        path: "scripts/entry-electron.ts",
        source: imports + "assert.ok(saved);",
      }),
    },
  );

  assert.deepEqual(read.facts[0]?.expectations, ["saved is truthy"]);
});

test("node assert aliases and bare assert calls retain their actual meaning", () => {
  assert.deepEqual(
    fact('const { strictEqual } = require("node:assert"); strictEqual(s, 403);')
      .expectations,
    ["s is 403"],
  );
  assert.deepEqual(
    fact('const { strictEqual: eq } = require("node:assert"); eq(s, 403);')
      .expectations,
    ["s is 403"],
  );
  assert.deepEqual(
    fact('import {strict as assert} from "node:assert"; assert(ok);')
      .expectations,
    ["ok is truthy"],
  );
  assert.deepEqual(
    fact(imports + 'assert(ok, "the row survives");').expectations,
    ["the row survives"],
  );
});

test("script config rejects a double star inside a path segment", () => {
  assert.throws(
    () =>
      parseConfig({
        playwrightImports: ["@playwright/test"],
        scripts: ["scripts/**-e2e.ts"],
      }),
    /whole path segment/,
  );
});

test("a pure file rename never says the script body changed", (t) => {
  const source =
    imports +
    'assert.ok(saved, "the row survives");\n' +
    "// unchanged\n".repeat(10);

  const r = reviewRepo(
    t,
    { [path]: source },
    { [path]: null, "scripts/new-e2e.ts": source },
  );

  assert.match(r.markdown, /(?:file moved|file was renamed)/i);
  assert.doesNotMatch(r.markdown, /The script changed/);
});

test("nested destructured catch and loop bindings hide outer assertions", () => {
  for (const body of [
    "function run({bad}){bad();} run(input);",
    "function run([bad]){bad();} run(input);",
    "function run(){const {bad}=lib;bad();} run();",
    "try{x()}catch(bad){bad();}",
    "for(let bad=lib;;){bad();}",
    "for(const {bad} of lib){bad();}",
  ]) {
    const read = readScriptTest(
      path,
      imports + "function bad(){assert.ok(badThing);}\n" + body,
    );

    assert.deepEqual(
      read.facts.flatMap((f) => f.expectations),
      [],
      body,
    );
  }
});

test("large messages comments and undeclared calls have bounded capture cost", () => {
  const start = performance.now();

  const read = readScriptTest(
    path,
    "/*" +
      "\n".repeat(80000) +
      "*/\n" +
      imports +
      "f();\n".repeat(20000) +
      `assert.ok(saved, "the server lists ${" as ".repeat(80000)}");`,
  );

  assert.equal(read.facts.length, 1);
  assert.ok(JSON.stringify(read).length < 20000);
  assert.ok(
    performance.now() - start < 5000,
    "bounded read must finish within five seconds",
  );
}, 10000);

test("a deep local function chain becomes an unread entry instead of crashing capture", (t) => {
  const chain =
    imports +
    "f0();\n" +
    Array.from(
      { length: 3000 },
      (_, i) => `function f${i}(){f${i + 1}();}\n`,
    ).join("") +
    "function f3000(){assert.ok(saved);}";

  const r = reviewRepo(t, {}, { [path]: chain });
  assert.deepEqual(r.capture.head.tests, []);
  assert.match(r.capture.head.unparsed?.[0]?.reason ?? "", /script.*depth/);
});

test("configured Playwright imports take precedence over script globs", (t) => {
  const source =
    'import {test,expect} from "@playwright/test";\n' +
    ["one", "two"]
      .map(
        (name) =>
          `test("${name}", async({page})=>{await page.click("${name}");await expect(page.locator("a")).toBeVisible();});`,
      )
      .join("\n");

  const r = reviewRepo(t, { "e2e/a.spec.ts": source }, {}, ["e2e/**"]);
  assert.equal(r.capture.head.tests.length, 2);
  assert.ok(r.capture.head.tests.every((f) => f.kind === undefined));
});

test("dropping script scope names every file that left the record even when gutted or deleted", (t) => {
  for (const next of ["", null]) {
    const r = reviewRepo(
      t,
      { [path]: imports + "assert.ok(saved);" },
      {
        [path]: next,
        ".behaviorproof/config.json": JSON.stringify({
          playwrightImports: ["@playwright/test"],
          scripts: [],
        }),
      },
    );

    assert.deepEqual(r.capture.base.newlyIgnored, [
      { path, tests: 1, scriptScope: true },
    ]);
    assert.match(r.markdown, /saved-basket-e2e.ts/);
    assert.doesNotMatch(
      r.markdown,
      /No production code or E2E changes|changed file with no known behaviour/,
    );
    assert.ok(!r.capture.codeChanges?.length);
  }
});

test("folded script details share the source budget and remain whole across pages", (t) => {
  const big =
    imports +
    Array.from(
      { length: 150 },
      (_, i) =>
        `assert.ok(a${i}, ${JSON.stringify("outcome " + i + " " + "x".repeat(480))});`,
    ).join("\n");

  const files = Object.fromEntries(
    Array.from({ length: 8 }, (_, i) => [`scripts/s${i}-e2e.ts`, big]),
  );

  const r = reviewRepo(t, {}, files);
  assert.ok(
    r.markdown.length < 60000,
    `record has ${r.markdown.length} characters`,
  );
  const pages = paginateReport(r.markdown, 12000);
  assert.ok(pages.length > 1);

  for (const page of pages)
    assert.equal(
      (page.match(/<details>/g) ?? []).length,
      (page.match(/<\/details>/g) ?? []).length,
    );
});

test("outcome changes beyond the item cap name the limit and file diff without digest outcomes", (t) => {
  const big =
    imports +
    Array.from(
      { length: 150 },
      (_, i) => `assert.ok(a${i}, "outcome ${i}");`,
    ).join("\n");

  const r = reviewRepo(
    t,
    { [path]: big },
    { [path]: big.replace('assert.ok(a140, "outcome 140");', "") },
  );

  assert.match(r.markdown, /outcome.*past the first 99.*changed.*file diff/i);
  assert.doesNotMatch(
    r.markdown,
    /No longer checks:.*sha256|Now also checks:.*sha256|Removed outcomes[\s\S]*sha256/,
  );
});

test("broad script globs leave non-source files out of unread entries", (t) => {
  const r = reviewRepo(
    t,
    {},
    {
      "scripts/README.md": "# Hello",
      "scripts/data.json": '{"x":1}',
      "scripts/run.sh": "#!/bin/sh\nexit 1",
    },
    ["scripts/**"],
  );

  assert.deepEqual(r.capture.head.unparsed, []);
  assert.deepEqual(r.capture.head.tests, []);
});

test("a package launcher preload remains support without changing unchanged facts", (t) => {
  const r = reviewRepo(
    t,
    {
      [path]: imports + "assert.ok(saved);",
      "scripts/preload-electron.mjs": "export const electron = {};",
      "package.json": JSON.stringify({
        scripts: {
          e2e: `bun --preload ./scripts/preload-electron.mjs ${path}`,
        },
      }),
    },
    {
      "scripts/preload-electron.mjs": "export const electron = {shell: true};",
    },
  );

  assert.ok(!r.capture.testChanges.some((c) => c.path === path));
  assert.ok(!r.capture.codeChanges?.length);
});

test("check reporters must record their boolean rather than an unrelated value", () => {
  for (const body of [
    "console.log(n, ok); result = 1;",
    "results.push(n); console.log(ok);",
  ]) {
    const read = readScriptTest(
      path,
      `function check(n, ok){${body}} check("the row survives", saved);`,
    );

    assert.deepEqual(
      read.facts.flatMap((f) => f.expectations),
      [],
    );
  }

  for (const body of [
    "results.push({n, ok});",
    "result = ok;",
    "if (!ok) process.exitCode = 1;",
  ])
    assert.deepEqual(
      fact(`function check(n, ok){${body}} check("the row survives", saved);`)
        .expectations,
      ["the row survives"],
    );
});

test("script comparison and guard fields are validated at the artifact boundary", (t) => {
  const r = reviewRepo(
    t,
    {},
    { [path]: imports + 'assert.ok(saved, "the row survives");' },
  );

  assert.ok(r.capture.head.tests[0]?.outcomeChecks?.length);
  assert.deepEqual(
    parseCaptureArtifact(r.capture).head.tests[0]?.outcomeChecks,
    r.capture.head.tests[0]?.outcomeChecks,
  );

  for (const fields of [
    { guardOutcomesOnly: false },
    { kind: undefined, guardOutcomesOnly: true },
    { outcomeChecks: [{ name: "check", condition: "x".repeat(513) }] },
    { outcomeChecks: [{ name: "check", condition: "x", extra: true }] },
  ])
    assert.throws(() =>
      parseCaptureArtifact({
        ...r.capture,
        head: {
          ...r.capture.head,
          tests: [{ ...r.capture.head.tests[0], ...fields }],
        },
      }),
    );
});

test("thousands of unrelated source literals do not multiply Git calls", (t) => {
  const literals = (count: number) =>
    imports +
    Array.from({ length: count }, (_, i) => `const v${i} = "f${i}.ts";`).join(
      "\n",
    ) +
    "assert.ok(saved);";

  const calls = [
    vi.spyOn(childProcess, "execFileSync"),
    vi.spyOn(childProcess, "spawnSync"),
    vi.spyOn(childProcess, "execSync"),
  ];

  syncBuiltinESMExports();
  t.onTestFinished(() => {
    for (const spy of calls) spy.mockRestore();
    syncBuiltinESMExports();
  });

  // Every Git call counts, from fixture setup to capture. The fixture runs
  // the same commands for one literal and for 2,000, so the difference is
  // the capture work that grows with the number of literals.
  const gitCalls = (count: number) => {
    for (const spy of calls) spy.mockClear();
    const r = reviewRepo(t, {}, { [path]: literals(count) });

    assert.equal(r.capture.head.tests.length, 1);

    const commands: unknown[] = calls.flatMap((spy) =>
      spy.mock.calls.map((call: readonly unknown[]) => call[0]),
    );

    return commands.filter((command) => /^git(?:\s|$)/.test(String(command)))
      .length;
  };

  const one = gitCalls(1);
  const many = gitCalls(2000);

  assert.ok(one > 0, "the spies see capture's Git calls");
  assert.ok(
    many - one <= 8,
    `Git calls: ${one} for one literal, ${many} for 2,000`,
  );
});

test("a condition-first check can record failures through a short-circuit push", () => {
  const read = fact(
    'const check = (condition, text) => condition || failures.push(text); check(page.payment_type === "card", "no card number field is shown");',
  );

  assert.deepEqual(read.expectations, ['page.payment_type is "card"']);
  assert.equal(actsAndAsserts(read), true);
});

test("an outside production edit lists no scripts and still follows the production path", (t) => {
  const helper = "export function run(){ return saved; }";

  const r = reviewRepo(
    t,
    {
      [path]:
        imports + 'import {run} from "../src/run.ts"; run(); assert.ok(saved);',
      "src/run.ts": helper,
    },
    { "src/run.ts": helper.replace("return", "void 0; return") },
  );

  assert.deepEqual(r.capture.testChanges, []);
  assert.deepEqual(r.capture.codeChanges, [
    { path: "src/run.ts", status: "modified" },
  ]);
  assert.match(r.markdown, /1 file changed under 1 script test/);
  assert.doesNotMatch(r.markdown, /test helper changed/);
});

test("an outside module supplying an outcome remains support and losing its assert changes the script", (t) => {
  const r = reviewRepo(
    t,
    {
      [path]:
        imports +
        'import {verify} from "../src/verify.ts"; verify(); assert.ok(other);',
      "src/verify.ts":
        imports +
        'export function verify(){assert.ok(saved, "the row stays");}',
    },
    { "src/verify.ts": "export function verify(){}" },
  );

  assert.ok(r.capture.testChanges.some((c) => c.path === path));
  assert.ok(!r.capture.codeChanges?.length);
  assert.match(r.markdown, /No longer checks.*the row stays/);
});

test("a shared script helper changes only users whose compared facts differ", (t) => {
  const r = reviewRepo(
    t,
    {
      [path]: 'import {verify} from "./helpers/check.ts"; verify();',
      "scripts/other-e2e.ts":
        'import {noop} from "./helpers/check.ts"; noop();' +
        imports +
        "assert.ok(other);",
      "scripts/helpers/check.ts":
        imports +
        "export function noop(){} export function verify(){assert.ok(saved);}",
    },
    {
      "scripts/helpers/check.ts":
        imports +
        "export function noop(){void 0;} export function verify(){assert.ok(changed);}",
    },
  );

  assert.deepEqual(
    r.capture.testChanges
      .filter((c) => c.testId && !c.testId.startsWith("file:"))
      .map((c) => c.path),
    [path],
  );
  assert.ok(!r.capture.codeChanges?.length);
});

test("local throw and assertion wrappers use any name and condition-first messages describe the condition", () => {
  for (const body of [
    "if (!ok) throw new Error(msg);",
    "assert.ok(ok);",
    "checks.push({ok});",
  ]) {
    const read = fact(
      imports +
        `function expect(ok, msg){${body}} expect(wrong.status === 401, "request was accepted");`,
    );

    assert.deepEqual(read.expectations, ["wrong.status is 401"]);
    assert.deepEqual(read.assertions, ["check"]);
    assert.equal(read.guardOutcomesOnly, undefined);
    assert.deepEqual(read.outcomeChecks, [
      { name: "wrong.status is 401", condition: "wrong.status === 401" },
    ]);
  }
});

for (const [before, after] of [
  ["process.exit(passed ? 0 : 1);", "process.exit(0);"],
  ["", "process.exit(0);"],
  ['const ok = s === 403; check("m", ok);', 'const ok = true; check("m", ok);'],
  [
    'function valid(){return s === 403;} check("m", valid());',
    'function valid(){return true;} check("m", valid());',
  ],
  [
    'assert.ok(saved, "the row stays");',
    'try { assert.ok(saved, "the row stays"); } catch {}',
  ],
  [
    'assert.ok(saved, "the row stays");',
    'if (false) { assert.ok(saved, "the row stays"); }',
  ],
]) {
  test(`non-comment script edit needs a look and shows the ref diff: ${after}`, (t) => {
    const start =
      imports +
      checking +
      'assert.ok(other, "other stays");\n' +
      "// padding\n".repeat(90);

    const r = reviewRepo(
      t,
      { [path]: start + before },
      { [path]: start + after },
    );

    writeFileSync(join(r.cwd, path), "WORKTREE CONTENT MUST NOT APPEAR");

    const markdown = renderReport(
      createBehaviourReport(
        parseCaptureArtifact(r.capture),
        reviewDeterministically(r.capture),
      ),
    );

    assert.match(markdown, /Behaviour intent changes/);
    assert.match(markdown, /\*\*code changed\*\*/);
    assert.match(markdown, /1 needs a look/);
    assert.match(markdown, /preservation is not proven/);
    assert.match(markdown, /<summary>Script code diff/);
    assert.ok(markdown.includes(`+${after}`), after);

    if (before) assert.ok(markdown.includes(`-${before}`), before);
    assert.doesNotMatch(markdown, /tidied|WORKTREE CONTENT MUST NOT APPEAR/);
  });
}

test("comment and whitespace only script edits remain tidied", (t) => {
  const source = imports + 'assert.ok(saved, "the row stays");';

  const r = reviewRepo(
    t,
    { [path]: source },
    { [path]: source + "\n// a note\n" },
  );

  assert.match(r.markdown, /1 tidied/);
  assert.doesNotMatch(r.markdown, /code changed|needs a look/);
});

test("script code diffs fold at forty lines and retain the late hunk", (t) => {
  const source = imports + "assert.ok(saved);\n";

  const r = reviewRepo(
    t,
    { [path]: source },
    { [path]: source + "void 0;\n".repeat(100) },
  );

  const patch =
    r.markdown.split("<summary>Script code diff")[1]?.split("</details>")[0] ??
    "";

  assert.match(patch, /\+void 0;/);
  assert.match(patch, /diff truncated/);
  assert.ok(patch.split("\n").length <= 50);
});

for (const [label, next] of [
  [
    "order",
    'assert.ok(other, "other stays");assert.equal(s, "saved", "the row stays");',
  ],
  [
    "reflow",
    'assert.equal(s,\n  "saved", "the row stays");assert.ok(other, "other stays");',
  ],
  [
    "quotes",
    "assert.equal(s, 'saved', 'the row stays');assert.ok(other, 'other stays');",
  ],
  [
    "parentheses",
    'assert.equal((s), ("saved"), "the row stays");assert.ok(other, "other stays");',
  ],
]) {
  test(`script check ${label} changes do not break the contract`, (t) => {
    const before =
      'assert.equal(s, "saved", "the row stays");assert.ok(other, "other stays");';

    const r = reviewRepo(
      t,
      { [path]: imports + before },
      { [path]: imports + next },
    );

    assert.equal(r.report.changeRecords[0]?.contract?.breaksContract, false);
    assert.doesNotMatch(r.markdown, /Check changed|Breaks P8/);
  });
}

test("unnamed script checks normalise quotes and parentheses without losing required grouping", (t) => {
  const r = reviewRepo(
    t,
    { [path]: imports + 'assert.ok(s === "saved");' },
    { [path]: imports + "assert.ok((s === 'saved'));" },
  );

  assert.equal(r.report.changeRecords[0]?.contract?.breaksContract, false);
  assert.doesNotMatch(
    r.markdown,
    /Check changed|No longer checks|Now also checks/,
  );

  const grouped = reviewRepo(
    t,
    { [path]: imports + 'assert.equal((a + b) * c, d, "the value stays");' },
    { [path]: imports + 'assert.equal(a + b * c, d, "the value stays");' },
  );

  assert.equal(grouped.report.changeRecords[0]?.contract?.breaksContract, true);
});

test("Playwright import resolution avoids a full tree listing when scripts are off", (t) => {
  const r = reviewRepo(
    t,
    {
      "e2e/a.spec.ts":
        'import {test} from "./fixtures"; test("the row stays", async()=>{});',
      "e2e/fixtures.ts": 'export {test} from "@playwright/test";',
    },
    {},
    [],
  );

  const original = childProcess.execFileSync;

  const spy = vi
    .spyOn(childProcess, "execFileSync")
    .mockImplementation((...args: Parameters<typeof original>) => {
      const gitArgs = args[1];

      if (
        Array.isArray(gitArgs) &&
        gitArgs.includes("ls-tree") &&
        !gitArgs.includes("--")
      )
        throw new Error("full tree listing would overflow");

      return original(...args);
    });

  syncBuiltinESMExports();

  try {
    assert.equal(captureSuite({ cwd: r.cwd, ref: "HEAD" }).tests.length, 1);
  } finally {
    spy.mockRestore();
    syncBuiltinESMExports();
  }
});

test("script module listings stop at the byte cap without throwing or claiming complete proof", (t) => {
  const r = reviewRepo(
    t,
    {
      [path]:
        'import {verify} from "./z-helper.ts"; verify();' +
        imports +
        "assert.ok(other);",
      "scripts/z-helper.ts":
        imports + "export function verify(){assert.ok(saved);}",
      ...Object.fromEntries(
        Array.from({ length: 60 }, (_, i) => [
          `long-production-path/${i}.ts`,
          "",
        ]),
      ),
    },
    {},
    ["scripts/*-e2e.ts"],
    { ...CAPTURE_LIMITS, listingBytes: 1000 },
  );

  assert.ok(
    r.capture.refused?.some((entry) =>
      /module path listing.*cap/.test(entry.reason),
    ),
  );
  assert.equal(parseCaptureArtifact(r.capture).head.tests.length, 1);
  assert.equal(r.report.hardFailure, true);
});

test("capture refuses invalid script globs and returns a failing CLI status", async (t) => {
  const r = reviewRepo(t, { [path]: imports + "assert.ok(saved);" }, {}, [
    "scripts/**-e2e.ts",
  ]);

  assert.ok(
    r.capture.refused?.some((entry) => /whole path segment/.test(entry.reason)),
  );
  assert.equal(
    await run([
      "capture",
      "--cwd",
      r.cwd,
      "--base",
      "HEAD",
      "--head",
      "HEAD",
      "--out",
      join(r.cwd, "capture.json"),
    ]),
    2,
  );
});

test("an empty configured script suite uses adapter-neutral wording", (t) => {
  const r = reviewRepo(t, { [path]: 'console.log("done");' }, {});
  assert.match(r.markdown, /no E2E tests were captured/);
  assert.doesNotMatch(r.markdown, /no Playwright E2E tests were captured/);
});

test("a check with a leading argument and a trailing failure message reads its condition", () => {
  const read = readScriptTest(
    path,
    `${imports}
function check(entry, condition, text) { if (!condition) entry.failures.push(text); }
const entry = { failures: [] };
check(entry, result.itemCount === 4, "the basket did not count 4 items");`,
  );

  assert.deepEqual(read.facts[0]?.expectations, ["result.itemCount is 4"]);
});

test("a check written as a short-circuit that records the failure reads its condition", () => {
  const read = readScriptTest(
    path,
    `${imports}
const failures = [];
const check = (condition, text) => condition || failures.push(text);
check(page.step === "address", "no delivery address form is shown");`,
  );

  assert.deepEqual(read.facts[0]?.expectations, ['page.step is "address"']);
});

test("a local call that takes a string but enforces nothing still has its body read", () => {
  const read = readScriptTest(
    path,
    `${imports}
async function runCase(name, shelf) {
  const failures = [];
  const check = (condition, text) => condition || failures.push(text);
  check(page.shelf === shelf, "the list opens on another shelf");
  return { name, failures };
}
await runCase("borrowed books", "fiction");`,
  );

  assert.deepEqual(read.facts[0]?.expectations, ["page.shelf is shelf"]);
});

test("a condition reflowed over several lines is the same condition", () => {
  const one = readScriptTest(
    path,
    `${imports}assert.equal(value > 1 && value < 5, true, "in range");`,
  ).facts[0]!;

  const wrapped = readScriptTest(
    path,
    `${imports}assert.equal(
  value > 1 &&
    value < 5,
  true,
  "in range",
);`,
  ).facts[0]!;

  assert.deepEqual(wrapped.outcomeChecks, one.outcomeChecks);
});

function scriptRepo(
  t: TestContext,
  files: Record<string, string>,
  scripts: string[],
) {
  const cwd = tempDir(t, "behaviorproof-script-record-");

  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

  git("init", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.com");
  mkdirSync(join(cwd, "scripts"));
  mkdirSync(join(cwd, ".behaviorproof"));

  const config = (globs: string[]) =>
    writeFileSync(
      join(cwd, ".behaviorproof/config.json"),
      JSON.stringify({
        playwrightImports: ["@playwright/test"],
        scripts: globs,
      }),
    );

  config(scripts);

  for (const [name, source] of Object.entries(files))
    writeFileSync(join(cwd, name), source);
  git("add", ".");
  git("commit", "-m", "base");

  return { cwd, git, config, baseRef: git("rev-parse", "HEAD") };
}

function recordOf(cwd: string, baseRef: string): string {
  const capture = captureRepository({
    cwd,
    baseRef,
    headRef: "HEAD",
    prBody: "",
  });

  return renderReport(
    createBehaviourReport(capture, reviewDeterministically(capture)),
  );
}

test("a renamed script with a code edit never reads as tidied", (t) => {
  const source = `${imports}const passed = run();\nassert.ok(passed, "the run passes");\nprocess.exit(passed ? 0 : 1);\n`;

  const { cwd, git, baseRef } = scriptRepo(t, { "scripts/a-e2e.ts": source }, [
    "scripts/*-e2e.ts",
  ]);

  git("mv", "scripts/a-e2e.ts", "scripts/b-e2e.ts");
  writeFileSync(
    join(cwd, "scripts/b-e2e.ts"),
    source.replace("passed ? 0 : 1", "0"),
  );
  git("add", ".");
  git("commit", "-m", "head");

  const record = recordOf(cwd, baseRef);

  assert.doesNotMatch(record, /tidied/);
  assert.doesNotMatch(record, /The file moved/);
  assert.match(record, /code changed/);
  assert.match(record, /\+process\.exit\(0\);/);
});

test("a pure rename of a script still reads as a move", (t) => {
  const source = `${imports}assert.ok(passed, "the run passes");\n`;

  const { cwd, git, baseRef } = scriptRepo(t, { "scripts/a-e2e.ts": source }, [
    "scripts/*-e2e.ts",
  ]);

  git("mv", "scripts/a-e2e.ts", "scripts/b-e2e.ts");
  git("commit", "-m", "head");

  const record = recordOf(cwd, baseRef);

  assert.doesNotMatch(record, /code changed/);
});

test("a script a glob change drops is named in the headline", (t) => {
  const { cwd, git, config, baseRef } = scriptRepo(
    t,
    {
      "scripts/a-e2e.ts": `${imports}assert.ok(passed, "the run passes");\n`,
      "scripts/c-smoke.ts": `${imports}assert.ok(saved, "the data is saved");\n`,
    },
    ["scripts/*-e2e.ts", "scripts/*-smoke.ts"],
  );

  config(["scripts/*-e2e.ts"]);
  writeFileSync(join(cwd, "scripts/c-smoke.ts"), imports);
  git("add", ".");
  git("commit", "-m", "head");

  const record = recordOf(cwd, baseRef);

  assert.match(record, /1 E2E file left the record/);
  assert.doesNotMatch(record, /No E2E tests or test helpers changed/);
});

test("layout never hides a change inside a literal, and layout alone is no change", () => {
  const checksOf = (expression: string) =>
    readScriptTest(path, `${imports}assert.ok(${expression}, "named");`)
      .facts[0]!.outcomeChecks;

  assert.notDeepEqual(
    checksOf('a === "foo( bar"'),
    checksOf('a === "foo(bar"'),
  );
  assert.notDeepEqual(
    checksOf("a === `one\ntwo`"),
    checksOf("a === `one two`"),
  );
  assert.notDeepEqual(checksOf("/( a)/.test(b)"), checksOf("/(a)/.test(b)"));
  assert.deepEqual(checksOf("[1, 2]"), checksOf("[1, 2,]"));
  assert.deepEqual(checksOf("{ a: 1 }"), checksOf("{ a: 1, }"));
  assert.deepEqual(
    checksOf("value.a().b()"),
    checksOf("value\n  .a()\n  .b()"),
  );
});

test("failure messages name the asserted condition, while success messages and check names keep their words", () => {
  for (const message of [
    "The order was not sent to the spare warehouse.",
    "No store of X is available.",
    "The order hasn't moved.",
    "The order never moved.",
    "None moved.",
    "The order is without a store.",
    "The store is missing.",
    "The move failed.",
    "The order cannot move.",
    "The order is unable to move.",
    "The store is unavailable.",
    "Expected the order to move.",
  ]) {
    const read = fact(
      `${imports}assert.equal(moved.store, backup.store, ${JSON.stringify(message)});`,
    );

    assert.deepEqual(read.expectations, ["moved.store is backup.store"]);
    assert.doesNotMatch(
      englishFromFact(read).then.join(" "),
      /was not|No store|Expected/,
    );
  }

  const success = "The till app is found in the Applications folder.";
  assert.deepEqual(
    fact(`${imports}assert.ok(report.found, ${JSON.stringify(success)});`)
      .expectations,
    [success],
  );
  assert.deepEqual(
    fact(checking + 'check("No order is lost.", report.saved);').expectations,
    ["No order is lost."],
  );
});

test("failure messages keep a changed check labelled by its condition and avoid doubled punctuation", (t) => {
  const before = `${imports}
    assert.equal(moved.store, backup.store, "The order was not sent to the spare warehouse.");
    assert.ok(report.receiptNote, "The receipt has no pickup slip.");
    assert.ok(report.ready, "The store is ready.");`;

  const r = reviewRepo(
    t,
    { [path]: before },
    {
      [path]: before
        .replace(
          "assert.equal(moved.store, backup.store,",
          "assert.ok(moved.store,",
        )
        .replace(
          'assert.ok(report.receiptNote, "The receipt has no pickup slip.");',
          "",
        )
        .replace('assert.ok(report.ready, "The store is ready.");', ""),
    },
  );

  assert.match(
    r.markdown,
    /\*\*Check changed:\*\* moved.store is backup.store: `assert.equal\(moved.store, backup.store\)` → `assert.ok\(moved.store\)`/,
  );
  assert.match(r.markdown, /No longer checks:.*report.receiptNote is truthy/);
  assert.doesNotMatch(
    r.markdown,
    /has no pickup slip|warehouse\.:|ready\.\.|slip\.\./,
  );
});

test("the short script statement puts real outcomes ahead of requirements, narrowing and helper outcomes", (t) => {
  const requirements = [
    "Start the app.",
    "Run the server.",
    "Sign in now.",
    "Open the app.",
    "Pass a flag.",
    "Set a currency.",
    "Install the app.",
    "Use two cards.",
    "Two saved cards are needed first.",
    "Launch the app first.",
    "The test requires a currency.",
    "Please pass --currency.",
  ];

  const source =
    `${imports}import { setup } from './support'; setup();\n` +
    requirements
      .map((message) => `assert.ok(report.ready, ${JSON.stringify(message)});`)
      .join("\n") +
    'assert.ok(receipt); assert.equal(payment.state, "completed"); assert.ok(report.noDoubleCharge);';

  const r = reviewRepo(
    t,
    {},
    {
      [path]: source,
      "scripts/support.ts": `${imports}export function setup() { assert.ok(report.supportReady, "The helper is ready."); }`,
    },
  );

  const read = r.capture.head.tests[0]!;
  assert.deepEqual(englishFromFact(read).then, [
    'payment.state is "completed"',
    "report.noDoubleCharge is truthy",
  ]);
  assert.ok(read.expectations.includes("receipt is truthy"));
  assert.ok(read.preconditions?.includes("The helper is ready."));
  assert.ok(read.preconditions?.includes("Two saved cards are needed first."));
  assert.match(
    r.markdown,
    /then\*\* payment.state is "completed" and report.noDoubleCharge is truthy/,
  );
});

test("preconditions remain in the contract and supply wording when there is no other outcome", (t) => {
  const before = `${imports}assert.ok(receipt); assert.ok(report.ready, "Start the app first.");`;
  const read = fact(before);
  assert.equal(englishFromFact(read).then.length, 2);

  const r = reviewRepo(
    t,
    { [path]: before },
    { [path]: before.replace("assert.ok(receipt);", "") },
  );

  assert.match(r.markdown, /No longer checks:.*receipt is truthy/);
});

test("a newly added script passing a filename to Git leaves the file unlinked", () => {
  const path = "working-tree-e2e.mjs";
  const source = `import {spawnSync} from "node:child_process"; import assert from "node:assert/strict"; const result=spawnSync("git", ["diff","--","server.js"]); assert.equal(result.status,0);`;

  const { facts } = readScriptTest(path, source, {
    scriptPatterns: ["*-e2e.mjs"],
    resolve: (name) =>
      name === "/server.js"
        ? { path: "server.js", source: "export const port = 4000;" }
        : undefined,
  });

  const fact = facts[0]!;

  const capture = parseCaptureArtifact({
    schemaVersion: 1,
    base: { ref: "b", tests: [], catalogue: [] },
    head: { ref: "h", tests: facts, catalogue: [] },
    codeChanges: [{ status: "modified", path: "server.js" }],
    testChanges: [
      { status: "added", path, title: fact.title, testId: fact.id },
    ],
    diffs: [],
    prBody: "",
  });

  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
  );

  const markdown = renderReport(report);

  assert.deepEqual(report.code?.unmapped, ["server.js"]);
  assert.match(markdown, /How to link app code to its tests/);
  assert.doesNotMatch(markdown, /imported by/);
});

test("an unchanged script reaches production through four imports with one cached read per module per ref", (t) => {
  const files = {
    [path]: `${imports}import '../src/one'; assert.ok(report.saved);`,
    "src/one.ts": "import './two'; export const one = 1;",
    "src/two.ts": "import './three'; export const two = 2;",
    "src/three.ts": "import './four'; export const three = 3;",
    "src/four.ts": "import './five'; import './one'; export const four = 4;",
    "src/five.ts": "export const five = 5;",
  };

  const spy = vi.spyOn(childProcess, "execFileSync");
  syncBuiltinESMExports();
  t.onTestFinished(() => {
    spy.mockRestore();
    syncBuiltinESMExports();
  });

  const r = reviewRepo(t, files, {
    "src/four.ts": "import './five'; import './one'; export const four = 40;",
  });

  assert.deepEqual(r.capture.head.tests[0]!.productionModules, [
    "src/four.ts",
    "src/one.ts",
    "src/three.ts",
    "src/two.ts",
  ]);
  assert.deepEqual(r.capture.testChanges, []);
  assert.match(r.markdown, /1 file changed under 1 script test/);
  assert.match(
    r.markdown,
    /Its checks did not change, so the change is not proven either way/,
  );
  assert.match(r.markdown, /Reaching script tests/);
  assert.doesNotMatch(
    r.markdown,
    /BehaviorProof can't yet link app code|How to link app code to its tests/,
  );

  const reads = spy.mock.calls.filter(
    ([, args]) =>
      Array.isArray(args) &&
      args.includes("show") &&
      args.some((arg) => String(arg).endsWith(":src/four.ts")),
  );

  assert.equal(reads.length, 2, "one source read at each ref");
  assert.equal(new Set(reads.map(([, args]) => String(args?.[1]))).size, 2);
  const artifact = JSON.parse(JSON.stringify(r.capture));

  for (const modules of [
    ["../escape.ts"],
    ["/absolute.ts"],
    Array(1001).fill("src/one.ts"),
  ]) {
    artifact.head.tests[0].productionModules = modules;
    assert.throws(() => parseCaptureArtifact(artifact));
  }
});

test("one changed production file lists five of its 31 unchanged script behaviours on one bullet", (t) => {
  const scripts = Object.fromEntries(
    Array.from({ length: 31 }, (_, i) => [
      `scripts/check-${i}-e2e.ts`,
      `${imports}import '../src/shared'; assert.ok(report.saved);`,
    ]),
  );

  const r = reviewRepo(
    t,
    { ...scripts, "src/shared.ts": "export const value = 1;" },
    { "src/shared.ts": "export const value = 2;" },
  );

  assert.match(r.markdown, /\*\*1 file changed under 31 script tests\*\*/);
  assert.equal(r.markdown.match(/^- `src\/shared.ts`:/gm)?.length, 1);
  assert.match(r.markdown, /and 26 more/);

  for (let i = 0; i < 31; i++)
    assert.ok(r.markdown.includes(`scripts/check-${i}-e2e.ts:1`));
  assert.doesNotMatch(r.markdown, /unknown behaviour reach|tidied/);
});

test("a root script's production import stays production, not support", (t) => {
  const r = reviewRepo(
    t,
    {
      "save-e2e.ts": `${imports}import { saved } from './src/messages'; assert.ok(report.saved);`,
      "src/messages.ts": "export function saved() { return 1; }",
    },
    { "src/messages.ts": "export function saved() { return 2; }" },
    ["*-e2e.ts"],
  );

  assert.match(r.markdown, /1 file changed under 1 script test/);
  assert.doesNotMatch(r.markdown, /Test helpers changed/);
});

test("a root script's root-level production import stays production", (t) => {
  const r = reviewRepo(
    t,
    {
      "smoke-e2e.ts": `${imports}import './index'; assert.ok(report.saved);`,
      "index.ts": "export const value = 1;",
    },
    { "index.ts": "export const value = 2;" },
    ["*-e2e.ts"],
  );

  assert.match(r.markdown, /1 file changed under 1 script test/);
  assert.doesNotMatch(r.markdown, /Test helpers changed/);
});

test("a root script's root helper that asserts is still support", (t) => {
  const helper = (value: string) =>
    `import assert from 'node:assert/strict';\nexport function expectSaved(text: string) { assert.equal(text, '${value}'); }`;

  const r = reviewRepo(
    t,
    {
      "smoke-e2e.ts": `${imports}import { expectSaved } from './checks'; expectSaved(await page.getByRole('status').textContent());`,
      "checks.ts": helper("Saved"),
    },
    { "checks.ts": helper("Synced") },
    ["*-e2e.ts"],
  );

  assert.doesNotMatch(r.markdown, /file changed under/);
  assert.match(r.markdown, /Synced/);
});

for (const [name, script, scripts] of [
  ["root", "smoke-e2e.ts", ["*-e2e.ts"]],
  ["nested", "scripts/smoke-e2e.ts", ["scripts/*-e2e.ts"]],
] as const) {
  test(`a changed e2e helper that a ${name} script imports stays in the record`, (t) => {
    const from = script.includes("/") ? "../e2e/lib" : "./e2e/lib";

    const r = reviewRepo(
      t,
      {
        [script]: `${imports}import '${from}'; assert.ok(report.saved);`,
        "e2e/lib.ts": "export const value = 1;",
      },
      { "e2e/lib.ts": "export const value = 2;" },
      [...scripts],
    );

    assert.match(r.markdown, /\*\*Test helpers changed — 1\*\*/);
    assert.ok(r.markdown.includes("e2e/lib.ts"));
  });
}

test("a comment edit beside a real script-reached change never claims only comments changed", (t) => {
  const source = `${imports}import '../src/shared'; assert.ok(report.saved);`;

  const r = reviewRepo(
    t,
    {
      [path]: source,
      "src/shared.ts": "export const value = 1;",
      "src/other.ts": "export const other = 1;",
    },
    {
      "src/shared.ts": "export const value = 2;",
      "src/other.ts": "// A comment.\nexport const other = 1;",
    },
  );

  assert.match(r.markdown, /1 file changed under 1 script test/);
  assert.doesNotMatch(r.markdown, /Only comments or whitespace changed/);
});

test("a comment edit to reached production code stays quiet and a configured reach map keeps its wording", (t) => {
  const source = `${imports}import '../src/shared'; assert.ok(report.saved);`;
  const base = { [path]: source, "src/shared.ts": "export const value = 1;" };

  const quiet = reviewRepo(t, base, {
    "src/shared.ts": "// A comment.\nexport const value = 1;",
  });

  assert.match(
    quiet.markdown,
    /`src\/shared.ts`: comments only, behaviour unchanged/,
  );
  assert.doesNotMatch(
    quiet.markdown,
    /file changed under|checks did not change/,
  );

  const mapped = reviewRepo(
    t,
    {
      ...base,
      ".behaviorproof/config.json": JSON.stringify({
        scripts: ["scripts/*-e2e.ts"],
        reach: { "src/": ["saved"] },
      }),
      ".behaviorproof/catalogue.json": JSON.stringify([
        {
          key: "saved",
          feature: "Saved data",
          given: "a record",
          when: "it is saved",
          then: ["it remains"],
          testIds: [fact(source).id],
        },
      ]),
    },
    { "src/shared.ts": "export const value = 2;" },
  );

  assert.match(mapped.markdown, /The product moved and the test did not/);
  assert.doesNotMatch(mapped.markdown, /file changed under/);
});

test("a renamed script resolves every relative path string at each directory and keeps other edits visible", (t) => {
  const source = `${imports}import '../src/run';\nconst worker = import('./worker');\nconst out = resolve(import.meta.dirname, '../build/out');\nconst paths = { report: './report.json' };\nassert.ok(report.saved, "The record is saved.");\nprocess.exit(report.saved ? 0 : 1);\n${"const stable = 1;\n".repeat(25)}`;

  for (const edit of ["paths only", "changed target", "other code"]) {
    const { cwd, git, baseRef } = scriptRepo(
      t,
      { "scripts/a-e2e.ts": source },
      ["scripts/**/*.ts"],
    );

    mkdirSync(join(cwd, "scripts/sub"));
    git("mv", "scripts/a-e2e.ts", "scripts/sub/a-e2e.ts");

    let moved = source
      .replace("'../src/run'", "'../../src/run'")
      .replace("'./worker'", "'../worker'")
      .replace("'../build/out'", "'../../build/out'")
      .replace("'./report.json'", "'../report.json'");

    if (edit === "changed target")
      moved = moved.replace("'../worker'", "'../other-worker'");

    if (edit === "other code")
      moved = moved.replace("report.saved ? 0 : 1", "0");
    writeFileSync(join(cwd, "scripts/sub/a-e2e.ts"), moved);
    git("add", ".");
    git("commit", "-m", "head");
    const record = recordOf(cwd, baseRef);

    if (edit === "paths only") {
      assert.match(record, /The file moved/);
      assert.doesNotMatch(record, /code changed|preservation is not proven/);
    } else assert.match(record, /code changed/);
  }
});

test("script production reach excludes type-only imports and keeps a default runtime import beside named types", (t) => {
  const r = reviewRepo(
    t,
    {},
    {
      [path]: `${imports}
      import type { T } from '../src/types';
      import { type U } from '../src/other-types';
      export type { V } from '../src/exported-types';
      import live, { type W } from '../src/live';
      assert.ok(report.saved);`,
      "src/types.ts": "export interface T {}",
      "src/other-types.ts": "export interface U {}",
      "src/exported-types.ts": "export interface V {}",
      "src/live.ts": "export default 1; export interface W {}",
    },
  );

  assert.deepEqual(r.capture.head.tests[0]!.productionModules, ["src/live.ts"]);
});

test("rewriting a failure message keeps the same check contract", (t) => {
  const before = `${imports}assert.ok(report.receiptNote, "The receipt has no pickup slip.");`;

  const r = reviewRepo(
    t,
    { [path]: before },
    {
      [path]: before.replace(
        "has no pickup slip",
        "is missing its pickup slip",
      ),
    },
  );

  assert.match(r.markdown, /code changed/);
  assert.doesNotMatch(r.markdown, /Check changed|Breaks P8|No longer checks/);
  assert.deepEqual(
    r.capture.base.tests[0]!.expectations,
    r.capture.head.tests[0]!.expectations,
  );
});

test("all five adapters coexist when a script glob also selects Python tests", (t) => {
  const python = "tests/e2e/test_reading.py";
  const swift = "ReadingUITests/ReadingUITests.swift";
  const feature = "features/reading.feature";
  const browser = "tests/e2e/reading.spec.ts";

  const { capture } = reviewRepo(
    t,
    {
      ".behaviorproof/config.json": JSON.stringify({
        scripts: ["scripts/*.ts", "tests/e2e/*"],
        cucumber: true,
        unittest: true,
        xcuitest: true,
      }),
      [path]: `${imports}assert.ok(saved, 'the account remains');`,
      [browser]: `import { test, expect } from '@playwright/test';
        test('the account remains visible', async ({ page }) => {
          await page.getByRole('button', { name: 'Save' }).click();
          await expect(page.getByText('Saved')).toBeVisible();
        });`,
      [python]: `import unittest
class ReadingTests(unittest.TestCase):
    def test_reading(self):
        app.tap()
        self.assertEqual(app.text(), "Saved")
`,
      [swift]: `import XCTest
class ReadingUITests: XCTestCase {
    func testReading() {
        let app = XCUIApplication()
        app.buttons["Save"].tap()
        XCTAssertTrue(app.staticTexts["Saved"].exists)
    }
}`,
      [feature]: `Feature: Reading
  Scenario: The account remains visible
    Given an account
    When the reader saves
    Then the account remains visible
`,
    },
    {},
  );

  assert.equal(capture.head.tests.length, 5);
  assert.deepEqual(capture.head.unparsed ?? [], []);
  assert.deepEqual(
    capture.head.tests
      .filter((test) => test.kind === "script")
      .map((test) => test.path),
    [path],
  );
  assert.ok(
    capture.head.tests.some(
      (test) => test.path === python && test.expectations.length,
    ),
  );
  assert.ok(
    capture.head.tests.some(
      (test) => test.path === swift && test.expectations.length,
    ),
  );
  assert.ok(
    capture.head.tests.some(
      (test) => test.path === feature && test.needsResults,
    ),
  );
});

test("a script glob that selects a file under .github wins over the .github line", (t) => {
  const script = ".github/checks/settings-e2e.ts";

  const r = reviewRepo(
    t,
    { [script]: `${imports}assert.equal(await read(), 'Synced');` },
    { [script]: `${imports}assert.equal(await read(), 'Saved');` },
    [".github/checks/*-e2e.ts"],
  );

  assert.ok(
    r.capture.testChanges.some((change) => change.path === script),
    r.markdown,
  );
  assert.equal(r.capture.githubChanges, undefined);
  assert.doesNotMatch(r.markdown, /Files under `\.github\/` changed/);
});

test("script diffs exclude edits main adds after the fork", (t) => {
  const cwd = tempDir(t, "behaviorproof-script-fork-");

  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

  const write = (path: string, source: string) =>
    writeFileSync(join(cwd, path), source);

  const body = (label: string, extra = "") =>
    `${imports}${extra}await page.getByRole('button', {name:'${label}'}).click(); assert.equal(await page.getByRole('status').textContent(), 'Saved');`;

  git("init", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.com");
  git("config", "commit.gpgsign", "false");
  mkdirSync(join(cwd, "scripts"));
  mkdirSync(join(cwd, ".behaviorproof"));
  write(
    ".behaviorproof/config.json",
    JSON.stringify({ scripts: ["scripts/*-e2e.ts"] }),
  );
  write("scripts/settings-e2e.ts", body("Save"));
  git("add", ".");
  git("commit", "-m", "base");
  git("switch", "-c", "feature");
  write("scripts/settings-e2e.ts", body("Store"));
  git("commit", "-am", "pr");
  git("switch", "main");
  write("scripts/settings-e2e.ts", body("Save", "// MAINLINE added on main\n"));
  git("commit", "-am", "main");

  const capture = captureRepository({
    cwd,
    baseRef: "main",
    headRef: "feature",
    prBody: "",
  });

  assert.doesNotMatch(capture.testChanges[0]?.scriptDiff ?? "", /MAINLINE/);
  assert.match(capture.testChanges[0]?.scriptDiff ?? "", /Store/);
});

// #606 rows 3 and 4: a script's checks compare as a multiset keyed by name
// and condition, and a literal-constant check is never proof.
const healthPath = "scripts/health-e2e.ts";

const health = (...checks: string[]) =>
  `${imports}const response = await fetch("http://localhost:3000/health");\n${checks.join("\n")}\n`;

const responseOk = "assert.ok(response.ok);";
const setupReady = 'assert.ok(true, "setup ready");';

function healthEntry(markdown: string): string {
  return (
    markdown.split("Behaviour intent changes")[1]?.split("<details")[0] ?? ""
  );
}

test("adding a duplicate script check widens the record with a count line", (t) => {
  const r = reviewRepo(
    t,
    { [healthPath]: health(responseOk) },
    { [healthPath]: health(responseOk, responseOk) },
  );

  const contract = r.report.changeRecords[0]?.contract;
  const entry = healthEntry(r.markdown);

  assert.equal(contract?.verdict, "widened");
  assert.equal(contract?.breaksContract, false);
  assert.match(entry, /"health"\*\* · widened/);
  assert.match(
    entry,
    /Captured `assert\.ok\(response\.ok\)` checks went from 1 to 2\./,
  );
  assert.doesNotMatch(
    entry,
    /script checks changed|conditions, expected values/,
  );
});

test("removing a duplicate script check narrows the record with a count line", (t) => {
  const r = reviewRepo(
    t,
    { [healthPath]: health(responseOk, responseOk) },
    { [healthPath]: health(responseOk) },
  );

  const contract = r.report.changeRecords[0]?.contract;
  const entry = healthEntry(r.markdown);

  assert.equal(contract?.verdict, "narrowed");
  assert.equal(contract?.breaksContract, true);
  assert.match(entry, /"health"\*\* · narrowed/);
  assert.match(
    entry,
    /Captured `assert\.ok\(response\.ok\)` checks went from 2 to 1\./,
  );
  assert.doesNotMatch(
    entry,
    /script checks changed|conditions, expected values/,
  );
});

test("removing a duplicate literal script check changes no proof", (t) => {
  const r = reviewRepo(
    t,
    { [healthPath]: health(responseOk, setupReady, setupReady) },
    { [healthPath]: health(responseOk, setupReady) },
  );

  const contract = r.report.changeRecords[0]?.contract;
  const entry = healthEntry(r.markdown);

  // The edit is still code the capture does not read, so it is not tidied.
  assert.equal(contract?.verdict, "code-changed");
  assert.equal(contract?.breaksContract, false);
  assert.match(entry, /"health"\*\* · \*\*code changed\*\*/);
  assert.doesNotMatch(entry, /went from|script checks changed|setup ready/);
});

test("a renamed script that drops a duplicate check says so instead of claiming a move", (t) => {
  const r = reviewRepo(
    t,
    { [healthPath]: health(responseOk, responseOk) },
    { [healthPath]: null, "scripts/status-e2e.ts": health(responseOk) },
  );

  const record = r.report.changeRecords[0];
  const entry = healthEntry(r.markdown);

  assert.equal(record?.status, "renamed");
  assert.equal(record?.contract?.verdict, "narrowed");
  // P8 holds under a new title, as for any renamed test.
  assert.equal(record?.contract?.breaksContract, false);
  assert.match(entry, /"status"\*\* · narrowed/);
  assert.match(
    entry,
    /Captured `assert\.ok\(response\.ok\)` checks went from 2 to 1\./,
  );
  assert.doesNotMatch(entry, /The file moved|did not change/);
});

test("a changed script check condition still changes the contract", (t) => {
  const r = reviewRepo(
    t,
    {
      [healthPath]: health(
        'assert.equal(response.status, 200, "health responds");',
        responseOk,
        responseOk,
      ),
    },
    {
      [healthPath]: health(
        'assert.equal(response.status, 201, "health responds");',
        responseOk,
      ),
    },
  );

  const contract = r.report.changeRecords[0]?.contract;
  const entry = healthEntry(r.markdown);

  assert.equal(contract?.verdict, "changed");
  assert.equal(contract?.breaksContract, true);
  assert.match(entry, /"health"\*\* · changed/);
  assert.match(
    entry,
    /Check changed:\*\* health responds: `assert\.equal\(response\.status, 200\)` → `assert\.equal\(response\.status, 201\)`/,
  );
});

test("a script whose only checks are literal is not counted as proof", (t) => {
  const literal = ["assert(1);", setupReady];

  const added = reviewRepo(t, {}, { [healthPath]: health(...literal) });
  const fact = added.capture.head.tests[0];

  assert.deepEqual(fact?.expectations, []);
  assert.equal(actsAndAsserts(fact!), false);
  assert.match(added.markdown, /New behaviours not pinned/);
  assert.doesNotMatch(added.markdown, /New behaviours proven by E2E/);

  const trimmed = reviewRepo(
    t,
    { [healthPath]: health(...literal, ...literal) },
    { [healthPath]: health(...literal) },
  );

  const contract = trimmed.report.changeRecords[0]?.contract;

  assert.notEqual(contract?.verdict, "narrowed");
  assert.equal(contract?.breaksContract, false);
  assert.doesNotMatch(healthEntry(trimmed.markdown), /went from/);
});

test("a template literal check with a dollar sign is not counted as proof", (t) => {
  const dollars = "assert.ok(`$5`);";

  const r = reviewRepo(
    t,
    { [healthPath]: health(responseOk, dollars, dollars) },
    { [healthPath]: health(responseOk, dollars) },
  );

  const contract = r.report.changeRecords[0]?.contract;

  assert.equal(contract?.verdict, "code-changed");
  assert.equal(contract?.breaksContract, false);
  assert.doesNotMatch(healthEntry(r.markdown), /narrowed|went from/);
});

test("a changed literal never reads as replaced by a duplicated real check", (t) => {
  const r = reviewRepo(
    t,
    {
      [healthPath]: health(
        'assert.ok(true, "ready");',
        'assert.ok(response.ok, "ready");',
      ),
    },
    {
      [healthPath]: health(
        'assert.ok(false, "ready");',
        'assert.ok(response.ok, "ready");',
        'assert.ok(response.ok, "ready");',
      ),
    },
  );

  const contract = r.report.changeRecords[0]?.contract;
  const entry = healthEntry(r.markdown);

  assert.equal(contract?.verdict, "widened");
  assert.equal(contract?.breaksContract, false);
  assert.equal(contract?.checkChanges, undefined);
  assert.doesNotMatch(entry, /Check changed/);
  assert.match(
    entry,
    /Captured `assert\.ok\(response\.ok\)` checks went from 1 to 2\./,
  );
});

test("an environment prerequisite check is not counted as proof", (t) => {
  const token = "assert.ok(process.env.TOKEN);";

  const r = reviewRepo(
    t,
    { [healthPath]: health(responseOk, token, token) },
    { [healthPath]: health(responseOk, token) },
  );

  const contract = r.report.changeRecords[0]?.contract;

  assert.equal(contract?.verdict, "code-changed");
  assert.equal(contract?.breaksContract, false);
  assert.doesNotMatch(healthEntry(r.markdown), /narrowed|went from/);

  // The mark survives the capture artifact the report job reads.
  const parsed = parseCaptureArtifact(JSON.parse(JSON.stringify(r.capture)));

  assert.deepEqual(
    parsed.head.tests[0]?.outcomeChecks?.map((check) => check.notOutcome),
    [undefined, true],
  );
});

// #615: a script test that imports changed app code links it, even when the
// pull request adds or edits that test. A path it only names does not.
const healthScripts = ["scripts/*-e2e.mjs", "*-e2e.mjs"];
const importerPath = "scripts/health-e2e.mjs";

const healthTest = (load: string) =>
  `// The server listens on its configured port.\nimport assert from "node:assert/strict";\n${load}\nassert.equal(process.env.PORT, "4001", "the server listens on its configured port");\n`;

const setupSentence =
  /BehaviorProof can't yet link app code|How to link app code to its tests/;

for (const [form, load] of [
  ["a static import", `import { port } from "../server.js";`],
  ["an export from", `export { port } from "../server.js";`],
  ["require()", `const { port } = require("../server.js");`],
  [
    "a literal dynamic import()",
    `const { port } = await import("../server.js");`,
  ],
] as const)
  test(`an added script test that loads changed app code through ${form} names that test where the code changed`, (t) => {
    const r = reviewRepo(
      t,
      { "server.js": "export const port = 4000;\n" },
      {
        "server.js": "export const port = 4001;\n",
        [importerPath]: healthTest(load),
      },
      healthScripts,
    );

    assert.deepEqual(
      r.capture.testChanges.map(({ path, status }) => [path, status]),
      [[importerPath, "added"]],
    );
    assert.deepEqual(r.capture.head.tests[0]!.importedModules, ["server.js"]);
    assert.deepEqual(r.report.code?.unmapped, []);
    assert.doesNotMatch(r.markdown, setupSentence);
    assert.match(
      r.markdown,
      /^- `server\.js`: The server listens on its configured port \(added in this PR\)\. Its entry above says what it proves\.$/m,
    );
    assert.match(
      r.markdown,
      /The server listens on its configured port — `scripts\/health-e2e\.mjs:1`/,
    );
  });

test("an edited script test that now imports changed app code names that test where the code changed", (t) => {
  const r = reviewRepo(
    t,
    {
      "server.js": "export const port = 4000;\n",
      [importerPath]: healthTest(""),
    },
    {
      "server.js": "export const port = 4001;\n",
      [importerPath]: healthTest(`import { port } from "../server.js";`),
    },
    healthScripts,
  );

  assert.deepEqual(
    r.capture.testChanges.map(({ path, status }) => [path, status]),
    [[importerPath, "modified"]],
  );
  assert.deepEqual(r.report.code?.unmapped, []);
  assert.doesNotMatch(r.markdown, setupSentence);
  assert.match(
    r.markdown,
    /^- `server\.js`: The server listens on its configured port \(changed in this PR\)\. Its entry above says what it proves\.$/m,
  );
});

test("an added and an unchanged script test that both import changed app code are named together, each with its state", (t) => {
  const r = reviewRepo(
    t,
    {
      "server.js": "export const port = 4000;\n",
      "scripts/status-e2e.mjs": `// The status page answers.\nimport assert from "node:assert/strict";\nimport { port } from "../server.js";\nassert.ok(process.env.STATUS, "the status page answers");\n`,
    },
    {
      "server.js": "export const port = 4001;\n",
      [importerPath]: healthTest(`import { port } from "../server.js";`),
    },
    healthScripts,
  );

  assert.doesNotMatch(r.markdown, setupSentence);
  assert.match(
    r.markdown,
    /^- `server\.js`: The server listens on its configured port \(added in this PR\); The status page answers\. The entry above says what the added or changed test proves\. The other test's checks did not change, so it does not prove the change either way\.$/m,
  );
  assert.match(r.markdown, /1 file changed under 2 script tests/);
});

test("an added script test that only names an app file in a command leaves the file unlinked", (t) => {
  const r = reviewRepo(
    t,
    { "server.js": "export const port = 4000;\n" },
    {
      "server.js": "export const port = 4001;\n",
      "working-tree-e2e.mjs": `// The working tree diff runs.\nimport { spawnSync } from "node:child_process";\nimport assert from "node:assert/strict";\nconst result = spawnSync("git", ["diff", "--", "server.js"]);\nassert.equal(result.status, 0, "the working tree diff runs");\n`,
    },
    healthScripts,
  );

  const fact = r.capture.head.tests[0]!;
  assert.deepEqual(fact.productionModules, ["server.js"]);
  assert.equal("importedModules" in fact, false);
  assert.deepEqual(r.report.code?.unmapped, ["server.js"]);
  assert.match(r.markdown, setupSentence);
  assert.doesNotMatch(r.markdown, /in this PR\)/);
});

test("a capture from a build without imported modules keeps the setup sentence for an added script test", (t) => {
  const r = reviewRepo(
    t,
    { "server.js": "export const port = 4000;\n" },
    {
      "server.js": "export const port = 4001;\n",
      [importerPath]: healthTest(`import { port } from "../server.js";`),
    },
    healthScripts,
  );

  const older = JSON.parse(JSON.stringify(r.capture));
  delete older.head.tests[0].importedModules;
  const capture = parseCaptureArtifact(older);

  assert.deepEqual(capture.head.tests[0]!.productionModules, ["server.js"]);

  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
  );

  const markdown = renderReport(report);

  assert.deepEqual(report.code?.unmapped, ["server.js"]);
  assert.equal(report.code?.scriptReach, undefined);
  assert.match(markdown, setupSentence);
  assert.doesNotMatch(markdown, /in this PR\)/);
});

// Review of #646: only a real run-time load of a file inside the repository
// links it.
const unlinkedLoads: [string, string, string][] = [
  [
    "a relative import that climbs out of the repository",
    importerPath,
    `import "../../server.js";`,
  ],
  [
    "a local function named require",
    importerPath,
    `function require(value) { return value; }\nconst port = require("../server.js");`,
  ],
  [
    "a parameter named require",
    importerPath,
    `const load = (require) => require("../server.js");\nload(String);`,
  ],
  [
    "a variable named require",
    importerPath,
    `const require = (value) => value;\nrequire("../server.js");`,
  ],
  [
    "a hoisted var named require",
    importerPath,
    `require("../server.js");\nif (process.env.CI) { var require = (value) => value; }`,
  ],
  [
    "an import type declaration",
    "scripts/health-e2e.ts",
    `import type { Port } from "../server.js";`,
  ],
  [
    "an import type equals require",
    "scripts/health-e2e.ts",
    `import type Server = require("../server.js");`,
  ],
  [
    "an import of type-only names",
    "scripts/health-e2e.ts",
    `import { type Port } from "../server.js";`,
  ],
  [
    "an export type from",
    "scripts/health-e2e.ts",
    `export type { Port } from "../server.js";`,
  ],
];

for (const [form, script, load] of unlinkedLoads)
  test(`an added script test that reaches changed app code only through ${form} leaves the file unlinked`, (t) => {
    const r = reviewRepo(
      t,
      { "server.js": "export const port = 4000;\n" },
      {
        "server.js": "export const port = 4001;\n",
        [script]: healthTest(load),
      },
      [...healthScripts, "scripts/*-e2e.ts"],
    );

    assert.deepEqual(
      r.capture.testChanges.map(({ path, status }) => [path, status]),
      [[script, "added"]],
    );
    assert.equal("importedModules" in r.capture.head.tests[0]!, false);
    assert.deepEqual(r.report.code?.unmapped, ["server.js"]);
    assert.match(r.markdown, setupSentence);
    assert.doesNotMatch(r.markdown, /in this PR\)/);
  });

test("an added script test that loads changed app code through createRequire names that test where the code changed", (t) => {
  const r = reviewRepo(
    t,
    { "server.js": "export const port = 4000;\n" },
    {
      "server.js": "export const port = 4001;\n",
      [importerPath]: healthTest(
        `import { createRequire } from "node:module";\nconst require = createRequire(import.meta.url);\nconst { port } = require("../server.js");`,
      ),
    },
    healthScripts,
  );

  assert.deepEqual(r.capture.head.tests[0]!.importedModules, ["server.js"]);
  assert.deepEqual(r.report.code?.unmapped, []);
  assert.match(
    r.markdown,
    /^- `server\.js`: The server listens on its configured port \(added in this PR\)\. Its entry above says what it proves\.$/m,
  );
});

// Review of #646 at f6b5ff4: a local `require` is Node's only when
// `createRequire` from `module` or `node:module` made it from the script's
// own location. Anything else stays unknown reach.
const unlinkedLoaders: [string, string][] = [
  [
    "a createRequire method on some other object",
    `const fake = { createRequire: () => (value) => value };\nconst require = fake.createRequire(import.meta.url);\nrequire("../server.js");`,
  ],
  [
    "a local function named createRequire",
    `function createRequire() { return (value) => value; }\nconst require = createRequire(import.meta.url);\nrequire("../server.js");`,
  ],
  [
    "a createRequire from another package",
    `import { createRequire } from "./loader.js";\nconst require = createRequire(import.meta.url);\nrequire("../server.js");`,
  ],
  [
    "a Node loader anchored at another file's URL",
    `import { createRequire } from "node:module";\nconst require = createRequire(new URL("../other/entry.js", import.meta.url));\nrequire("../server.js");`,
  ],
  [
    "a Node loader anchored at a string",
    `import { createRequire } from "node:module";\nconst require = createRequire("/srv/other/entry.js");\nrequire("../server.js");`,
  ],
  [
    "a Node loader anchored at a variable",
    `import { createRequire } from "node:module";\nconst where = process.env.ENTRY;\nconst require = createRequire(where);\nrequire("../server.js");`,
  ],
];

for (const [form, load] of unlinkedLoaders)
  test(`an added script test that loads changed app code only through ${form} leaves the file unlinked`, (t) => {
    const r = reviewRepo(
      t,
      { "server.js": "export const port = 4000;\n" },
      {
        "server.js": "export const port = 4001;\n",
        [importerPath]: healthTest(load),
      },
      healthScripts,
    );

    assert.deepEqual(
      r.capture.testChanges.map(({ path, status }) => [path, status]),
      [[importerPath, "added"]],
    );
    assert.equal("importedModules" in r.capture.head.tests[0]!, false);
    assert.deepEqual(r.report.code?.unmapped, ["server.js"]);
    assert.match(r.markdown, setupSentence);
  });

const linkedLoaders: [string, string, string][] = [
  [
    "an aliased createRequire from node:module",
    importerPath,
    `import { createRequire as make } from "node:module";\nconst require = make(import.meta.url);\nconst { port } = require("../server.js");`,
  ],
  [
    "a namespace import of node:module",
    importerPath,
    `import * as nodeModule from "node:module";\nconst require = nodeModule.createRequire(import.meta.url);\nconst { port } = require("../server.js");`,
  ],
  [
    'createRequire destructured from require("module") at __filename',
    "scripts/health-e2e.cjs",
    `const { createRequire: make } = require("module");\nconst load = make(__filename);\nconst { port } = load("../server.js");`,
  ],
];

for (const [form, script, load] of linkedLoaders)
  test(`an added script test that loads changed app code through ${form} names that test where the code changed`, (t) => {
    const r = reviewRepo(
      t,
      { "server.js": "export const port = 4000;\n" },
      {
        "server.js": "export const port = 4001;\n",
        [script]: healthTest(load),
      },
      [...healthScripts, "scripts/*-e2e.cjs"],
    );

    assert.deepEqual(r.capture.head.tests[0]!.importedModules, ["server.js"]);
    assert.deepEqual(r.report.code?.unmapped, []);
    assert.match(
      r.markdown,
      /^- `server\.js`: The server listens on its configured port \(added in this PR\)\. Its entry above says what it proves\.$/m,
    );
  });

test("an added script test that imports a new empty app file still links it", (t) => {
  const r = reviewRepo(
    t,
    { "server.js": "export const port = 4000;\n" },
    {
      "src/empty.js": "",
      [importerPath]: healthTest(`import "../src/empty.js";`),
    },
    healthScripts,
  );

  assert.deepEqual(
    r.capture.codeChanges?.map(({ path }) => path),
    ["src/empty.js"],
  );
  assert.deepEqual(r.capture.head.tests[0]!.importedModules, ["src/empty.js"]);
  assert.deepEqual(r.report.code?.unmapped, []);
  assert.doesNotMatch(r.markdown, setupSentence);
  assert.match(
    r.markdown,
    /^- `src\/empty\.js`: The server listens on its configured port \(added in this PR\)\. Its entry above says what it proves\.$/m,
  );
});

// Review of #646 at f5bc2411: link only a load capture is sure of.
test("an added script test that loads changed app code through a Node loader with any name names that test where the code changed", (t) => {
  const r = reviewRepo(
    t,
    { "server.js": "export const port = 4000;\n" },
    {
      "server.js": "export const port = 4001;\n",
      [importerPath]: healthTest(
        `import { createRequire } from "node:module";\nconst load = createRequire(import.meta.url);\nconst { port } = load("../server.js");`,
      ),
    },
    healthScripts,
  );

  assert.deepEqual(r.capture.head.tests[0]!.importedModules, ["server.js"]);
  assert.deepEqual(r.report.code?.unmapped, []);
  assert.doesNotMatch(r.markdown, setupSentence);
});

const unlinkedRuns: [string, string, string][] = [
  [
    "a Node loader call inside a function it never calls",
    importerPath,
    `import { createRequire } from "node:module";\nconst require = createRequire(import.meta.url);\nfunction unused() { return require("../server.js"); }`,
  ],
  [
    "a require call inside a callback",
    "scripts/health-e2e.cjs",
    `const later = () => require("../server.js");`,
  ],
  [
    "an import() inside a function it never calls",
    importerPath,
    `async function unused() { return import("../server.js"); }`,
  ],
  [
    "a require call inside a class body",
    "scripts/health-e2e.cjs",
    `class Later { static load() { return require("../server.js"); } }`,
  ],
  [
    "a Node loader whose module object gets a new createRequire",
    "scripts/health-e2e.cjs",
    `const nodeModule = require("node:module");\nnodeModule.createRequire = () => (value) => value;\nconst load = nodeModule.createRequire(__filename);\nload("../server.js");`,
  ],
  [
    "a Node loader whose module object is patched by Object.assign",
    "scripts/health-e2e.cjs",
    `const nodeModule = require("node:module");\nObject.assign(nodeModule, { createRequire: () => (value) => value });\nconst load = nodeModule.createRequire(__filename);\nload("../server.js");`,
  ],
  [
    "a Node loader whose module object is passed away",
    importerPath,
    `import nodeModule from "node:module";\npatch(nodeModule);\nconst require = nodeModule.createRequire(import.meta.url);\nrequire("../server.js");`,
  ],
  [
    "a Node loader after any createRequire property is replaced",
    importerPath,
    `import { createRequire } from "node:module";\nimport nodeModule from "node:module";\nnodeModule["createRequire"] = () => (value) => value;\nconst require = createRequire(import.meta.url);\nrequire("../server.js");`,
  ],
];

for (const [form, script, load] of unlinkedRuns)
  test(`an added script test that reaches changed app code only through ${form} leaves the file unlinked`, (t) => {
    const r = reviewRepo(
      t,
      { "server.js": "export const port = 4000;\n" },
      {
        "server.js": "export const port = 4001;\n",
        [script]: healthTest(load),
      },
      [...healthScripts, "scripts/*-e2e.cjs"],
    );

    assert.deepEqual(
      r.capture.testChanges.map(({ path, status }) => [path, status]),
      [[script, "added"]],
    );
    assert.equal("importedModules" in r.capture.head.tests[0]!, false);
    assert.deepEqual(r.report.code?.unmapped, ["server.js"]);
    assert.match(r.markdown, setupSentence);
  });

for (const [form, script, load] of [
  [
    "a Node loader",
    importerPath,
    `import { createRequire } from "node:module";\nconst load = createRequire(import.meta.url);\nconst { port } = load("../server");`,
  ],
  [
    "require()",
    "scripts/health-e2e.cjs",
    `const { port } = require("../server");`,
  ],
] as const)
  test(`${form} without an extension reaches the JavaScript file Node loads, not the TypeScript file beside it`, (t) => {
    const r = reviewRepo(
      t,
      {
        "server.ts": "export const port: number = 4000;\n",
        "server.js": "exports.port = 4000;\n",
      },
      {
        "server.ts": "export const port: number = 4001;\n",
        [script]: healthTest(load),
      },
      [...healthScripts, "scripts/*-e2e.cjs"],
    );

    assert.deepEqual(r.capture.head.tests[0]!.importedModules, ["server.js"]);
    assert.deepEqual(r.report.code?.unmapped, ["server.ts"]);
    assert.match(r.markdown, setupSentence);
  });

test("a Node loader call that only a TypeScript file would answer links nothing", (t) => {
  const r = reviewRepo(
    t,
    { "server.ts": "export const port: number = 4000;\n" },
    {
      "server.ts": "export const port: number = 4001;\n",
      [importerPath]: healthTest(
        `import { createRequire } from "node:module";\nconst require = createRequire(import.meta.url);\nconst { port } = require("../server");`,
      ),
    },
    healthScripts,
  );

  assert.equal("importedModules" in r.capture.head.tests[0]!, false);
  assert.deepEqual(r.report.code?.unmapped, ["server.ts"]);
  assert.match(r.markdown, setupSentence);
});

// Review of #646 at f5bc241, second form: an aliased factory and a loader
// with another name.
test("an added script test that loads changed app code through an aliased Node loader named load names that test where the code changed", (t) => {
  const r = reviewRepo(
    t,
    { "server.js": "export const port = 4000;\n" },
    {
      "server.js": "export const port = 4001;\n",
      [importerPath]: healthTest(
        `import { createRequire as make } from "node:module";\nconst load = make(import.meta.url);\nconst { port } = load("../server.js");`,
      ),
    },
    healthScripts,
  );

  assert.deepEqual(r.capture.head.tests[0]!.importedModules, ["server.js"]);
  assert.doesNotMatch(r.markdown, setupSentence);
});

// Review of #646 at 5a3f0f3: a trailing slash names a folder, and only
// `./`, `../`, `.` and `..` are relative.
test("a require of a folder with a trailing slash reaches its index file, not the file of the same name", (t) => {
  const script = "scripts/health-e2e.cjs";

  const r = reviewRepo(
    t,
    {
      "lib.js": "exports.port = 4000;\n",
      "lib/index.js": "exports.port = 1;\n",
    },
    {
      "lib.js": "exports.port = 4001;\n",
      [script]: healthTest(`const { port } = require("../lib/");`),
    },
    [...healthScripts, "scripts/*-e2e.cjs"],
  );

  assert.deepEqual(r.capture.head.tests[0]!.importedModules, ["lib/index.js"]);
  assert.deepEqual(r.report.code?.unmapped, ["lib.js"]);
  assert.match(r.markdown, setupSentence);
});

for (const [form, load] of [
  ["require", `const hidden = require(".hidden");`],
  ["import", `import ".hidden";`],
] as const)
  test(`a ${form} of a name that starts with a dot is a package, not the file beside the script`, (t) => {
    const script = "health-e2e.mjs";

    const r = reviewRepo(
      t,
      { ".hidden.js": "exports.port = 4000;\n" },
      {
        ".hidden.js": "exports.port = 4001;\n",
        [script]: healthTest(load),
      },
      healthScripts,
    );

    assert.deepEqual(
      r.capture.testChanges.map(({ path, status }) => [path, status]),
      [[script, "added"]],
    );
    assert.equal("importedModules" in r.capture.head.tests[0]!, false);
    assert.deepEqual(r.report.code?.unmapped, [".hidden.js"]);
    assert.match(r.markdown, setupSentence);
  });
