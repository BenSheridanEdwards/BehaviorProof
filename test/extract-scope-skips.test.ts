import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "vitest";

import { parseCaptureArtifact } from "../src/artifact.js";
import { captureRepository, captureSuite } from "../src/capture.js";
import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { extractTests } from "../src/extract.js";
import { createBehaviourReport, proofVerifies } from "../src/policy.js";
import { renderReport } from "../src/report.js";
import { tempDir } from "./temp-dir.js";

// Playwright applies a `test.skip()` or `test.fixme()` called in a describe
// body to every test in that describe, and one called at the top of a file to
// every test in the file, wherever the call sits among the tests. Checked
// against Playwright 1.62.1: `_modifier` pushes a static annotation onto the
// suite being loaded, or a modifier when the first argument is a function.

const IMPORT = "import { test, expect } from '@playwright/test';\n";

// A test that acts and asserts, so it proves its behaviour when it runs.
const BALANCE =
  "test('the customer sees the balance', async ({ page }) => { await page.goto('/'); await page.getByRole('button', { name: 'Balance' }).click(); await expect(page.getByText('£10')).toBeVisible(); })";

const SUITE = `test.describe('s', () => { ${BALANCE}; });`;

// The five reproductions in issue #603, then the plain describe-body skip
// the triage of main cedd095 found unread too. Each sentence is what the
// record shows after "does not run" or "may not run".
const CASES = [
  {
    name: "file-level predicate skip",
    source: `test.skip(() => true); ${SUITE}`,
    unknown:
      "in a file that calls test.skip() under a condition BehaviorProof cannot read",
  },
  {
    name: "guarded skip",
    source: `test.describe('s', () => { if (process.env.CI) test.skip(true); ${BALANCE}; });`,
    unknown: "in a suite that calls test.skip() only on some code paths",
  },
  {
    name: "skip after an early return",
    source: `test.describe('s', () => { ${BALANCE}; if (!process.env.CI) return; test.skip(); });`,
    unknown: "in a suite that calls test.skip() after a possible early return",
  },
  {
    name: "const skip arguments",
    source: `const disabled = true; const why = 'maintenance'; test.skip(disabled, why); ${SUITE}`,
    skipped: "in a file that calls test.skip()",
  },
  {
    name: "skip in a comma expression",
    source: `test.describe('s', () => { (test.skip(true), ${BALANCE}); });`,
    unknown: "in a suite that calls test.skip() inside a comma expression",
  },
  {
    name: "plain skip in a describe body",
    source: `test.describe('s', () => { test.skip(true); ${BALANCE}; });`,
    skipped: "in a suite that calls test.skip()",
  },
] as const;

function skipState(source: string) {
  const { facts } = extractTests("e2e/a.spec.ts", IMPORT + source);

  return facts.map((fact) => ({
    title: fact.title,
    skipped: fact.skipped,
    skipUnknown: fact.skipUnknown,
  }));
}

test.each(CASES)(
  "reads the #603 case '$name' and does not count it as proof",
  (testCase) => {
    const { facts } = extractTests("e2e/a.spec.ts", IMPORT + testCase.source);

    assert.deepEqual(skipState(testCase.source), [
      {
        title: "the customer sees the balance",
        skipped: "skipped" in testCase ? testCase.skipped : undefined,
        skipUnknown: "unknown" in testCase ? testCase.unknown : undefined,
      },
    ]);
    assert.equal(proofVerifies(facts), "not-proof");

    // The same test with no skip near it is proof, so the skip state alone
    // takes the proof away.
    assert.equal(
      proofVerifies(extractTests("e2e/a.spec.ts", IMPORT + SUITE).facts),
      "proof",
    );
  },
);

test("skip state is not part of the test ID: the #603 cases keep main's IDs", () => {
  // The IDs main (2cfdb85) gives these tests.
  const MAIN_IDS = {
    "file-level predicate skip": "e2e/a.spec.ts::6a065ec1d0fc",
    "guarded skip": "e2e/a.spec.ts::6a065ec1d0fc",
    "skip after an early return": "e2e/a.spec.ts::6a065ec1d0fc",
    "const skip arguments": "e2e/a.spec.ts::6a065ec1d0fc",
    "skip in a comma expression": "e2e/a.spec.ts::6a065ec1d0fc",
    "plain skip in a describe body": "e2e/a.spec.ts::6a065ec1d0fc",
  };

  const unskipped = extractTests("e2e/a.spec.ts", IMPORT + SUITE).facts;

  for (const { name, source } of CASES) {
    const ids = extractTests("e2e/a.spec.ts", IMPORT + source).facts.map(
      (fact) => fact.id,
    );

    assert.deepEqual(ids, [MAIN_IDS[name]], name);
    assert.deepEqual(
      ids,
      unskipped.map((fact) => fact.id),
      name,
    );
  }
});

test("a scope skip changes the test's hash, so adding one counts as a change", () => {
  const running = extractTests("e2e/a.spec.ts", IMPORT + SUITE).facts[0]!;

  for (const { name, source } of CASES) {
    const fact = extractTests("e2e/a.spec.ts", IMPORT + source).facts[0]!;

    assert.notEqual(fact.sourceHash, running.sourceHash, name);
  }
});

test("a describe-body skip covers tests declared before it and nested suites, and nothing outside", () => {
  const source = `
    test.describe('outer', () => {
      test('declared before the skip', async ({ page }) => { await page.goto('/'); });
      test.describe('inner', () => {
        test('in a nested suite', async ({ page }) => { await page.goto('/'); });
      });
      test.fixme();
      test('declared after the skip', async ({ page }) => { await page.goto('/'); });
    });
    test.describe('sibling', () => {
      test('in a sibling suite', async ({ page }) => { await page.goto('/'); });
    });
    test('at the top of the file', async ({ page }) => { await page.goto('/'); });
  `;

  const fixme = "in a suite that calls test.fixme()";

  assert.deepEqual(skipState(source), [
    {
      title: "declared before the skip",
      skipped: fixme,
      skipUnknown: undefined,
    },
    { title: "in a nested suite", skipped: fixme, skipUnknown: undefined },
    {
      title: "declared after the skip",
      skipped: fixme,
      skipUnknown: undefined,
    },
    { title: "in a sibling suite", skipped: undefined, skipUnknown: undefined },
    {
      title: "at the top of the file",
      skipped: undefined,
      skipUnknown: undefined,
    },
  ]);
});

test("a file-level skip after the tests covers the whole file", () => {
  const source = `
    test('at the top', async ({ page }) => { await page.goto('/'); });
    test.describe('s', () => {
      test('in a suite', async ({ page }) => { await page.goto('/'); });
    });
    test.skip();
  `;

  const file = "in a file that calls test.skip()";

  assert.deepEqual(skipState(source), [
    { title: "at the top", skipped: file, skipUnknown: undefined },
    { title: "in a suite", skipped: file, skipUnknown: undefined },
  ]);
});

test("a skip that capture can decide wins over one it cannot", () => {
  const source = `
    test.skip(process.env.CI === 'true', 'flaky on CI');
    test.describe('s', () => {
      test.skip();
      test('t', async ({ page }) => { await page.goto('/'); });
    });
    test.describe('u', () => {
      test('u', async ({ page }) => { await page.goto('/'); });
    });
  `;

  assert.deepEqual(skipState(source), [
    {
      title: "t",
      skipped: "in a suite that calls test.skip()",
      skipUnknown: undefined,
    },
    {
      title: "u",
      skipped: undefined,
      skipUnknown:
        "in a file that calls test.skip() under a condition BehaviorProof cannot read",
    },
  ]);
});

test("a condition the file alone decides is read as certain", () => {
  for (const skip of [
    "test.skip(!false);",
    "const off = false; test.skip(true && !off, 'always');",
    "const on = true; test.skip(on ?? process.env.CI);",
  ])
    assert.deepEqual(
      skipState(`${skip} ${SUITE}`),
      [
        {
          title: "the customer sees the balance",
          skipped: "in a file that calls test.skip()",
          skipUnknown: undefined,
        },
      ],
      skip,
    );
});

test("a literal or const false skips nothing", () => {
  for (const skip of [
    "test.skip(false);",
    "const off = false; test.skip(off, 'never');",
  ])
    assert.deepEqual(
      skipState(`${skip} ${SUITE}`),
      [
        {
          title: "the customer sees the balance",
          skipped: undefined,
          skipUnknown: undefined,
        },
      ],
      skip,
    );
});

test("a skip on a fixtures module's test, or a required Playwright test, counts like Playwright's own", () => {
  for (const declaration of [
    "import { test, expect } from './fixtures';",
    "const { test, expect } = require('../fixtures');",
    "const { test, expect } = require('@playwright/test');",
  ]) {
    const { facts } = extractTests(
      "e2e/a.spec.ts",
      `${declaration}\ntest.describe('s', () => { test.skip(); ${BALANCE}; });`,
    );

    assert.equal(
      facts[0]?.skipped,
      "in a suite that calls test.skip()",
      declaration,
    );
  }
});

test("controls: node:test skips, another test object and skips in a test body keep main's reading", () => {
  // node:test's test.skip() declares a skipped test of its own; it skips
  // nothing else.
  const nodeTest = extractTests(
    "tests/browser.test.ts",
    `import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
test.skip();
describe('s', () => {
  test.skip(true);
  test('opens the page', async () => {
    const page = await (await chromium.launch()).newPage();
    await page.goto('/');
    await page.getByRole('button', { name: 'Balance' }).click();
    assert.ok(await page.getByText('£10').isVisible());
  });
});`,
    { browserImports: ["playwright"] },
  );

  assert.deepEqual(
    nodeTest.facts.map((fact) => [fact.title, fact.skipped, fact.skipUnknown]),
    [["opens the page", undefined, undefined]],
  );

  // A local object named test is not Playwright's test.
  const other = extractTests(
    "e2e/a.spec.ts",
    `import { test as it, expect } from '@playwright/test';
const test = { skip: (_on?: boolean) => {} };
test.skip();
it.describe('s', () => {
  test.skip(true);
  it('the customer sees the balance', async ({ page }) => { await page.goto('/'); await page.getByRole('button', { name: 'Balance' }).click(); await expect(page.getByText('£10')).toBeVisible(); });
});`,
  );

  assert.deepEqual(
    other.facts.map((fact) => [fact.title, fact.skipped, fact.skipUnknown]),
    [["the customer sees the balance", undefined, undefined]],
  );
  assert.equal(proofVerifies(other.facts), "proof");

  // A conditional skip inside a test body skips that test, as on main, and
  // no other test in the suite.
  assert.deepEqual(
    skipState(`test.describe('s', () => {
  test('conditionally skipped', async ({ page }) => {
    test.skip(process.env.CI === 'true', 'flaky on CI');
    await page.goto('/');
  });
  test.beforeEach(async ({ page }) => { await page.goto('/'); });
  ${BALANCE};
});`),
    [
      {
        title: "conditionally skipped",
        skipped: "calls test.skip() in its body",
        skipUnknown: undefined,
      },
      {
        title: "the customer sees the balance",
        skipped: undefined,
        skipUnknown: undefined,
      },
    ],
  );
});

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

// Captures a pull request that writes e2e/a.spec.ts and declares its
// behaviour, the way the CLI does: the artifact passes through its schema
// before the report reads it. With `base`, the spec exists before the PR.
function recordFor(t: TestContext, spec: string, base?: string): string {
  const cwd = tempDir(t, "behaviorproof-scope-skip-");
  git(cwd, "init", "-q", "-b", "main");
  git(cwd, "config", "user.name", "Test");
  git(cwd, "config", "user.email", "test@example.com");
  writeFileSync(path.join(cwd, "README.md"), "Balance app\n");
  mkdirSync(path.join(cwd, "e2e"));

  if (base) writeFileSync(path.join(cwd, "e2e/a.spec.ts"), base);
  git(cwd, "add", "-A");
  git(cwd, "commit", "-qm", "base");
  writeFileSync(path.join(cwd, "e2e/a.spec.ts"), spec);
  git(cwd, "add", "-A");
  git(cwd, "commit", "-qm", "head");

  const captured = parseCaptureArtifact(
    JSON.parse(
      JSON.stringify(
        captureRepository({
          cwd,
          baseRef: "HEAD~1",
          headRef: "HEAD",
          prBody:
            "## Behaviour changes\n\n- Given the customer has an account, when the customer opens the balance, then the balance appears.\n",
        }),
      ),
    ),
  );

  return renderReport(
    createBehaviourReport(captured, reviewDeterministically(captured)),
  );
}

test.for(CASES)(
  "the record does not count the #603 case '$name' as proof, and says why",
  (testCase, t) => {
    const record = recordFor(t, IMPORT + testCase.source);

    const badge =
      "skipped" in testCase
        ? `**does not run** (${testCase.skipped})`
        : `**may not run** (${testCase.unknown})`;

    const gap =
      "skipped" in testCase
        ? `Test "the customer sees the balance" (e2e/a.spec.ts) does not run — it is ${testCase.skipped} — so it proves nothing.`
        : `Test "the customer sees the balance" (e2e/a.spec.ts) may not run — it is ${testCase.unknown} — so it does not count as proof.`;

    // The file-level predicate also keeps main's unread-title entry. The PR
    // adds it, so it is a changed unread entry (#641), and the headline says
    // capture could not read all the evidence instead of counting proof.
    assert.match(
      record,
      testCase.name === "file-level predicate skip"
        ? /^\*\*Behaviour change is not established: BehaviorProof could not read all the evidence\.\*\*/m
        : /^\*\*Behaviour change is not established: .*E2E tests prove 0 of 1 declared behaviour\.\*\*/m,
    );
    assert.doesNotMatch(record, /New behaviours proven by E2E/);
    assert.match(record, /### ⭕ New behaviours not pinned — 1/);
    assert.ok(record.includes(badge), badge);
    assert.ok(record.includes(gap), gap);
  },
);

test("the record still counts the same test as proof with no skip near it", (t) => {
  const record = recordFor(t, IMPORT + SUITE);

  assert.match(record, /### ✅ New behaviours proven by E2E — 1/);
  assert.doesNotMatch(record, /may not run|does not run/);
});

test("adding a skip that may not run to an existing test's suite shows as a change", (t) => {
  const record = recordFor(
    t,
    IMPORT +
      `test.describe('s', () => { if (process.env.CI) test.skip(); ${BALANCE}; });`,
    IMPORT + SUITE,
  );

  // Read as a test that stopped running, as a new test.skip() modifier is.
  assert.ok(
    record.includes(
      '- **"the customer sees the balance"** · narrowed · declared · **may not run** (in a suite that calls test.skip() only on some code paths)',
    ),
    record,
  );
  assert.ok(record.includes("\n  - The test now proves less.\n"), record);
  assert.doesNotMatch(record, /P8|under the same title/);
  assert.ok(
    record.includes(
      'Test "the customer sees the balance" (e2e/a.spec.ts) may not run — it is in a suite that calls test.skip() only on some code paths — so it does not count as proof.',
    ),
  );
});

test("a test left out by test.only elsewhere does not run, whatever its own skip state", (t) => {
  const cwd = tempDir(t, "behaviorproof-scope-skip-focus-");
  git(cwd, "init", "-q", "-b", "main");
  mkdirSync(path.join(cwd, "e2e"));
  writeFileSync(
    path.join(cwd, "e2e/a.spec.ts"),
    `${IMPORT}test.only('focused', async ({ page }) => { await page.goto('/'); });\n`,
  );
  writeFileSync(
    path.join(cwd, "e2e/b.spec.ts"),
    `${IMPORT}test.describe('s', () => { if (process.env.CI) test.skip(); ${BALANCE}; });\n`,
  );
  git(cwd, "add", "-A");
  git(
    cwd,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.com",
    "commit",
    "-qm",
    "fixture",
  );

  const fact = captureSuite({ cwd, ref: "HEAD" }).tests.find(
    (test) => test.path === "e2e/b.spec.ts",
  );

  assert.match(
    fact?.skipped ?? "",
    /^left out by test\.only at e2e\/a\.spec\.ts:2/,
  );
  assert.equal(fact?.skipUnknown, undefined);
});

// The independent review of #639 at aa3b5c6 found five readings that skipped
// too much or too little. A skip is "does not run" only when capture can
// evaluate it fully as true, and it never covers more than Playwright does.
const FILE_UNKNOWN =
  "in a file that calls test.skip() under a condition BehaviorProof cannot read";

const REVIEW_CASES = [
  {
    name: "a composition whose unresolved operand can change the result",
    source: `test.skip((process.env.FLAG && false) ?? true); ${SUITE}`,
    expected: { skipUnknown: FILE_UNKNOWN },
  },
  {
    name: "a skip on a test object made by extending Playwright's test",
    source: `const test = base.extend({}); test.skip(); ${SUITE}`,
    imports: "import { test as base, expect } from '@playwright/test';\n",
    expected: { skipped: "in a file that calls test.skip()" },
  },
  {
    name: "a skip in an immediately invoked function at the top of the file",
    source: `(() => test.skip())(); ${SUITE}`,
    expected: { skipped: "in a file that calls test.skip()" },
  },
  {
    name: "a skipped test declared with a const title and a named function",
    source: `const title = 'other'; function check() {} test.skip(title, check); ${SUITE}`,
    expected: {},
  },
  {
    name: "a skip after a possible return in a nested block",
    source: `test.describe('s', () => { ${BALANCE}; { if (process.env.FLAG) return; test.skip(); } });`,
    expected: {
      skipUnknown:
        "in a suite that calls test.skip() after a possible early return",
    },
  },
  // The review at cef2f51.
  {
    name: "a condition and description read from an object",
    source: `const config = { disabled: true, reason: 'maintenance' }; test.skip(config.disabled, config.reason); ${SUITE}`,
    expected: { skipUnknown: FILE_UNKNOWN },
  },
  {
    name: "a skip called by a literal key",
    source: `test["skip"](); ${SUITE}`,
    expected: { skipped: "in a file that calls test.skip()" },
  },
  {
    name: "a skip after a break out of its labelled block",
    source: `setup: { break setup; test.skip(); } ${SUITE}`,
    expected: {
      skipUnknown: "in a file that calls test.skip() after a possible break",
    },
  },
  // The review at 5f9325d.
  {
    name: "a skip in an immediately invoked function after a possible break",
    source: `setup: { if (process.env.FLAG) break setup; (() => { test.skip(); })(); } ${SUITE}`,
    expected: {
      skipUnknown: "in a file that calls test.skip() after a possible break",
    },
  },
] as const;

function reviewSource(testCase: (typeof REVIEW_CASES)[number]): string {
  return ("imports" in testCase ? testCase.imports : IMPORT) + testCase.source;
}

test.each(REVIEW_CASES)("review of #639: $name", (testCase) => {
  const { facts } = extractTests("e2e/a.spec.ts", reviewSource(testCase));

  const balance = facts.find(
    (fact) => fact.title === "the customer sees the balance",
  );

  assert.deepEqual(
    { skipped: balance?.skipped, skipUnknown: balance?.skipUnknown },
    {
      skipped: undefined,
      skipUnknown: undefined,
      ...testCase.expected,
    },
  );
  assert.equal(
    proofVerifies(balance ? [balance] : []),
    Object.keys(testCase.expected).length ? "not-proof" : "proof",
  );
  // Skip state never moves the test ID.
  assert.equal(balance?.id, "e2e/a.spec.ts::6a065ec1d0fc");
});

test.for(REVIEW_CASES)("review of #639 in the record: $name", (testCase, t) => {
  const record = recordFor(t, reviewSource(testCase));

  const expected: { skipped?: string; skipUnknown?: string } =
    testCase.expected;

  if (expected.skipped)
    assert.ok(record.includes(`**does not run** (${expected.skipped})`));
  else if (expected.skipUnknown)
    assert.ok(record.includes(`**may not run** (${expected.skipUnknown})`));
  else {
    assert.match(record, /### ✅ New behaviours proven by E2E — 1/);
    assert.doesNotMatch(record, /may not run|does not run \(/);
  }

  if (expected.skipped || expected.skipUnknown) {
    assert.doesNotMatch(record, /New behaviours proven by E2E/);
    assert.doesNotMatch(
      record,
      expected.skipped ? /may not run/ : /\*\*does not run\*\*/,
    );
  }
});

test("an immediately invoked function runs in its scope; a deferred one does not", () => {
  const states = [
    "(function () { if (process.env.CI) test.skip(); })();",
    "(() => { return; })(); test.skip();",
    "(() => { if (process.env.CI) return; test.skip(); })();",
    "(async () => test.skip())();",
    "const later = () => test.skip();",
    "test.beforeAll(() => test.skip());",
  ].map((skip) => skipState(`${skip} ${SUITE}`)[0]);

  assert.deepEqual(states, [
    {
      title: "the customer sees the balance",
      skipped: undefined,
      skipUnknown: "in a file that calls test.skip() only on some code paths",
    },
    {
      title: "the customer sees the balance",
      skipped: "in a file that calls test.skip()",
      skipUnknown: undefined,
    },
    {
      title: "the customer sees the balance",
      skipped: undefined,
      skipUnknown:
        "in a file that calls test.skip() after a possible early return",
    },
    {
      title: "the customer sees the balance",
      skipped: undefined,
      skipUnknown:
        "in a file that calls test.skip() where BehaviorProof cannot tell whether it runs",
    },
    {
      title: "the customer sees the balance",
      skipped: undefined,
      skipUnknown: undefined,
    },
    {
      title: "the customer sees the balance",
      skipped: undefined,
      skipUnknown: undefined,
    },
  ]);
});

test("only the call shapes Playwright reads as a suite skip cover the suite", () => {
  for (const [skip, expected] of [
    ["test.skip('other', check);", {}],
    ["test.skip(title, async () => {});", {}],
    ["test.skip('other', { tag: '@slow' }, async () => {});", {}],
    ["test.skip(...args);", {}],
    [
      "test.skip(process.env.CI === 'true', reason);",
      { skipUnknown: FILE_UNKNOWN },
    ],
    ["test.skip(() => true, 'never on CI');", { skipUnknown: FILE_UNKNOWN }],
    [
      "test.skip(true, 'maintenance');",
      { skipped: "in a file that calls test.skip()" },
    ],
  ] as const) {
    const [state] = skipState(
      `const title = 'other'; function check() {} ${skip} ${SUITE}`,
    ).filter((fact) => fact.title === "the customer sees the balance");

    assert.deepEqual(
      state,
      {
        title: "the customer sees the balance",
        skipped: undefined,
        skipUnknown: undefined,
        ...expected,
      },
      skip,
    );
  }
});

test("a const alias or a chain of extends keeps Playwright's test; another extend does not", () => {
  for (const [declaration, skipped] of [
    ["const test = base;", true],
    ["const test = base.extend({}).extend({});", true],
    ["const test = other.extend({});", false],
    ["let test = base.extend({});", false],
  ] as const) {
    const { facts } = extractTests(
      "e2e/a.spec.ts",
      `import { test as base, expect } from '@playwright/test';\nimport { other } from 'some-runner';\n${declaration} test.skip(); ${SUITE}`,
    );

    assert.equal(
      facts[0]?.skipped,
      skipped ? "in a file that calls test.skip()" : undefined,
      declaration,
    );
  }
});

test("a two-argument skip covers the suite unless it may declare a test", () => {
  for (const [skip, expected] of [
    // A body the file can read declares one skipped test.
    [
      "const title = 'other'; const body = async () => {}; test.skip(title, body);",
      {},
    ],
    // A title with an imported second argument may declare one too.
    ["test.skip('other', flow);", {}],
    ["const title = 'other'; test.skip(title, flow);", {}],
    // Anything else is a condition and a description.
    ["test.skip(settings.off, settings.why);", { skipUnknown: FILE_UNKNOWN }],
    ["test.skip(isCI(), 'not on CI');", { skipUnknown: FILE_UNKNOWN }],
  ] as const) {
    const [state] = skipState(
      `import { flow } from './flows';\n${skip} ${SUITE}`,
    ).filter((fact) => fact.title === "the customer sees the balance");

    assert.deepEqual(
      state,
      {
        title: "the customer sees the balance",
        skipped: undefined,
        skipUnknown: undefined,
        ...expected,
      },
      skip,
    );
  }
});

test("literal keys reach skip, fixme and extend like dot access", () => {
  for (const [source, expected] of [
    [`test['fixme'](true); ${SUITE}`, "in a file that calls test.fixme()"],
    [`test[("skip")](); ${SUITE}`, "in a file that calls test.skip()"],
    [
      `test.describe('s', () => { test["skip"](); ${BALANCE}; });`,
      "in a suite that calls test.skip()",
    ],
  ] as const)
    assert.equal(skipState(source)[0]?.skipped, expected, source);

  const extended = extractTests(
    "e2e/a.spec.ts",
    `import { test as base, expect } from '@playwright/test';\nconst test = base["extend"]({}); test.skip(); ${SUITE}`,
  );

  assert.equal(extended.facts[0]?.skipped, "in a file that calls test.skip()");
  // A key capture cannot read is not a skip it knows of.
  assert.equal(skipState(`test[key](); ${SUITE}`)[0]?.skipped, undefined);
});

test("a break holds the skip state unknown only until its target ends", () => {
  for (const [skip, expected] of [
    [
      "setup: { if (process.env.CI) break setup; } test.skip();",
      { skipped: "in a file that calls test.skip()" },
    ],
    [
      "outer: { inner: { break outer; } test.skip(); }",
      {
        skipUnknown: "in a file that calls test.skip() after a possible break",
      },
    ],
    [
      "for (const row of []) { break; } test.skip();",
      { skipped: "in a file that calls test.skip()" },
    ],
    // A return before an immediately invoked function holds it unknown too,
    // and a break inside one ends with that function's own loop.
    [
      "setup: { if (process.env.CI) return; (() => test.skip())(); }",
      {
        skipUnknown:
          "in a file that calls test.skip() after a possible early return",
      },
    ],
    [
      "(() => { for (const row of []) { break; } test.skip(); })();",
      { skipped: "in a file that calls test.skip()" },
    ],
    // The function's own label or loop of the same name does not end the
    // break pending around it.
    [
      "setup: { if (process.env.CI) break setup; (() => { setup: {} for (const row of []) { break; } test.skip(); })(); }",
      {
        skipUnknown: "in a file that calls test.skip() after a possible break",
      },
    ],
  ] as const)
    assert.deepEqual(
      skipState(`${skip} ${SUITE}`)[0],
      {
        title: "the customer sees the balance",
        skipped: undefined,
        skipUnknown: undefined,
        ...expected,
      },
      skip,
    );
});
