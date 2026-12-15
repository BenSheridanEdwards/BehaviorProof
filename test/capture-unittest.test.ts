import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "vitest";

import { parseCaptureArtifact, parseConfig } from "../src/artifact.js";
import {
  CAPTURE_LIMITS,
  captureRepository,
  captureSuite,
} from "../src/capture.js";
import { compareTestContract } from "../src/contract.js";
import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { createBehaviourReport } from "../src/policy.js";
import { compareSpec } from "../src/spec.js";
import { renderInventory } from "../src/inventory.js";
import { renderReport } from "../src/report.js";
import { commitStatusDescription } from "../src/github-report.js";

import { readUnittest } from "../src/unittest.js";

const PATH = "tests/e2e/test_reading.py";

const FIXTURE = readFileSync(
  new URL("./fixtures/unittest/tests/e2e/test_reading.py", import.meta.url),
  "utf8",
);

const DYNAMIC = readFileSync(
  new URL("./fixtures/unittest/tests/e2e/test_dynamic.py", import.meta.url),
  "utf8",
);

const CONFIG = { playwrightImports: ["@playwright/test"], unittest: true };

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function write(cwd: string, files: Record<string, string>): void {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    writeFileSync(path.join(cwd, file), text);
  }
}

function repository(
  t: TestContext,
  files: Record<string, string>,
  config: string | null = JSON.stringify(CONFIG),
): string {
  const cwd = mkdtempSync(path.join(tmpdir(), "behaviorproof-unittest-"));
  t.onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  git(cwd, "init", "-b", "main");
  git(cwd, "config", "user.name", "Test");
  git(cwd, "config", "user.email", "test@example.com");
  write(cwd, {
    ...(config === null ? {} : { ".behaviorproof/config.json": config }),
    ...files,
  });
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "base");
  git(cwd, "switch", "-c", "feature");

  return cwd;
}

function capture(cwd: string, files: Record<string, string>) {
  write(cwd, files);
  git(cwd, "add", "-A");
  git(cwd, "commit", "-m", "head");

  return captureRepository({
    cwd,
    baseRef: "main",
    headRef: "HEAD",
    prBody: "",
  });
}

// The CPU time this process spends on `work`, in milliseconds. Capture reads
// git objects in child processes, which this leaves out, and other work on a
// busy machine does not add to it. Wall-clock time counts both.
function cpuTime<T>(work: () => T) {
  const before = process.cpuUsage();
  const result = work();
  const used = process.cpuUsage(before);

  return { result, ms: (used.user + used.system) / 1000 };
}

const simple = (body: string, decorators = "") =>
  `import unittest\n\n${decorators}class ReadingTests(unittest.TestCase):\n    def test_reads_text(self):\n${body}\n`;

test("Python truth assertions distinguish values from boolean expressions in the record", (t) => {
  const values = [
    'app.surfaces()[-1]["error"]',
    'app.surfaces()[-1]["reply"]',
    '(app.surfaces()[-1]["error"])',
  ];

  const booleans = [
    "app.spoken_lines()",
    "app.ready()",
    "items",
    '"not empty"',
    "[value == expected]",
    "lookup(value == expected)",

    'requests[0]["stream"]',
    'plistlib.load(handle)["bookmarkSynced"]',
    "items[0]",
    "os.path.isfile(p)",
    "hasattr(app, 'ready')",
    "callable(app)",
    "s.isdigit()",
    "app.wait_for_log('done')",
    "app.visible",
    "app.is_ready",
    "a and b",
    "1",
    "scenario.__exit__(None, None, None)",
    "True",
    "False",
    "value == expected",
    "value != expected",
    "value < expected",
    "value >= expected",
    "value in items",
    "value not in items",
    "value is None",
    "not value",
    "(value == expected)",
    "isinstance(value, str)",
    "any(items)",
    "all(items)",
    "bool(value)",
    "app.is_ready()",
    "app.has_text()",
    "app.exists()",
    'app.field_text().startswith("hello")',
    'app.field_text().endswith("world")',
  ];

  const expressions = [...values, ...booleans, "len(items)"];

  const source = (method: string) =>
    simple(
      "        app.tap()\n" +
        expressions
          .map((value) => `        self.assert${method}(${value})`)
          .join("\n"),
    );

  const cwd = repository(t, { [PATH]: source("True") });
  const changed = capture(cwd, { [PATH]: source("False") });

  for (const [fact, truth] of [
    [changed.base.tests[0]!, true],
    [changed.head.tests[0]!, false],
  ] as const) {
    assert.equal(fact.expectations.length, expressions.length);
    fact.expectations.forEach((outcome, index) => {
      assert.ok(
        outcome
          .replace(/\bare\b/, "is")
          .endsWith(
            index < values.length
              ? truth
                ? "is set and not empty"
                : "is empty or unset"
              : index === expressions.length - 1
                ? truth
                  ? "is not zero"
                  : "is zero"
                : truth
                  ? "is true"
                  : "is false",
          ),
        outcome,
      );
    });
  }

  const report = createBehaviourReport(
    changed,
    reviewDeterministically(changed),
  );

  assert.match(renderReport(report), /last surface error is empty or unset/);
  assert.match(
    renderInventory(changed.head),
    /last surface error is empty or unset/,
  );
});

for (const edit of [
  "none",
  "helper",
  "setup",
  "decorator",
  "constant",
] as const) {
  test(`a Python file move claims unchanged source with ${edit} changed names unchanged source only for a pure move`, (t) => {
    const source = `import unittest
LIMIT = 1
class ReadingTests(unittest.TestCase):
    def setUp(self):
        self.count = 1
    @unittest.skipIf(False, "disabled")
    def test_reads_text(self):
        app.tap()
        self.assertEqual(app.field_text(), "hello")
        self.finish()
    def finish(self):
        count = 1
`;

    const changes = {
      none: source,
      helper: source.replace("        count = 1\n", "        count = 2\n"),
      setup: source.replace("self.count = 1", "self.count = 2"),
      decorator: source.replace('"disabled"', '"not available"'),
      constant: source.replace("LIMIT = 1", "LIMIT = 2"),
    };

    const cwd = repository(t, { [PATH]: source });
    acceptSuite(cwd);
    git(cwd, "rm", PATH);

    const changed = parseCaptureArtifact(
      capture(cwd, { "tests/e2e/test_moved.py": changes[edit] }),
    );

    const report = createBehaviourReport(
      changed,
      reviewDeterministically(changed),
    );

    const markdown = renderReport(report);
    assert.equal(report.changeRecords[0]?.status, "renamed");

    if (edit === "none") {
      assert.match(markdown, /The file moved; the test did not change\./);
      assert.doesNotMatch(markdown, /preservation is not proven/);
    } else
      assert.doesNotMatch(
        markdown,
        /The file moved; the test did not change\./,
      );
  });
}

function acceptSuite(cwd: string): void {
  const suite = captureSuite({ cwd, ref: "HEAD" });
  write(cwd, {
    ".behaviorproof/catalogue.json": JSON.stringify(
      suite.tests.map((fact, i) => ({
        key: `reading-${i}`,
        feature: "Reading",
        given: "text exists",
        when: fact.title,
        then: ["text is read"],
        testIds: [fact.id],
      })),
    ),
  });
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "accept suite");
  git(cwd, "branch", "-f", "main", "HEAD");
}

test("unittest config is a strict boolean and defaults off", () => {
  assert.equal(
    parseConfig({ playwrightImports: ["@playwright/test"] }).unittest,
    false,
  );
  assert.equal(parseConfig(CONFIG).unittest, true);

  for (const value of ["true", 1, null])
    assert.throws(() => parseConfig({ ...CONFIG, unittest: value }));
});

test("script globs and unittest capture share a suite without reading Python as scripts", (t) => {
  const cwd = repository(
    t,
    {
      [PATH]: simple('        self.assertEqual("read", "read")'),
      "scripts/read.ts":
        'import assert from "node:assert/strict";\nassert.equal(readText(), "read", "text is read");',
    },
    JSON.stringify({ ...CONFIG, scripts: ["scripts/**", "tests/e2e/**"] }),
  );

  const suite = captureSuite({ cwd, ref: "HEAD" });
  assert.equal(suite.tests.length, 2);
  assert.deepEqual(suite.unparsed, []);
  const python = suite.tests.find((fact) => fact.path === PATH);
  const script = suite.tests.find((fact) => fact.path === "scripts/read.ts");
  assert.ok(python);
  assert.notEqual(python.kind, "script");
  assert.deepEqual(python.assertions, ["assertEqual"]);
  assert.equal(script?.kind, "script");
  assert.deepEqual(script.expectations, ["text is read"]);
});

test("unittest capture reads steps, setup, outcomes, helpers and skips without running Python", (t) => {
  const cwd = repository(t, {
    [PATH]: FIXTURE,
    "tests/e2e/test_dynamic.py": DYNAMIC,
  });

  const suite = captureSuite({ cwd, ref: "HEAD" });
  assert.deepEqual(
    suite.tests.map(({ title, suite, needsResults }) => [
      title,
      suite,
      needsResults,
    ]),
    [
      ["scan adds item under camera", ["Scan to add"], undefined],
      [
        "Checkout finishes and shows the paid total",
        ["Scan to add"],
        undefined,
      ],
      ["skipped", ["Scan to add"], undefined],
    ],
  );
  const [tap, checkout, skipped] = suite.tests;
  assert.ok(tap && checkout && skipped);

  const hash = createHash("sha256")
    .update(`${PATH}\0ScanToAddTests\0test_scan_adds_item_under_camera`)
    .digest("hex")
    .slice(0, 12);

  assert.equal(tap.id, `${PATH}::${hash}`);
  assert.deepEqual(tap.setup, [
    'scenario "scan-to-add"',
    "shelf fixture `SHELF_FIXTURE`",
    "settings quickScanEnabled=<true/>",
  ]);
  assert.deepEqual(tap.steps, ["tap"]);
  assert.deepEqual(tap.assertions, [
    "wait_for_state",
    "assertIn",
    "assertEqual",
  ]);
  assert.deepEqual(tap.expectations, [
    'state reaches "adding"',
    'receipt lines include "two green apples"',
    "mock requests equal []",
  ]);
  assert.deepEqual(checkout.steps, [
    'send "basket-open"',
    'send "basket-pay"',
    'set field "SAVE10"',
  ]);
  assert.deepEqual(checkout.stepHelpers, {
    'send "basket-open"': "check_out",
    'send "basket-pay"': "check_out",
  });
  assert.deepEqual(checkout.expectations, [
    'state reaches "checking out"',
    'log shows "Card reader changed - payment stopped."',
    'field text equals "SAVE10"',
  ]);
  assert.match(skipped.skipped ?? "", /skip/);
  assert.deepEqual(
    (suite.unparsed ?? []).map(({ path, line, reason }) => ({
      path,
      line,
      reason,
    })),
    [
      {
        path: "tests/e2e/test_dynamic.py",
        line: 4,
        reason: "test name is built at runtime, so its test ID cannot be read",
      },
    ],
  );
  assert.match(tap.source ?? "", /^def test_scan_adds_item_under_camera/);
  assert.doesNotMatch(tap.source ?? "", /async def test_checkout/);
});

test("Python is opt-in and only E2E test basenames are captured; E2E Python helpers are support", (t) => {
  for (const flag of [undefined, false, true]) {
    const cwd = repository(
      t,
      {
        [PATH]: FIXTURE,
        "tests/unit/test_reading.py": FIXTURE,
        "e2e/reading_test.py": FIXTURE,
        "tests/e2e/shop_e2e.py": "VERSION = 1\n",
      },
      JSON.stringify({
        playwrightImports: ["@playwright/test"],
        ...(flag === undefined ? {} : { unittest: flag }),
      }),
    );

    const result = capture(cwd, { "tests/e2e/shop_e2e.py": "VERSION = 2\n" });
    assert.equal(result.head.tests.length, flag ? 6 : 0);
    assert.equal(
      result.codeChanges?.some(({ path }) => path.endsWith("shop_e2e.py")) ??
        false,
      !flag,
    );

    if (flag) {
      assert.equal(result.testChanges[0]?.testId, "file:tests/e2e/shop_e2e.py");
      assert.match(result.testChanges[0]?.title ?? "", /unittest support/);
    }
  }
});

test("the head unittest flag applies to both refs and newly ignored Python tests are counted", (t) => {
  const cwd = repository(
    t,
    { [PATH]: FIXTURE },
    JSON.stringify({ playwrightImports: ["@playwright/test"] }),
  );

  const enabled = capture(cwd, {
    ".behaviorproof/config.json": JSON.stringify(CONFIG),
  });

  assert.equal(enabled.base.tests.length, 3);
  assert.deepEqual(enabled.testChanges, []);

  const ignored = capture(cwd, {
    ".behaviorproof/config.json": JSON.stringify({
      ...CONFIG,
      ignore: ["tests/e2e/"],
    }),
  });

  assert.deepEqual(ignored.base.newlyIgnored, [{ path: PATH, tests: 3 }]);
  assert.deepEqual(ignored.head.tests, []);
});

test("unittest capture lists malformed files as unread, including indentation, strings and runtime names", (t) => {
  const bodies = [
    "        app.tap()\n       self.assertTrue(True)",
    '        self.assertEqual("unterminated, value)',
    '        """unclosed docstring',
    "        app.tap(]",
  ];

  for (const body of bodies) {
    const cwd = repository(t, { [PATH]: simple(body) });
    const suite = captureSuite({ cwd, ref: "HEAD" });
    assert.deepEqual(suite.tests, []);
    assert.equal(suite.unparsed?.length, 1);
    assert.match(
      suite.unparsed?.[0]?.reason ?? "",
      /Python file does not parse/,
    );
    assert.ok((suite.unparsed?.[0]?.line ?? 0) >= 5);
  }
});

test("unittest strings and comments cannot invent calls; reads stay outcomes and continuations stay whole", (t) => {
  const source = simple(
    `        """Reads the field text.\n        app.tap() is documentation.\n        """\n        # app.press("fake")\n        label = r'app.tap() # text'\n        message = f"value {name}"\n        with Scenario(\n            "read",\n            screen_fixture=TEXT_FIXTURE,\n        ) as scenario:\n            driver = scenario.app\n            text = driver.field_text()\n            self.assertNotIn(\n                "bad", text\n            )\n            driver.set_field(\\\n                "hello")\n            scenario.app.wait_for_state("ready")\n            self.assertIsNotNone(driver.field_text())`,
  );

  const cwd = repository(t, { [PATH]: source });
  const [fact] = captureSuite({ cwd, ref: "HEAD" }).tests;
  assert.ok(fact);
  assert.deepEqual(fact.steps, ['set field "hello"']);
  assert.deepEqual(fact.expectations, [
    'field text does not include "bad"',
    'state reaches "ready"',
    "field text is not None",
  ]);
});

test("unconditional unittest skip forms mark proof as not running", (t) => {
  for (const decorator of [
    '@unittest.skip("CI")',
    '@skip("CI")',
    '@unittest.skipIf(True, "CI")',
    '@skipUnless(False, "CI")',
  ]) {
    const cwd = repository(t, {
      [PATH]: simple(
        "        app.tap()\n        self.assertTrue(True)",
        `${decorator}\n`,
      ),
    });

    assert.ok(captureSuite({ cwd, ref: "HEAD" }).tests[0]?.skipped, decorator);
  }

  const cwd = repository(t, {
    [PATH]: simple(
      '        self.skipTest("CI")\n        app.tap()\n        self.assertTrue(True)',
    ),
  });

  assert.ok(captureSuite({ cwd, ref: "HEAD" }).tests[0]?.skipped);
});

test("a docstring-only edit is one retitled test with a stable ID", (t) => {
  const cwd = repository(t, { [PATH]: FIXTURE });

  const result = capture(cwd, {
    [PATH]: FIXTURE.replace(
      "Checkout finishes and shows the paid total.",
      "Checkout shows the paid total.",
    ),
  });

  assert.equal(result.testChanges.length, 1);
  assert.equal(result.testChanges[0]?.status, "modified");
  assert.equal(
    result.testChanges[0]?.testId,
    result.testChanges[0]?.previousTestId,
  );
  assert.equal(
    compareTestContract(result.base.tests[1]!, result.head.tests[1]!).verdict,
    "retitled",
  );
});

test("same-file helper edits change the calling test and helper cycles stop at the read bound", (t) => {
  const source =
    simple("        first(app)\n        self.assertTrue(app.spoken_lines())") +
    "\ndef first(driver):\n    driver.tap()\n    second(driver)\n\ndef second(driver):\n    first(driver)\n";

  const cwd = repository(t, { [PATH]: source });

  const result = capture(cwd, {
    [PATH]: source.replace("driver.tap()", 'driver.press("read")'),
  });

  assert.equal(result.testChanges.length, 2);
  assert.deepEqual(result.head.tests[0]?.steps, ['press "read"']);
  assert.equal(
    compareTestContract(result.base.tests[0]!, result.head.tests[0]!).verdict,
    "journey-changed",
  );
});

test("unittest capture respects item, line, text and source caps", (t) => {
  const cwd = repository(t, { [PATH]: FIXTURE });

  const bounded = captureSuite(
    { cwd, ref: "HEAD" },
    { ...CAPTURE_LIMITS, items: 1 },
  );

  assert.deepEqual(
    bounded.tests.map((fact) => fact.title),
    ["skipped"],
  );
  assert.ok(
    bounded.unparsed?.some((entry) =>
      /per-test item read bound/.test(entry.reason),
    ),
  );
  assert.throws(
    () => captureSuite({ cwd, ref: "HEAD" }, { ...CAPTURE_LIMITS, lines: 4 }),
    /cap/,
  );
  assert.throws(
    () => captureSuite({ cwd, ref: "HEAD" }, { ...CAPTURE_LIMITS, text: 30 }),
    /cap/,
  );

  const suite = captureSuite(
    { cwd, ref: "HEAD" },
    { ...CAPTURE_LIMITS, source: 100 },
  );

  assert.ok((suite.tests[0]?.source?.length ?? 0) <= 100);
});

test("the record pins added Python behaviours, narrows a removed assertion and unpins deleted tests", (t) => {
  const cwd = repository(t, { "src/app.py": "VERSION = 1\n" });

  const added = capture(cwd, {
    [PATH]: FIXTURE,
    "tests/e2e/test_dynamic.py": DYNAMIC,
  });

  assert.equal(added.codeChanges, undefined);
  assert.deepEqual(
    parseCaptureArtifact(JSON.parse(JSON.stringify(added))),
    added,
  );

  const addedRecord = renderReport(
    createBehaviourReport(added, reviewDeterministically(added)),
    { enforcement: "advisory" },
  );

  // Regenerate with BEHAVIORPROOF_UPDATE_RECORDS=1 pnpm exec vitest run test/capture-unittest.test.ts.
  if (process.env.BEHAVIORPROOF_UPDATE_RECORDS === "1")
    writeFileSync(
      new URL("./fixtures/unittest/added-record.md", import.meta.url),
      addedRecord
        .split("\n")
        .map((line) => line.trimEnd())
        .join("\n"),
    );
  assert.equal(
    addedRecord
      .split("\n")
      .map((line) => line.trimEnd())
      .join("\n"),
    readFileSync(
      new URL("./fixtures/unittest/added-record.md", import.meta.url),
      "utf8",
    ),
  );
  git(cwd, "branch", "-f", "main", "HEAD");

  const narrowed = capture(cwd, {
    [PATH]: FIXTURE.replace(
      "            self.assertEqual(scenario.mock.requests(), [])\n",
      "",
    ),
  });

  assert.equal(
    compareTestContract(narrowed.base.tests[0]!, narrowed.head.tests[0]!)
      .verdict,
    "narrowed",
  );

  const changedRecord = renderReport(
    createBehaviourReport(narrowed, reviewDeterministically(narrowed)),
    { enforcement: "advisory" },
  );

  assert.match(changedRecord, /Was/);
  assert.match(changedRecord, /Now/);
  assert.match(changedRecord, /mock requests equal/);
  // Code spans in Was, Now and the outcome diff are not escaped.
  assert.match(changedRecord, /\*\*Was:\*\* .*shelf fixture `SHELF_FIXTURE`/);
  assert.match(changedRecord, /\*\*Now:\*\* .*shelf fixture `SHELF_FIXTURE`/);
  assert.doesNotMatch(changedRecord, /SHELF\\_FIXTURE/);
  rmSync(path.join(cwd, PATH));
  const deleted = capture(cwd, {});
  assert.equal(
    deleted.testChanges.filter(({ status }) => status === "deleted").length,
    3,
  );
  assert.match(
    renderReport(
      createBehaviourReport(deleted, reviewDeterministically(deleted)),
      { enforcement: "advisory" },
    ),
    /Behaviours no longer pinned/,
  );
});

test("unittest capture reads all assertion families and driver waits used as values", (t) => {
  const source =
    simple(`        with self.assertRaisesRegex(ValueError, "invalid"):
            app.press("read")
        with self.assertRaises(RuntimeError):
            app.release("read")
        self.assertFalse(app.field_text())
        self.assertLess(app.volume(), 3)
        self.assertGreater(app.volume(), 0)
        self.assertGreaterEqual(app.volume(), 1)
        self.assertAlmostEqual(app.volume(), 2)
        ready = app.wait_for_state("ready")`);

  const cwd = repository(t, { [PATH]: source });
  const [fact] = captureSuite({ cwd, ref: "HEAD" }).tests;

  assert.deepEqual(fact?.assertions, [
    "assertRaisesRegex",
    "assertRaises",
    "assertFalse",
    "assertLess",
    "assertGreater",
    "assertGreaterEqual",
    "assertAlmostEqual",
  ]);
  assert.deepEqual(fact?.steps, ['press "read"', 'release "read"']);
  assert.deepEqual(fact?.expectations, [
    'raises `ValueError` matching "invalid"',
    "raises `RuntimeError`",
    "field text is false",
    "volume is less than 3",
    "volume is greater than 0",
    "volume is at least 1",
    "volume almost equals 2",
  ]);
});

test("Python source is capped at 80 lines and only TestCase methods count", (t) => {
  const source =
    simple(
      `        app.tap()\n${"        value = 1\n".repeat(90)}        self.assertTrue(app.spoken_lines())`,
    ) +
    "\nclass UnitTests(OtherCase):\n    def test_not_unittest(self):\n        app.tap()\n\ndef test_free_function():\n    app.tap()\n";

  const cwd = repository(t, { [PATH]: source });
  const suite = captureSuite({ cwd, ref: "HEAD" });

  assert.equal(suite.tests.length, 1);
  assert.match(suite.tests[0]?.source ?? "", /… 13 more lines$/);
  assert.equal(suite.tests[0]?.orientation.score, 100);
});

test("unittest follows at most four helper levels and keeps method skip decorators visible", (t) => {
  const source =
    simple(
      "        one(app)\n        self.assertTrue(app.spoken_lines())",
    ).replace(
      "    def test_",
      '    @unittest.skipIf(False, "CI")\n    def test_',
    ) +
    '\ndef one(driver):\n    two(driver)\ndef two(driver):\n    three(driver)\ndef three(driver):\n    four(driver)\ndef four(driver):\n    driver.tap()\n    five(driver)\ndef five(driver):\n    driver.press("past bound")\n';

  const cwd = repository(t, { [PATH]: source });
  const [fact] = captureSuite({ cwd, ref: "HEAD" }).tests;

  assert.deepEqual(fact?.steps, ["tap"]);
  assert.equal(fact?.skipped, undefined);
});

test("unittest reports dynamic test assignments and helper expansion it cannot safely read", (t) => {
  const dynamic =
    simple("        app.tap()") +
    "\nReadingTests.test_generated = make_test()\n";

  const cwd = repository(t, { [PATH]: dynamic });
  const suite = captureSuite({ cwd, ref: "HEAD" });

  assert.equal(suite.unparsed?.length, 1);
  assert.match(suite.unparsed?.[0]?.reason ?? "", /runtime/);

  const amplified =
    simple("        one(app)") +
    "\ndef one(driver):\n" +
    "    two(driver)\n".repeat(100) +
    "\ndef two(driver):\n" +
    "    driver.tap()\n".repeat(100);

  const other = repository(t, { [PATH]: amplified });
  const unread = captureSuite({ cwd: other, ref: "HEAD" });

  assert.deepEqual(unread.tests, []);
  assert.match(unread.unparsed?.[0]?.reason ?? "", /helper expansion/);
});

test("runtime test names are unread while local test data and default parameters remain readable", (t) => {
  const source =
    simple(
      '        test_data = 1\n        app.tap()\n        self.assertEqual(app.field_text(), "hello")',
    ).replace("test_reads_text(self)", "test_reads_text(self, value=1)") +
    "\nsetattr(ReadingTests, generated_name, make_test())\n";

  const cwd = repository(t, { [PATH]: source });
  const suite = captureSuite({ cwd, ref: "HEAD" });

  assert.equal(suite.tests.length, 1);
  assert.equal(suite.unparsed?.length, 1);
  assert.equal(suite.unparsed?.[0]?.line, 9);
});

test("unittest names generated by f-strings or exec are listed as unread", (t) => {
  for (const generation of [
    '    locals()[f"test_{name}"] = run_scenario',
    '    exec("def test_generated(self): pass")',
  ]) {
    const cwd = repository(t, {
      [PATH]: `import unittest\n\nclass ReadingTests(unittest.TestCase):\n${generation}\n`,
    });

    const suite = captureSuite({ cwd, ref: "HEAD" });

    assert.deepEqual(suite.tests, []);
    assert.equal(suite.unparsed?.length, 1);
    assert.match(suite.unparsed?.[0]?.reason ?? "", /runtime/);
  }
});

test("unittest step provenance follows the first written action when a helper repeats it", (t) => {
  const source =
    simple(
      "        app.tap()\n        tap_again(app)\n        self.assertTrue(app.spoken_lines())",
    ) + "\ndef tap_again(driver):\n    driver.tap()\n";

  const cwd = repository(t, { [PATH]: source });
  const [fact] = captureSuite({ cwd, ref: "HEAD" }).tests;

  assert.deepEqual(fact?.steps, ["tap"]);
  assert.deepEqual(fact?.stepCounts, [2]);
  assert.equal(fact?.stepHelpers, undefined);
});

test("unittest resolves local base classes and inherited helpers, and reports tests it cannot inherit", (t) => {
  const source = readFileSync(
    new URL(
      "./fixtures/unittest/tests/e2e/test_inheritance.py",
      import.meta.url,
    ),
    "utf8",
  );

  const cwd = repository(t, { [PATH]: source });
  const suite = captureSuite({ cwd, ref: "HEAD" });

  assert.deepEqual(
    suite.tests.map(({ title }) => title),
    [
      "reads inherited text",
      "reads inherited text",
      "reads inherited text",
      "Overrides inherited text",
    ],
  );

  for (const fact of suite.tests) {
    assert.deepEqual(fact.steps, ["tap"]);
    assert.deepEqual(fact.expectations, ['field text equals "hello"']);
    assert.deepEqual(fact.stepHelpers, { tap: "_read" });
  }

  assert.equal(new Set(suite.tests.map(({ id }) => id)).size, 4);
  assert.match(suite.unparsed?.[0]?.reason ?? "", /ImportedTests.*TestCase/);
  assert.match(suite.unparsed?.[1]?.reason ?? "", /CycleTests.*TestCase/);

  const changed = capture(cwd, {
    [PATH]: source.replace("app.tap()", 'app.press("read")'),
  });

  assert.equal(changed.testChanges.length, 5);
});

test("unittest outcomes preserve literals, describe reads and never glue complex expressions", (t) => {
  const source = readFileSync(
    new URL("./fixtures/unittest/tests/e2e/test_outcomes.py", import.meta.url),
    "utf8",
  );

  const cwd = repository(t, { [PATH]: source });
  const [fact] = captureSuite({ cwd, ref: "HEAD" }).tests;
  assert.deepEqual(
    fact?.expectations,
    [
      '`[(p["item"], p["from"], p["to"]) for p in printed]` equals `list(finditer(pattern, text))`',
      'last surface error equals "Barcode scanning in ShopApp is paused for now."',
      'last surface reply equals ""',
      'log text does not include "ShopApp"',
      'spoken lines do not include "Bad"',
      'count of "x" in field text equals 1',
      '`all(p["from"] >= 0 for p in printed)` is true',
      "`[p[key] for p in printed]` equals `sorted(p[key] for p in printed)`",
      "state reaches `desired_state`",
      "log text is true",
      "spoken lines are true",
      "spoken lines are not None",
      "states do not equal []",
      "states almost equal `expected_states`",
      'spoken lines match "Hello"',
      'spoken lines do not match "Bad"',
      "the number of `events` is less than the number of `expected_events`",
    ].filter((value, index, values) => values.indexOf(value) === index),
  );
  const inventory = renderInventory(captureSuite({ cwd, ref: "HEAD" }));
  assert.doesNotMatch(inventory, /forpinprinted|shop app|quiet log reaches\./);
  assert.match(inventory, /Barcode scanning in ShopApp is paused/);
});

test("native records use app setup, short dictionary entries and a title without sentence punctuation", (t) => {
  const source =
    simple(`        """Dictation finishes and shows the spoken words.!?"""
        with Scenario("dictation", env_overrides={"SAMPLEAPP_E2E_BASKET_SOURCE": "saved", "EMPTY": "", "LONG": "${"x".repeat(100)}", "DYNAMIC": compute(),}, settings_overrides={"enabled": "<true/>",}) as scenario:
            app = scenario.app
            app.tap()
            self.assertEqual(app.field_text(), "hello")`);

  const cwd = repository(t, { "src/app.py": "VERSION = 1\n" });
  const added = capture(cwd, { [PATH]: source });
  const fact = added.head.tests[0];
  assert.equal(fact?.title, "Dictation finishes and shows the spoken words");
  assert.deepEqual(fact?.setup, [
    'scenario "dictation"',
    "env SAMPLEAPP_E2E_BASKET_SOURCE=saved",
    'env EMPTY=""',
    `env LONG=${"x".repeat(39)}…`,
    "env DYNAMIC",
    "settings enabled=<true/>",
  ]);

  const record = renderReport(
    createBehaviourReport(added, reviewDeterministically(added)),
    { enforcement: "advisory" },
  );

  assert.match(record, /Given\*\* the app is set up by/);
  assert.doesNotMatch(
    record.split("\n").find((line) => line.startsWith("- **Given**")) ?? "",
    /words\.,|env overrides|compute\(\)|\{.*SAMPLEAPP/,
  );
});

test("captured test source uses its file language in records and inventories", (t) => {
  for (const [testPath, source, language] of [
    [PATH, FIXTURE, "python"],
    [
      "tests/e2e/reading.feature",
      "Feature: Reading\n  Scenario: reads text\n    When I tap\n    Then I hear text\n",
      "gherkin",
    ],
    [
      "tests/e2e/reading.spec.ts",
      'import { test, expect } from "@playwright/test";\ntest("reads text", async ({ page }) => { await page.goto("/"); await expect(page).toHaveTitle("Reading"); });\n',
      "ts",
    ],
  ] as const) {
    const cwd = repository(
      t,
      { "src/app.py": "VERSION = 1\n" },
      JSON.stringify({ ...CONFIG, cucumber: true }),
    );

    const added = capture(cwd, { [testPath]: source });

    const record = renderReport(
      createBehaviourReport(added, reviewDeterministically(added)),
      { enforcement: "advisory" },
    );

    assert.ok(record.includes(`\`\`\`\`${language}\n`));
    assert.ok(renderInventory(added.head).includes(`\`\`\`\`${language}\n`));
    rmSync(path.join(cwd, testPath));
    git(cwd, "branch", "-f", "main", "HEAD");
    const deleted = capture(cwd, {});
    assert.ok(
      renderReport(
        createBehaviourReport(deleted, reviewDeterministically(deleted)),
        { enforcement: "advisory" },
      ).includes(`\`\`\`\`${language}\n`),
    );
  }
});

test("a unittest-only config uses the default Playwright import and captures Python", (t) => {
  assert.deepEqual(parseConfig({ unittest: true }), CONFIG_WITH_DEFAULTS);
  const cwd = repository(t, { [PATH]: FIXTURE }, '{"unittest":true}');
  const suite = captureSuite({ cwd, ref: "HEAD" });
  assert.equal(suite.tests.length, 3);
  assert.deepEqual(suite.unparsed, []);
});

const CONFIG_WITH_DEFAULTS = {
  ...CONFIG,
  scripts: [],
  ignore: [],
  cucumber: false,
  xcuitest: false,
  assessment: { enabled: false },
  reach: {},
};

test("unittest keeps unknown comparisons neutral and plural waits grammatical", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(`        expected = sorted(events)
        self.assertEqual(list(events), expected)
        app.wait_for_shelf_items(targets)
        app.wait_for_shelf_items()
        self.assertShelfItems(app, targets)`),
  });

  const [fact] = captureSuite({ cwd, ref: "HEAD" }).tests;

  assert.deepEqual(fact?.expectations, [
    "`list(events)` equals `expected`",
    "shelf items reach `targets`",
    "shelf items assertion holds",
  ]);
});

test("unittest inherited helpers respect local base precedence in a diamond", (t) => {
  const source = `import unittest
class Root(unittest.TestCase):
    def _read(self):
        app.tap()
class Left(Root):
    pass
class Right(Root):
    def _read(self):
        app.press("read")
class ReadingTests(Left, Right):
    def test_reads_text(self):
        self._read()
        self.assertTrue(app.spoken_lines())
`;

  const cwd = repository(t, { [PATH]: source });
  const [fact] = captureSuite({ cwd, ref: "HEAD" }).tests;

  assert.deepEqual(fact?.steps, ['press "read"']);
});

test("unittest count subjects stay singular and waits without an expected value have no empty slot", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(`        spoken = app.spoken_lines()
        self.assertEqual(spoken.count("x"), 1)
        self.assertTrue(_)
        app.wait_for_quiet_log(timeout=30)`),
  });

  const [fact] = captureSuite({ cwd, ref: "HEAD" }).tests;

  assert.deepEqual(fact?.expectations, [
    'count of "x" in spoken lines equals 1',
    "`_` is true",
  ]);
  assert.deepEqual(fact?.steps, ["waits for quiet log `timeout = 30`"]);
});

test("Python module changes remain support records and class lifecycle changes reach inherited tests", (t) => {
  const source = `import unittest
VERSION = 1
class Base(unittest.TestCase):
    def setUp(self):
        self.app.set_field("hello")
    def tearDown(self):
        self.app.release()
class ReadingTests(Base):
    def test_reads(self):
        self.assertEqual(self.app.field_text(), "hello")
        self.assertTrue(VERSION)
`;

  const cwd = repository(t, { [PATH]: source });

  const moduleChange = capture(cwd, {
    [PATH]: source.replace("VERSION = 1", "VERSION = 2"),
  });

  assert.deepEqual(
    moduleChange.testChanges.map(({ testId }) => testId),
    [`file:${PATH}`],
  );
  assert.match(
    renderReport(
      createBehaviourReport(
        moduleChange,
        reviewDeterministically(moduleChange),
      ),
    ),
    /Test helpers changed/,
  );

  const setupChange = capture(cwd, {
    [PATH]: source.replace('set_field("hello")', 'set_field("goodbye")'),
  });

  assert.equal(setupChange.testChanges.length, 2);
  assert.equal(
    setupChange.testChanges[0]?.testId,
    setupChange.head.tests[0]?.id,
  );
  assert.notEqual(
    setupChange.base.tests[0]?.sourceHash,
    setupChange.head.tests[0]?.sourceHash,
  );

  const teardownChange = capture(cwd, {
    [PATH]: source.replace("self.app.release()", "self.app.stop()"),
  });

  assert.equal(
    teardownChange.testChanges[0]?.testId,
    teardownChange.head.tests[0]?.id,
  );
});

test("Python default test prefix, inline subclasses, async bases and bare CR lines keep all runnable methods", (t) => {
  const source = `import unittest
class Mix:
    def testFoo(self):
        app.tap()
        self.assertTrue(app.spoken_lines())
class Ignored:
    def test_unrelated(self): pass
class Base(Mix, unittest.IsolatedAsyncioTestCase): pass
class Sub(Base): pass
class External(ImportedTestCase):
    async def test_(self):
        self.assertTrue(True)
class Unknown(ImportedBase):
    def test_unknown(self): pass
`;

  const cwd = repository(t, { [PATH]: source.replaceAll("\n", "\r") });
  const suite = captureSuite({ cwd, ref: "HEAD" });
  assert.deepEqual(
    suite.tests.map(({ title }) => title),
    ["foo", "foo", "test_"],
  );
  assert.equal(suite.unparsed?.length, 2);
  assert.match(
    suite.unparsed?.[0]?.reason ?? "",
    /ImportedTestCase.*inherited tests/,
  );
  assert.match(suite.unparsed?.[1]?.reason ?? "", /Unknown.*TestCase/);
});

test("non-callable Python attributes and setattr values are ignored while generated callables remain unread", (t) => {
  const cwd = repository(t, {
    [PATH]: `import unittest
class ReadingTests(unittest.TestCase):
    test_data = [1, 2]
    testCount = 2
    def test_reads(self): pass
ReadingTests.test_label = "label"
setattr(ReadingTests, "test_mode", 1)
setattr(ReadingTests, "helper", make_helper())
setattr(ReadingTests, "test_generated", make_test())
`,
  });

  const suite = captureSuite({ cwd, ref: "HEAD" });
  assert.equal(suite.tests.length, 1);
  assert.equal(suite.unparsed?.length, 1);
  assert.equal(suite.unparsed?.[0]?.line, 9);
});

test("assigned helpers and nested functions called or passed to a watcher contribute their proof", (t) => {
  const source =
    simple(`        spoken, _ = self._run()
        value = module_helper(app)
        def hold(driver):
            driver.press("hold")
            driver.wait_for_state("held")
        def release():
            app.release("hold")
        run_while_scanning(hold)
        release()
        self.assertTrue(spoken)`) +
    `
    def _run(self):
        app.tap()
        self.assertIn("hello", app.spoken_lines())
def module_helper(driver):
    driver.set_field("hello")
    driver.wait_for_state("ready")
`;

  const cwd = repository(t, { [PATH]: source });
  const [fact] = captureSuite({ cwd, ref: "HEAD" }).tests;
  assert.deepEqual(fact?.steps, [
    "tap",
    'set field "hello"',
    'press "hold"',
    'release "hold"',
  ]);
  assert.ok(fact?.expectations.includes('spoken lines include "hello"'));
  assert.ok(fact?.expectations.includes('state reaches "held"'));

  const changed = capture(cwd, {
    [PATH]: source.replace('driver.press("hold")', 'driver.press("long hold")'),
  });

  assert.equal(changed.testChanges.length, 1);
});

test("unconditional lifecycle and body skips stop proof across the class chain", (t) => {
  for (const name of ["setUp", "setUpClass"]) {
    for (const skip of [
      'self.skipTest("CI")',
      'raise unittest.SkipTest("CI")',
      'raise SkipTest("CI")',
    ]) {
      const source = `import unittest
class Base(unittest.TestCase):
    def ${name}(self):
        ${skip}
class ReadingTests(Base):
    def test_reads(self):
        app.tap()
        self.assertTrue(app.spoken_lines())
`;

      const cwd = repository(t, { [PATH]: source });
      assert.ok(
        captureSuite({ cwd, ref: "HEAD" }).tests[0]?.skipped,
        `${name}: ${skip}`,
      );
    }
  }

  const cwd = repository(t, {
    [PATH]: simple('        raise unittest.SkipTest("CI")'),
  });

  assert.ok(captureSuite({ cwd, ref: "HEAD" }).tests[0]?.skipped);

  const conditional = repository(t, {
    [PATH]: simple(
      '        if disabled:\n            raise SkipTest("CI")\n        app.tap()\n        self.assertTrue(True)',
    ),
  });

  assert.equal(
    captureSuite({ cwd: conditional, ref: "HEAD" }).tests[0]?.skipped,
    undefined,
  );
});

test("helper overflow preserves other tests and reports a read bound once without a parse error", (t) => {
  const source =
    simple("        one(app)") +
    `
    def test_ok(self):
        app.tap()
        self.assertTrue(True)
    def test_also_overflows(self):
        one(app)
\ndef one(driver):
${"    two(driver)\n".repeat(150)}
def two(driver):
${"    driver.tap()\n".repeat(150)}`;

  const cwd = repository(t, { [PATH]: source });
  const suite = captureSuite({ cwd, ref: "HEAD" });
  assert.deepEqual(
    suite.tests.map(({ title }) => title),
    ["ok"],
  );
  assert.deepEqual(
    suite.unparsed?.map(({ reason }) => reason),
    [
      "helper expansion exceeds the read bound",
      "helper expansion exceeds the read bound",
    ],
  );
  assert.equal(new Set(suite.unparsed?.map(({ line }) => line)).size, 2);
});

test("setup follows the context whose attribute supplies the driver, with any binding name", (t) => {
  const source = simple(`        with tempfile.TemporaryDirectory() as scenario:
            with native_scenario("reading", mock_reply=build_reply()) as session:
                driver = session.native
                driver.tap()
                self.assertEqual(driver.field_text(), "hello")`);

  const cwd = repository(t, { [PATH]: source });
  const [fact] = captureSuite({ cwd, ref: "HEAD" }).tests;
  assert.deepEqual(fact?.setup, [
    'scenario "reading"',
    "mock reply `build_reply()`",
  ]);
  assert.deepEqual(fact?.steps, ["tap"]);
  assert.deepEqual(fact?.expectations, ['field text equals "hello"']);
});

test("native outcomes name short values, enums, lengths and assigned reads without breaking acronyms", (t) => {
  const source = simple(`        with E2EScenario(choose_mode()) as session:
            app = session.app
            spoken = " ".join(app.spoken_lines())
            self.assertEqual(spoken, [reply])
            self.assertEqual(len(spoken), 1)
            self.assertEqual(app.mode(), Mode.FAST)
            self.assertEqual(app.options(), {"mode": Mode.FAST})
            self.assertEqual(app.keys(), {"E2E", "HTTP2"})
            self.assertEqual(app.result(), (reply, status))
            self.assertEqual(sorted(events), list(expected))
            app.wait_for_HTTP2("ready")`);

  const cwd = repository(t, { [PATH]: source });
  const suite = captureSuite({ cwd, ref: "HEAD" });
  const fact = suite.tests[0];
  assert.ok(fact?.expectations.includes("spoken lines equal `[reply]`"));
  assert.ok(fact?.expectations.includes("the number of spoken lines equals 1"));
  assert.ok(fact?.expectations.includes("mode equals `Mode.FAST`"));
  assert.ok(
    fact?.expectations.includes('options equals `{"mode": Mode.FAST}`'),
  );
  assert.ok(fact?.expectations.includes('keys equals `{"E2E", "HTTP2"}`'));
  assert.ok(fact?.expectations.includes("result equals `(reply, status)`"));
  assert.ok(
    fact?.expectations.includes("`sorted(events)` equals `list(expected)`"),
  );
  assert.ok(fact?.expectations.includes('HTTP2 reaches "ready"'));
  assert.deepEqual(fact?.setup, ["scenario `choose_mode()`"]);
  assert.doesNotMatch(
    renderInventory(suite),
    /the asserted value equals the expected value|from the context manager|mock reply from the test/,
  );
});

test("Python string escapes decode known Unicode names and preserve raw or unknown escapes", (t) => {
  const cwd = repository(t, {
    [PATH]:
      simple(String.raw`        self.assertEqual(app.field_text(), "\u0041\x42\N{SNOWMAN}\N{UNKNOWN NAME}")
        self.assertIn("joined\
text", app.spoken_lines())
        self.assertIn(r"\u0041", app.log_text())`),
  });

  const [fact] = captureSuite({ cwd, ref: "HEAD" }).tests;
  assert.deepEqual(fact?.expectations, [
    'field text equals "AB☃\\\\N{UNKNOWN NAME}"',
    'spoken lines include "joinedtext"',
    'log text includes "\\\\u0041"',
  ]);
});

test("setup code spans keep underscores in native and Playwright records and inventories", (t) => {
  for (const [testPath, source] of [
    [PATH, FIXTURE],
    [
      "e2e/reading.spec.ts",
      'import { test, expect } from "@playwright/test";\ntest("reads the field text", async ({ page }) => { await page.route("**/api/read_text", route => route.fulfill({body:"hello"})); await page.goto("/"); await expect(page).toHaveTitle("hello"); });',
    ],
  ]) {
    const cwd = repository(t, { "src/app.py": "VERSION = 1" });

    const added = capture(cwd, { [testPath!]: source! });

    const record = renderReport(
      createBehaviourReport(added, reviewDeterministically(added)),
    );

    const inventory = renderInventory(added.head);
    assert.doesNotMatch(
      record
        .split("\n")
        .filter((line) => line.includes("**Given**"))
        .join("\n"),
      /\\_/,
    );
    assert.doesNotMatch(
      inventory
        .split("\n")
        .filter((line) => line.includes("Given "))
        .join("\n"),
      /\\_/,
    );
  }
});

test("truncated Python and Gherkin sources cannot claim only a helper changed", (t) => {
  for (const [testPath, before, after] of [
    [
      PATH,
      simple(
        `        app.tap()\n${"        value = 1\n".repeat(90)}        self.assertTrue(True)`,
      ),
      simple(
        `        app.tap()\n${"        value = 1\n".repeat(89)}        value = 2\n        self.assertTrue(True)`,
      ),
    ],
    [
      "e2e/reading.feature",
      `Feature: Reading\n  Scenario: reads text\n${"    # comment\n".repeat(90)}    Then I hear text\n`,
      `Feature: Reading\n  Scenario: reads text\n${"    # comment\n".repeat(89)}    # changed\n    Then I hear text\n`,
    ],
  ]) {
    const cwd = repository(
      t,
      { [testPath!]: before! },
      JSON.stringify({ ...CONFIG, cucumber: true }),
    );

    const changed = capture(cwd, { [testPath!]: after! });
    const base = changed.base.tests[0]!;
    const head = changed.head.tests[0]!;
    assert.match(base.source ?? "", /\n# … \d+ more lines$/);
    assert.equal(base.source, head.source);
    assert.equal(
      compareTestContract(base, { ...head, sourceHash: "changed" })
        .helperChanged,
      undefined,
    );
  }
});

// Capture indexes a file's blocks and names once, so reading one test never
// scans the whole file again. If it did, cost would grow with tests times
// lines: ten times the tests would cost about fifty times the CPU time here,
// not about ten. A ratio holds on a slow or busy machine; seconds do not.
test("capturing a generated 1,500-test Python suite costs under 20 times the CPU time of 150 tests", (t) => {
  const suiteOf = (count: number) =>
    "import unittest\nclass ReadingTests(unittest.TestCase):\n" +
    Array.from(
      { length: count },
      (_, index) =>
        `    def test_reads_${index}(self):\n        app.tap()\n        self.assertEqual(app.field_text(), "hello")\n        app.wait_for_state("ready")\n        value = 1\n        other = 2\n`,
    ).join("");

  const small = repository(t, { [PATH]: suiteOf(150) });
  const large = repository(t, { [PATH]: suiteOf(1_500) });

  const read = (cwd: string) =>
    cpuTime(() => captureSuite({ cwd, ref: "HEAD" }));

  // The cheaper of two small runs leaves out the first run's warm-up.
  const first = read(small);
  const big = read(large);
  const smallest = Math.min(first.ms, read(small).ms);
  const growth = big.ms / smallest;

  const measured = `1,500 tests took ${growth.toFixed(1)} times the CPU time of 150 (${big.ms.toFixed(0)} ms against ${smallest.toFixed(0)} ms); bound 20`;

  process.stdout.write(`${measured}\n`);
  assert.equal(first.result.tests.length, 150);
  assert.equal(big.result.tests.length, 1_500);
  assert.deepEqual(big.result.unparsed, []);
  assert.ok(growth < 20, measured);
});

test("plain local class chains stay ignored and duplicate inherited unread locations appear once", (t) => {
  const cwd = repository(t, {
    [PATH]: `import unittest
class Plain:
    def test_plain(self): pass
class AlsoPlain(Plain): pass
class Mix:
    def test_duplicate(self): pass
    def test_duplicate(self): pass
class ReadingTests(Mix, unittest.TestCase): pass
class Sub(ReadingTests): pass
`,
  });

  const suite = captureSuite({ cwd, ref: "HEAD" });
  assert.deepEqual(suite.tests, []);
  assert.equal(suite.unparsed?.length, 1);
  assert.equal(suite.unparsed?.[0]?.line, 7);
  assert.match(suite.unparsed?.[0]?.reason ?? "", /same class and name/);
});

test("signed and constant Python test attributes are data and inline conditional skips stay conditional", (t) => {
  const source =
    simple(`        if disabled: self.skipTest("CI")
        self.assertEqual(app.HTTP2Status(), HTTP2Mode.FAST)`) +
    `
ReadingTests.test_count = -1
setattr(ReadingTests, "test_offset", -2)
`;

  const cwd = repository(t, { [PATH]: source });
  const suite = captureSuite({ cwd, ref: "HEAD" });
  assert.deepEqual(suite.unparsed, []);
  assert.equal(suite.tests[0]?.skipped, undefined);
  assert.deepEqual(suite.tests[0]?.expectations, [
    "HTTP2 status equals `HTTP2Mode.FAST`",
  ]);
});

test("complex native assertion sides stay honest code when the other side is readable", (t) => {
  const cwd = repository(t, {
    [PATH]:
      simple(`        self.assertEqual([event["x"] for event in events], ["ok"])
        self.assertEqual(len([event for event in events]), 1)
        self.assertTrue(all(event for event in events))
        self.assertEqual(app.field_text(), ("hello " "world"))`),
  });

  const suite = captureSuite({ cwd, ref: "HEAD" });
  assert.deepEqual(suite.tests[0]?.expectations, [
    '`[event["x"] for event in events]` equals `["ok"]`',
    "the number of `[event for event in events]` equals 1",
    "`all(event for event in events)` is true",
    'field text equals "hello world"',
  ]);
});

test("a non-callable subclass attribute hides an inherited unittest method", (t) => {
  const cwd = repository(t, {
    [PATH]: `import unittest
class Base(unittest.TestCase):
    def test_reads(self):
        app.tap()
        self.assertTrue(app.spoken_lines())
class Sub(Base):
    test_reads = None
class Inline(Base): test_reads = 1
`,
  });

  const suite = captureSuite({ cwd, ref: "HEAD" });
  assert.equal(suite.tests.length, 1);
  assert.deepEqual(suite.tests[0]?.suite, ["Base"]);
  assert.deepEqual(suite.unparsed, []);
});

test("conditional native actions and outcomes stay conditional through helpers and guards", (t) => {
  const source = simple(`        if unsupported:
            self.assertTrue(unsupported)
            return
        if unavailable: self.skipTest("platform")
        if enabled:
            app.press("start")
            app.wait_for_log("optional engine")
        elif fallback:
            self.assertTrue(app.ready())
        else:
            app.release()
        for item in items:
            self._check()
        while pending:
            app.wait_for_state("waiting")
        try:
            self.assertIn("result", app.log_text())
        except Error:
            app.tap()
        self._check()
        app.wait_for_state("done")
    def _check(self):
        if optional:
            app.wait_for_log("helper optional")
        app.wait_for_log("helper ready")`);

  const cwd = repository(t, { "src/app.py": "VERSION = 1" });
  const added = capture(cwd, { [PATH]: source });
  const fact = added.head.tests[0]!;
  assert.deepEqual(fact.steps, ['may press "start"', "may release", "may tap"]);
  assert.deepEqual(fact.expectations, [
    'log may show "optional engine"',
    "ready may be true",
    'log may show "helper optional"',
    'log shows "helper ready"',
    'state may reach "waiting"',
    'log text may include "result"',
    'state reaches "done"',
  ]);
  assert.equal(fact.skipped, undefined);

  const record = renderReport(
    createBehaviourReport(added, reviewDeterministically(added)),
  );

  assert.doesNotMatch(record, /unsupported.*is true|unavailable.*is true/);
  assert.match(record, /log may show "optional engine"/);
});

test("native helpers bind positional and keyword values, defaults, aliases and setup names", (t) => {
  const source = `import unittest

def check_engine(driver, engine, missing="express", reply=DEFAULT_REPLY):
    env = {"ENGINE": engine}
    with Scenario(engine, mock_reply=reply, env_overrides=env) as session:
        driver = session.app
        driver._send(engine)
        driver.wait_for_log(engine)
        self.assertNotIn(missing, driver.log_text())

class EngineTests(unittest.TestCase):
    def test_apple(self):
        engine = "apple"
        check_engine(app, engine)
    def test_express(self):
        check_engine(engine="express", driver=app, missing="apple", reply=REPLY)
    def test_default(self):
        check_engine(app, "other", reply="hello")
`;

  const cwd = repository(t, { [PATH]: source });
  const tests = captureSuite({ cwd, ref: "HEAD" }).tests;
  assert.deepEqual(
    tests.map((fact) => fact.steps),
    [['send "apple"'], ['send "express"'], ['send "other"']],
  );
  assert.deepEqual(
    tests.map((fact) => fact.expectations),
    [
      ['log shows "apple"', 'log text does not include "express"'],
      ['log shows "express"', 'log text does not include "apple"'],
      ['log shows "other"', 'log text does not include "express"'],
    ],
  );
  assert.deepEqual(
    tests.map((fact) => fact.setup),
    [
      ['scenario "apple"', "mock reply `DEFAULT_REPLY`", "env ENGINE=apple"],
      ['scenario "express"', "mock reply `REPLY`", "env ENGINE=express"],
      ['scenario "other"', 'mock reply "hello"', "env ENGINE=other"],
    ],
  );
});

test("native unbound names and complex assertion sides each keep their own code span", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(`        expected = sorted(events)
        self.assertEqual([(p["item"], p["from"], p["to"]) for p in printed], expected)
        self.assertEqual(app.field_text(), FIXED_BASKET)
        self.assertNotIn(word, app.log_text())
        self.assertEqual(sorted(events), list(expected))`),
  });

  assert.deepEqual(captureSuite({ cwd, ref: "HEAD" }).tests[0]?.expectations, [
    '`[(p["item"], p["from"], p["to"]) for p in printed]` equals `expected`',
    "field text equals `FIXED_BASKET`",
    "log text does not include `word`",
    "`sorted(events)` equals `list(expected)`",
  ]);
});

test("module helpers with a global driver are followed and their edits change the test", (t) => {
  const source =
    simple("        read_text()") +
    `\ndef read_text():\n    app.tap()\n    app.wait_for_state("ready")\n`;

  const cwd = repository(t, { [PATH]: source });

  const changed = capture(cwd, {
    [PATH]: source.replace('"ready"', '"speaking"'),
  });

  assert.deepEqual(changed.head.tests[0]?.steps, ["tap"]);
  assert.deepEqual(changed.head.tests[0]?.expectations, [
    'state reaches "speaking"',
  ]);
  assert.equal(changed.testChanges[0]?.status, "modified");
  assert.notEqual(
    changed.base.tests[0]?.sourceHash,
    changed.head.tests[0]?.sourceHash,
  );
});

test("native formatting changes keep identical tokens and proof, including helper formatting", (t) => {
  const source = simple(`        reply = "hello world"
        app._send("start")
        self.assertEqual(app.field_text(), "hello")
        self._finish()
    def _finish(self):
        count = 1; unused = 2
        if disabled: return
        app.wait_for_state("ready")`);

  const cwd = repository(t, { [PATH]: source });

  const changed = capture(cwd, {
    [PATH]: source
      .replace("count = 1; unused = 2", "count = 1\n        unused = 2")
      .replace("if disabled: return", "if disabled:\n            return")
      .replace('reply = "hello world"', 'reply = ("hello " "world")')
      .replace(
        'self.assertEqual(app.field_text(), "hello")',
        'self.assertEqual(\n            app.field_text(),\n            "hello",\n        )',
      )
      .replace(
        'app.wait_for_state("ready")',
        'app.wait_for_state(\n            "ready",\n        )',
      ),
  });

  const report = createBehaviourReport(
    changed,
    reviewDeterministically(changed),
  );

  assert.equal(report.changeRecords[0]?.contract?.verdict, "kept");
  assert.match(
    report.changeRecords[0]?.contract?.summary ?? "",
    /formatting.only.*[Cc]aptured steps and asserted outcomes are (?:identical|unchanged)/,
  );
  assert.doesNotMatch(renderReport(report), /preservation is not proven/);
});

test("unittest discovers test-prefixed Python files and keeps suffix discovery opt-in and inside E2E", (t) => {
  const files = Object.fromEntries(
    [
      "tests/e2e/test.py",
      "tests/e2e/testReading.py",
      "tests/e2e/reading_test.py",
      "tests/unit/testReading.py",
      "tests/e2e/helper.py",
    ].map((file) => [
      file,
      simple("        app.tap()\n        self.assertTrue(True)"),
    ]),
  );

  const cwd = repository(t, files);
  assert.deepEqual(
    captureSuite({ cwd, ref: "HEAD" }).tests.map((fact) => fact.path),
    [
      "tests/e2e/reading_test.py",
      "tests/e2e/test.py",
      "tests/e2e/testReading.py",
    ],
  );
  const off = repository(t, files, JSON.stringify({ unittest: false }));
  assert.deepEqual(captureSuite({ cwd: off, ref: "HEAD" }).tests, []);
});

// Capture caches each helper's reading, so a test that reaches a helper chain
// costs the same whatever the chain's width. Without the cache, every test
// would walk all 1,110 calls of a ten-wide chain again. The per-file read
// bound then cuts the file short, which the counts below catch; if that bound
// were lifted too, only cost would show it. Growth in CPU time holds on any
// machine speed.
test("one thousand native tests share a helper chain with ten calls per level for under 4 times the CPU time of one call per level", (t) => {
  const suiteOf = (calls: number) =>
    `import unittest\nclass SharedTests(unittest.TestCase):\n` +
    Array.from(
      { length: 1000 },
      (_, i) => `    def test_reads_${i}(self):\n        first(app)\n`,
    ).join("") +
    `\ndef first(driver):\n${"    second(driver)\n".repeat(calls)}\ndef second(driver):\n${"    third(driver)\n".repeat(calls)}\ndef third(driver):\n${"    fourth(driver)\n".repeat(calls)}\ndef fourth(driver):\n    driver.tap()\n    driver.wait_for_state("ready")\n`;

  const narrow = repository(t, { [PATH]: suiteOf(1) });
  const wide = repository(t, { [PATH]: suiteOf(10) });

  const read = (cwd: string) =>
    cpuTime(() => captureSuite({ cwd, ref: "HEAD" }));

  // The cheaper of two narrow runs leaves out the first run's warm-up.
  const first = read(narrow);
  const shared = read(wide);
  const cheapest = Math.min(first.ms, read(narrow).ms);
  const growth = shared.ms / cheapest;

  const measured = `ten calls per level took ${growth.toFixed(1)} times the CPU time of one (${shared.ms.toFixed(0)} ms against ${cheapest.toFixed(0)} ms); bound 4`;

  process.stdout.write(`${measured}\n`);
  const suite = shared.result;
  assert.equal(first.result.tests.length, 1000);
  assert.ok(growth < 4, measured);
  assert.equal(suite.tests.length, 1000);
  assert.deepEqual(suite.unparsed, []);
  assert.deepEqual(suite.tests[999]?.steps, ["tap"]);
  assert.deepEqual(suite.tests[999]?.stepCounts, [1000]);
  assert.deepEqual(suite.tests[999]?.assertionCounts, [1000]);
});

test("unrelated tests never change another native test's read budget", (t) => {
  const source =
    simple("        first(app)") +
    `\ndef first(driver):\n${"    second(driver)\n".repeat(150)}\ndef second(driver):\n${"    driver.tap()\n".repeat(150)}`;

  const cwd = repository(t, { [PATH]: source });
  const before = captureSuite({ cwd, ref: "HEAD" });

  const changed = capture(cwd, {
    [PATH]: source.replace(
      "\ndef first",
      `\nclass UnrelatedTests(unittest.TestCase):\n    def test_other(self):\n${"        unused = 1\n".repeat(2500)}        self.assertTrue(True)\n\ndef first`,
    ),
  });

  assert.deepEqual(
    changed.head.tests.filter((fact) => fact.suite[0] === "Reading"),
    before.tests,
  );
  assert.deepEqual(
    changed.head.unparsed?.map(({ reason }) => reason),
    before.unparsed?.map(({ reason }) => reason),
  );
});

test("native formatting detection keeps tuple meaning, indentation, strings and helper edits", (t) => {
  const source = simple(`        expected = (VALUE,)
        if enabled:
            pass
            self.assertEqual(app.field_text(), "two  spaces")
        self._finish()
    def _finish(self):
        app.wait_for_state("ready")`);

  for (const after of [
    source.replace("(VALUE,)", "(VALUE)"),
    source.replace("            self.assertEqual", "        self.assertEqual"),
    source.replace("two  spaces", "two spaces"),
    source.replace('"two  spaces"', 'b"two  spaces"'),
    source.replace('"ready"', '"done"'),
  ]) {
    const cwd = repository(t, { [PATH]: source });
    const changed = capture(cwd, { [PATH]: after });
    assert.notEqual(
      changed.base.tests[0]?.sourceHash,
      changed.head.tests[0]?.sourceHash,
    );
    assert.equal(changed.testChanges[0]?.status, "modified");
    assert.doesNotMatch(
      createBehaviourReport(changed, reviewDeterministically(changed))
        .changeRecords[0]?.contract?.summary ?? "",
      /formatting.only/,
    );
  }
});

test("deleting a test beside a title change leaves one deleted and one modified record in Playwright and Cucumber", (t) => {
  for (const [file, before, after] of [
    [
      "e2e/reading.spec.ts",
      `import { test, expect } from "@playwright/test";
test("reads the field text", async ({page}) => { await page.goto("/"); await expect(page).toHaveTitle("hello"); });
test("opens settings", async ({page}) => { await page.goto("/settings"); await expect(page).toHaveTitle("settings"); });`,
      `import { test, expect } from "@playwright/test";
test("reads the field text aloud", async ({page}) => { await page.goto("/"); await expect(page).toHaveTitle("hello"); });`,
    ],
    [
      "e2e/reading.feature",
      `Feature: Reading
  Scenario: Reads the field text
    When I read text
    Then I hear hello
  Scenario: Opens settings
    When I open settings
    Then I see settings
`,
      `Feature: Reading
  Scenario: Reads the field text aloud
    When I read text
    Then I hear hello
`,
    ],
  ] as const) {
    const cwd = repository(
      t,
      { [file]: before },
      JSON.stringify({ cucumber: true }),
    );

    const changed = capture(cwd, { [file]: after });
    assert.deepEqual(
      changed.testChanges.map(({ status }) => status),
      ["modified", "deleted"],
    );

    const report = createBehaviourReport(
      changed,
      reviewDeterministically(changed),
    );

    assert.equal(report.changeRecords[0]?.contract?.titleChanged, true);
    const record = renderReport(report);
    assert.match(record, /reads the field text aloud/i);
    assert.match(record, /Behaviours no longer pinned/);
  }
});

test("Playwright long statements and backtick titles keep record and inventory code spans", (t) => {
  const title =
    "reads the `saved_text` field and " +
    "shows all the saved words ".repeat(22).trim();

  const source = `import { test, expect } from "@playwright/test";\ntest(${JSON.stringify(title)}, async ({ page }) => {\n  await page.route("**/api/saved_text", route => route.fulfill({ body: "hello" }));\n  await page.goto("/");\n  await expect(page).toHaveTitle("hello");\n});\n`;
  const cwd = repository(t, { "src/app.ts": "export const version = 1;" });
  const added = capture(cwd, { "e2e/reading.spec.ts": source });

  const report = renderReport(
    createBehaviourReport(added, reviewDeterministically(added)),
  );

  const inventory = renderInventory(added.head);

  // Regenerate with BEHAVIORPROOF_UPDATE_RECORDS=1 pnpm exec vitest run test/capture-unittest.test.ts.
  if (process.env.BEHAVIORPROOF_UPDATE_RECORDS === "1")
    writeFileSync(
      new URL("./fixtures/unittest/playwright-long-record.md", import.meta.url),
      report + "\n" + inventory,
    );
  assert.equal(
    report + "\n" + inventory,
    readFileSync(
      new URL("./fixtures/unittest/playwright-long-record.md", import.meta.url),
      "utf8",
    ),
  );
});

test("a conditional journey that returns still keeps its app actions and outcomes", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(`        if alternate:
            app.tap()
            self.assertTrue(app.ready())
            return
        app.press()
        app.wait_for_state("done")`),
  });

  const [fact] = captureSuite({ cwd, ref: "HEAD" }).tests;
  assert.deepEqual(fact?.steps, ["may tap", "may press"]);
  assert.deepEqual(fact?.expectations, [
    "ready may be true",
    'state may reach "done"',
  ]);
});

test("conditional outcome wording preserves words inside literals and code spans", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(`        if optional:
            self.assertTrue(event is expected)
            self.assertEqual("this is red", "this may be blue")
            app.wait_for_log("may proceed")`),
  });

  assert.deepEqual(captureSuite({ cwd, ref: "HEAD" }).tests[0]?.expectations, [
    "`event is expected` may be true",
    '"this is red" may equal "this may be blue"',
    'log may show "may proceed"',
  ]);
});

test("real native engine choices pin literal branches and settings in the record", (t) => {
  const source = readFileSync(
    new URL("./fixtures/unittest/test_payment_provider.py", import.meta.url),
    "utf8",
  );

  const cwd = repository(t, { "src/app.py": "VERSION = 1" });
  const added = capture(cwd, { [PATH]: source });
  const tests = added.head.tests;
  assert.deepEqual(
    tests.map((fact) => fact.setup),
    [
      [
        'scenario "provider-cardpay"',
        'fake receipt "paid by wallet at the corner shop"',
        "env SHOP_E2E_PAYMENT_TARGET=sandbox",
        "env SHOP_E2E_CARDPAY_RECEIPT=paid by cardpay at the corner shop",
        "settings expressCheckoutEnabled=<true/>",
        "settings paymentProvider=cardpay",
      ],
      [
        'scenario "provider-wallet"',
        'fake receipt "paid by wallet at the corner shop"',
        "env SHOP_E2E_PAYMENT_TARGET=sandbox",
        "env SHOP_E2E_CARDPAY_RECEIPT=paid by cardpay at the corner shop",
        "settings expressCheckoutEnabled=<true/>",
      ],
      [
        'scenario "provider-unavailable"',
        'fake receipt "paid by wallet at the corner shop"',
        "env SHOP_E2E_PAYMENT_TARGET=sandbox",
        "settings expressCheckoutEnabled=<true/>",
        "settings paymentProvider=cardpay",
      ],
    ],
  );
  assert.deepEqual(
    tests.map((fact) => fact.expectations),
    [
      [
        'state reaches "paying"',
        'log shows "cardpay provider ready"',
        'log shows "payment taken"',
        'field text equals "paid by cardpay at the corner shop"',
        'log text includes "checkout provider=cardpay fallback=none"',
      ],
      [
        'state reaches "paying"',
        'log shows "payment taken"',
        'field text equals "paid by wallet at the corner shop"',
        'log text includes "checkout provider=wallet fallback=none"',
        'log text does not include "provider=cardpay"',
      ],
      [
        'state reaches "paying"',
        'log shows "payment taken"',
        'field text equals "paid by wallet at the corner shop"',
        'log text includes "checkout provider=wallet fallback=not-ready"',
      ],
    ],
  );

  const lines = renderReport(
    createBehaviourReport(added, reviewDeterministically(added)),
  )
    .split("\n")
    .filter((line) => line.startsWith("- **Given**"));

  assert.deepEqual(lines, [
    '- **Given** the app is set up by `scenario "provider-cardpay"` and `fake receipt "paid by wallet at the corner shop"` and `env SHOP_E2E_PAYMENT_TARGET=sandbox` and `env SHOP_E2E_CARDPAY_RECEIPT=paid by cardpay at the corner shop` and `settings expressCheckoutEnabled=<true/>` and `settings paymentProvider=cardpay`, **when** choosing cardpay in settings charges through cardpay, **then** state reaches "paying" and log shows "cardpay provider ready" and log shows "payment taken" and field text equals "paid by cardpay at the corner shop" and log text includes "checkout provider=cardpay fallback=none".',
    '- **Given** the app is set up by `scenario "provider-wallet"` and `fake receipt "paid by wallet at the corner shop"` and `env SHOP_E2E_PAYMENT_TARGET=sandbox` and `env SHOP_E2E_CARDPAY_RECEIPT=paid by cardpay at the corner shop` and `settings expressCheckoutEnabled=<true/>`, **when** plain wallet checkout skips cardpay, **then** state reaches "paying" and log shows "payment taken" and field text equals "paid by wallet at the corner shop" and log text includes "checkout provider=wallet fallback=none" and log text does not include "provider=cardpay".',
    '- **Given** the app is set up by `scenario "provider-unavailable"` and `fake receipt "paid by wallet at the corner shop"` and `env SHOP_E2E_PAYMENT_TARGET=sandbox` and `settings expressCheckoutEnabled=<true/>` and `settings paymentProvider=cardpay`, **when** cardpay outage hands payment to wallet, **then** state reaches "paying" and log shows "payment taken" and field text equals "paid by wallet at the corner shop" and log text includes "checkout provider=wallet fallback=not-ready".',
  ]);
});

test("real platform guards disappear and comprehension assertion sides remain separate", (t) => {
  const source = readFileSync(
    new URL("./fixtures/unittest/test_receipt_printer.py", import.meta.url),
    "utf8",
  );

  const cwd = repository(t, { "src/app.py": "VERSION = 1" });
  const added = capture(cwd, { [PATH]: source });

  const progress = added.head.tests.find(
    (fact) => fact.title === "printer reports line progress in order",
  )!;

  assert.ok(
    progress.expectations.includes(
      '`[(p["item"], p["from"], p["to"]) for p in printed]` equals `expected`',
    ),
  );
  assert.ok(
    progress.expectations.includes(
      "`[p[key] for p in printed]` equals `sorted(p[key] for p in printed)`",
    ),
  );

  const stream = added.head.tests.find(
    (fact) => fact.title === "real streaming print and instant cancel",
  )!;

  assert.equal(stream.expectations[0], 'log shows "stage=order_done"');
  assert.ok(
    stream.expectations.every((phrase) => !phrase.includes("platform.machine")),
  );

  const record = renderReport(
    createBehaviourReport(added, reviewDeterministically(added)),
  );

  const printerLines = record
    .split("\n")
    .filter(
      (line) =>
        line.startsWith("- **Given**") &&
        (line.includes("line progress in order") ||
          line.includes("real streaming print")),
    );

  // Regenerate with BEHAVIORPROOF_UPDATE_RECORDS=1 pnpm exec vitest run test/capture-unittest.test.ts.
  if (process.env.BEHAVIORPROOF_UPDATE_RECORDS === "1")
    writeFileSync(
      new URL("./fixtures/unittest/printer-record-lines.md", import.meta.url),
      `${printerLines.join("\n")}\n`,
    );

  assert.deepEqual(
    printerLines,
    readFileSync(
      new URL("./fixtures/unittest/printer-record-lines.md", import.meta.url),
      "utf8",
    )
      .trimEnd()
      .split("\n"),
  );
});

test("literal conditions select if and elif paths while unknown conditions keep may", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(`        self.check(True, 2, "", True)
    def check(self, enabled, count, empty, alias):
        if alias and (count == 2 or empty):
            app.wait_for_log("chosen")
        elif count != 0:
            app.wait_for_log("excluded elif")
        else:
            app.wait_for_log("excluded else")
        if not enabled:
            app.wait_for_log("excluded if")
        elif empty is None:
            app.wait_for_log("excluded identity")
        elif count != 1:
            app.wait_for_log("chosen elif")
        else:
            app.wait_for_log("excluded final")
        if empty:
            app.wait_for_log("excluded empty")
        else: app.wait_for_log("chosen else")
        if dynamic:
            self.assertNotIn(x, app.log_text())
        elif True:
            app.wait_for_log("possible elif")
        else:
            app.wait_for_log("excluded remainder")
        if count > 0:
            app.wait_for_log("unsupported comparison")`),
  });

  assert.deepEqual(captureSuite({ cwd, ref: "HEAD" }).tests[0]?.expectations, [
    'log shows "chosen"',
    'log shows "chosen elif"',
    'log shows "chosen else"',
    "may check that log text does not include `x`",
    'log may show "possible elif"',
    'log may show "unsupported comparison"',
  ]);
});

test("real history loops pin negative checks on the main path and quote the loop name", (t) => {
  const source = readFileSync(
    new URL("./fixtures/unittest/test_order_history.py", import.meta.url),
    "utf8",
  );

  const cwd = repository(t, { "src/app.py": "VERSION = 1" });
  const added = capture(cwd, { [PATH]: source });
  assert.ok(
    added.head.tests[0]?.expectations.includes(
      'log text does not include "Visa"',
    ),
  );

  const record = renderReport(
    createBehaviourReport(added, reviewDeterministically(added)),
  );

  assert.equal(
    record.split("\n").find((line) => line.startsWith("- **Given**")),
    '- **Given** the app is set up by `scenario "history-reorder"`, **when** reorder from a recent order fills the next basket, **then** saved list reaches `[SAVED]` and field text equals `FIXED_BASKET` and log shows "order history reorder: learned" and log text does not include "Visa" and log text does not include "4242" and log text does not include "expiry" and log text does not include "CVC" and log text does not include "billing" and `(app.home / "Library/Application Support/ShopApp/favourites.json").read_text()` does not include "Visa" and `(app.home / "Library/Application Support/ShopApp/favourites.json").read_text()` does not include "CVC".',
  );
});

test("long native Was and Now lines keep engine differences after 400 characters", (t) => {
  const source = readFileSync(
    new URL("./fixtures/unittest/test_payment_provider.py", import.meta.url),
    "utf8",
  );

  const cwd = repository(t, { [PATH]: source });

  const changed = capture(cwd, {
    [PATH]: source.replace(
      '"checkout provider=wallet fallback=none"',
      '"checkout provider=wallet fallback=changed"',
    ),
  });

  const lines = renderReport(
    createBehaviourReport(changed, reviewDeterministically(changed)),
  )
    .split("\n")
    .filter((line) => /\*\*(?:Was|Now):\*\*/.test(line));

  const beginning =
    'Given the app is set up by `scenario "provider-wallet"` and `fake receipt "paid by wallet at the corner shop"` and `env SHOP_E2E_PAYMENT_TARGET=sandbox` and `env SHOP_E2E_CARDPAY_RECEIPT=paid by cardpay at the corner shop` and `settings expressCheckoutEnabled=<true/>`, when plain wallet checkout skips cardpay, then state reaches "paying" and log shows "payment taken" and field text equals "paid by wallet at the corner shop" and log text includes ';

  assert.deepEqual(lines, [
    `  - **Was:** ${beginning}"checkout provider=wallet fallback=none" and log text does not include "provider=cardpay". _(no accepted wording; read from the base test)_`,
    `  - **Now:** ${beginning}"checkout provider=wallet fallback=changed" and log text does not include "provider=cardpay".`,
  ]);
});

test("uncertain native bindings cannot make later branches certain and loops rebind their names", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(`        enabled = False
        if unknown:
            enabled = True
        if enabled:
            app.wait_for_log("possibly enabled")
        else:
            app.wait_for_log("possibly disabled")
        word = "old value"
        for word in words:
            self.assertNotIn(word, app.log_text())
        if unknown:
            for item in things:
                self.assertNotIn(item, app.log_text())
        for item in ():
            app.wait_for_state("loop body")
        if False:
            for item in things:
                app.wait_for_log("excluded loop")
        if True:
            if False:
                app.wait_for_log("excluded nested")
            else:
                app.wait_for_log("chosen nested")`),
  });

  assert.deepEqual(captureSuite({ cwd, ref: "HEAD" }).tests[0]?.expectations, [
    'log may show "possibly enabled"',
    'log may show "possibly disabled"',
    "log text does not include `word`",
    "may check that log text does not include `item`",
    'log shows "chosen nested"',
  ]);
});

test("native literal comparisons use Python equality and singleton identity", (t) => {
  const cases = [
    ["True is True", true],
    ["False is None", false],
    ["None is None", true],
    ['"apple" == "apple"', true],
    ['"apple" != "pear"', true],
    ["True == 1", true],
    ["False == 0", true],
    ["True is 1", false],
    ['"1" == 1', false],
    ["not (False or None)", true],
    ["0", false],
    ["2", true],
    ['""', false],
    ['"False"', true],
    ["True or unknown", undefined],
    ["False and unknown", undefined],
    ["app.ready()", undefined],
    ["1 < 2", undefined],
  ] as const;

  const source = simple(
    cases
      .map(
        ([expression], index) =>
          `        if ${expression}:\n            app.wait_for_log("case ${index}")`,
      )
      .join("\n"),
  );

  const cwd = repository(t, { [PATH]: source });

  assert.deepEqual(
    captureSuite({ cwd, ref: "HEAD" }).tests[0]?.expectations,
    cases.flatMap(([, result], index) =>
      result === false
        ? []
        : [
            `log ${result === undefined ? "may show" : "shows"} "case ${index}"`,
          ],
    ),
  );
});

test("native decisions never trust locals, mutated parameters, spreads or caller scope", (t) => {
  const mutations = [
    "x = 0; x += 1",
    "x = []; x.append(1)",
    "x = False; x, b = f()",
    "x = False\n        with f() as x: pass",
    "x = True\n        for i in xs: x = False",
    "x += 1",
    "x, b = f()",
    "b = x = False",
    "with f() as x: pass",
    "(x := False)",
    "x: bool = False",
    "for x in xs: pass",
    "try: pass\n        except Error as x: pass",
    "del x",
    "def nested():\n            global x",
    "def nested():\n            nonlocal x",
    "x.append(1)",
    "x[0] = 1",
    "def nested():\n            x = False",
  ];

  const source = `import unittest
class ReadingTests(unittest.TestCase):
${mutations.map((mutation, i) => `    def test_${i}(self):\n        self.check_${i}(False)\n    def check_${i}(self, x):\n        ${mutation}\n        if x:\n            app.wait_for_log("yes ${i}")\n        else:\n            app.wait_for_log("no ${i}")\n        self.assertEqual(x, 1)`).join("\n")}
    def test_spreads(self):
        self.varargs(1, 2)
        self.check(**{"flag": True})
        self.check(*xs, False)
        module(self, False, True)
        outer(False)
        if b"a" == "a": app.wait_for_log("bytes")
    def varargs(self, a, *rest, flag=False):
        if flag: app.wait_for_log("varargs yes")
        else: app.wait_for_log("varargs no")
    def check(self, flag):
        if flag: app.wait_for_log("spread yes")
        else: app.wait_for_log("spread no")
def module(self, x=True, y=False):
    if x: app.wait_for_log("module wrong")
    if y: app.wait_for_log("module right")
x = True
def inner():
    if x: app.wait_for_log("closure")
def outer(x=False):
    inner()
`;

  const cwd = repository(t, { [PATH]: source });
  const suite = captureSuite({ cwd, ref: "HEAD" });

  for (const [i, fact] of suite.tests.slice(0, mutations.length).entries()) {
    assert.deepEqual(
      fact.expectations,
      [`log may show "yes ${i}"`, `log may show "no ${i}"`, "`x` equals 1"],
      mutations[i],
    );
  }

  assert.deepEqual(suite.tests.at(-1)?.expectations, [
    'log may show "varargs yes"',
    'log may show "varargs no"',
    'log may show "spread yes"',
    'log may show "spread no"',
    'log shows "module right"',
    'log may show "closure"',
    'log may show "bytes"',
  ]);
});

test("native guards keep only reachable proof and mark uncertain exits honestly", (t) => {
  const cases = [
    ["if True: return", [], false],
    ["return", [], false],
    ['if True: self.skipTest("x")', [], true],
    ["self.h(True)", ['log shows "after"'], false],
    [
      "if unknown:\n            self.assertTrue(unknown)\n            return",
      ['log shows "after"'],
      false,
    ],
    [
      'if unknown:\n            self.assertEqual(app.field_text(), "guard")\n            return',
      ['field text may equal "guard"', 'log may show "after"'],
      false,
    ],
    [
      'if sys.platform == "darwin":\n            self.assertTrue(app.ready())\n            return\n        self.skipTest("other")',
      ["ready may be true"],
      false,
    ],
    [
      "if unknown: return self.check_fast()",
      ['log may show "fast"', 'log may show "after"'],
      false,
    ],
    [
      "if unknown:\n            app.tap()\n            return",
      ['log may show "after"'],
      false,
    ],
    [
      'match choice:\n            case 1: app.wait_for_log("arm")\n            case _: app.wait_for_log("other")',
      ['log may show "arm"', 'log may show "other"', 'log shows "after"'],
      false,
    ],
    ['for i in []: app.wait_for_log("empty")', ['log shows "after"'], false],
    ['f = lambda: app.wait_for_log("lambda")', ['log shows "after"'], false],
    [
      "check_fast = app.check()\n        check_fast()",
      ['log shows "after"'],
      false,
    ],
  ] as const;

  const cwd = repository(t, {
    [PATH]: `import unittest\nclass ReadingTests(unittest.TestCase):\n${cases.map(([body], i) => `    def test_${i}(self):\n        ${body}\n        app.wait_for_log("after")`).join("\n")}\n    def h(self, quick):\n        if quick: return\n        app.wait_for_log("dead helper")\n    def check_fast(self):\n        app.wait_for_log("fast")\ndef check_fast():\n    app.wait_for_log("shadowed")\n`,
  });

  const tests = captureSuite({ cwd, ref: "HEAD" }).tests;

  for (const [i, [, expected, skipped]] of cases.entries()) {
    assert.deepEqual(tests[i]?.expectations, expected, String(i));
    assert.equal(Boolean(tests[i]?.skipped), skipped, String(i));
  }
});

test("native setup in possible branches says may and parenthesised contexts keep the scenario", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(`        if unknown:
            with (tempfile.TemporaryDirectory() as directory, Scenario("words", settings_overrides={"paymentService": "express"}) as scenario,):
                app = scenario.app
                app.tap()
                app.wait_for_log("ready")`),
  });

  assert.deepEqual(captureSuite({ cwd, ref: "HEAD" }).tests[0]?.setup, [
    'may scenario "words"',
    "may settings paymentService=express",
  ]);
});

test("native unresolved mixins and deep helpers leave unread notes without hiding changes", (t) => {
  const source = `import unittest\nclass ReadingTests(ImportedMixin, unittest.TestCase):\n    def test_deep(self): self.one()\n${["one", "two", "three", "four", "five", "six"].map((name, i, names) => `    def ${name}(self): ${names[i + 1] ? `self.${names[i + 1]}()` : "self.assertTrue(app.ready())"}`).join("\n")}\n`;
  const cwd = repository(t, { [PATH]: source });
  const suite = captureSuite({ cwd, ref: "HEAD" });
  assert.equal(suite.tests.length, 1);
  assert.ok(
    suite.unparsed?.some((entry) => /ImportedMixin/.test(entry.reason)),
  );
  assert.ok(
    suite.unparsed?.some((entry) =>
      /helper.*(?:depth|steps)/.test(entry.reason),
    ),
  );

  const changed = capture(cwd, {
    [PATH]: source.replace("self.assertTrue(app.ready())", "pass"),
  });

  assert.equal(
    changed.testChanges.filter((item) => item.status === "modified").length,
    2,
  );
});

test("native loader excludes deleted, nested, conditional and property tests and names load_tests", (t) => {
  const cwd = repository(t, {
    [PATH]: `import unittest
class Deleted(unittest.TestCase):
    def test_gone(self): app.tap()
del Deleted
class Container:
    class Nested(unittest.TestCase):
        def test_nested(self): app.tap()
class Actual(unittest.TestCase):
    if False:
        def test_false(self): app.tap()
    @property
    def test_property(self): app.tap()
    def test_real(self): app.tap()
if __name__ == "__main__":
    class MainOnly(unittest.TestCase):
        def test_main(self): app.tap()
def load_tests(loader, tests, pattern): return tests
`,
  });

  const suite = captureSuite({ cwd, ref: "HEAD" });
  assert.deepEqual(
    suite.tests.map((fact) => fact.title),
    ["real"],
  );
  assert.equal(
    suite.unparsed?.filter((entry) => /load_tests/.test(entry.reason)).length,
    1,
  );
});

test("native bare assertions, fail, super and literal loops keep every outcome", (t) => {
  const cwd = repository(t, {
    [PATH]: `import unittest
class Base(unittest.TestCase):
    def helper(self): assert app.ready()
class Child(Base):
    def test_outcomes(self):
        super().helper()
        for word in ("Coupon", "voucher"):
            self.assertNotIn(word, app.log_text())
        self.fail("broken")
`,
  });

  assert.deepEqual(captureSuite({ cwd, ref: "HEAD" }).tests[0]?.expectations, [
    "ready is true",
    'log text does not include "Coupon"',
    'log text does not include "voucher"',
    'never reaches the failure "broken"',
  ]);
});

test("native pathological files and inherited test explosions cannot abort other capture", (t) => {
  const sources = [
    simple(`        if ${"not ".repeat(20_000)}x: app.tap()`),
    simple(`        if ${"(".repeat(20_000)}x${")".repeat(20_000)}: app.tap()`),
    simple(`        ${"f(".repeat(15_000)}x${")".repeat(15_000)}`),
    `import unittest\n${Array.from({ length: 1_000 }, (_, i) => `class A${i}(${i ? `A${i - 1}` : "unittest.TestCase"}):\n    def test_${i}(self): app.wait_for_log("${i}")`).join("\n")}\n`,
  ];

  for (const [i, source] of sources.entries()) {
    const file = `tests/e2e/test_bad_${i}.py`;

    const cwd = repository(t, {
      [file]: source,
      [PATH]: simple('        app.wait_for_log("good")'),
    });

    // Each file must stop at a read bound before the costly work. Here that
    // takes under 100 ms of CPU time; with the statement bound lifted,
    // the nested calls take seconds. The bound leaves room for a slower CI CPU,
    // and CPU time leaves out git and other processes on a busy machine.
    const { result: suite, ms } = cpuTime(() =>
      captureSuite({ cwd, ref: "HEAD" }, { ...CAPTURE_LIMITS, items: 100 }),
    );

    const measured = `${file} took ${ms.toFixed(0)} ms of CPU time; bound 1,000 ms`;

    process.stdout.write(`${measured}\n`);
    assert.ok(ms < 1_000, measured);
    assert.deepEqual(
      suite.tests.map((fact) => fact.path),
      [PATH],
    );
    assert.equal(
      suite.unparsed?.filter((entry) => entry.path === file).length,
      1,
    );
  }
});

test("native context layout alone keeps the record formatting-only", (t) => {
  const source =
    simple(`        with tempfile.TemporaryDirectory() as directory, Scenario("words") as scenario:
            app = scenario.app
            app.tap()
            self.assertTrue(app.ready())`);

  const cwd = repository(t, { [PATH]: source });

  const changed = capture(cwd, {
    [PATH]: source.replace(
      'with tempfile.TemporaryDirectory() as directory, Scenario("words") as scenario:',
      'with (\n            tempfile.TemporaryDirectory() as directory,\n            Scenario("words") as scenario,\n        ):',
    ),
  });

  const record = renderReport(
    createBehaviourReport(changed, reviewDeterministically(changed)),
  );

  assert.match(record, /[Ff]ormatting.only/);
  assert.deepEqual(changed.head.tests[0]?.setup, ['scenario "words"']);
});

test("native behaviour key collisions name both tests and cannot be accepted", (t) => {
  const cwd = repository(t, { "src/app.py": "VERSION = 1" });

  // These distinct IDs reproduce a collision in the eight-digit key.
  const added = capture(cwd, {
    [PATH]: `import unittest\nclass ReadingTests(unittest.TestCase):\n    def test_12470(self):\n        """reads text"""\n        app.tap()\n        self.assertTrue(app.ready())\n    def test_101454(self):\n        """reads text"""\n        app.tap()\n        self.assertTrue(app.ready())\n`,
  });

  const report = createBehaviourReport(added, reviewDeterministically(added));
  assert.equal(report.hardFailure, true);
  assert.match(report.hardFailureReasons.join("\n"), /test_12470.*test_101454/);
  assert.match(
    report.hardFailureReasons.join("\n"),
    /(?:distinct|different|unique).*title/,
  );
  assert.doesNotMatch(
    report.hardFailureReasons.join("\n"),
    /Assessment contains duplicate/,
  );
});

test("long native unpinned, code-reach and unstated lines keep their final outcome", (t) => {
  const source = readFileSync(
    new URL("./fixtures/unittest/test_payment_provider.py", import.meta.url),
    "utf8",
  );

  const cwd = repository(t, { "src/app.py": "VERSION = 1" });
  const added = capture(cwd, { [PATH]: source });
  const report = createBehaviourReport(added, reviewDeterministically(added));
  const statement = report.changeRecords[1]?.now?.statement;
  assert.ok(statement);

  const tests = [
    { path: PATH, line: 4, title: "plain wallet checkout skips cardpay" },
  ];

  report.code = {
    changes: [{ path: "src/app.py", status: "modified" }],
    reach: [],
    unmapped: [],
    unknownKeys: [],
    behaviours: [
      {
        key: "apple",
        feature: "Engine",
        statement,
        paths: ["src/app.py"],
        tests,
      },
    ],
  };

  report.spec = compareSpec(
    [
      {
        key: "other",
        feature: "Other",
        given: "a request",
        when: "it is read",
        then: ["a reply appears"],
        path: ".behaviorproof/specs/other.md",
        line: 1,
      },
    ],
    [],
    [{ key: "apple", feature: "Engine", statement, complete: true, tests }],
  );

  const unstated = renderReport(report)
    .split("no spec entry states it")[0]!
    .split("\n")
    .at(-2);

  assert.ok(unstated?.includes('log text does not include "provider=cardpay"'));

  const codeLine = renderReport(report)
    .split("\n")
    .filter(
      (line) =>
        line.startsWith("- **Given**") && line.includes("provider-wallet"),
    )
    .at(-1);

  assert.ok(codeLine?.includes('log text does not include "provider=cardpay"'));

  for (const record of report.changeRecords) {
    if (record.status !== "added") continue;
    record.status = "deleted";

    if (record.now)
      record.was = { statement: record.now.statement, source: "base-test" };
    delete record.now;
  }

  const removed = renderReport(report);
  assert.match(
    removed,
    /\*\*given\*\*[^\n]*log text does not include "provider=cardpay"/,
  );
});

test("native module scanning has a per-file token budget", (t) => {
  const cwd = repository(t, {
    [PATH]:
      "import unittest\n" +
      "x = 1\n".repeat(30_000) +
      simple("        app.tap()"),
    "tests/e2e/test_good.py": simple('        app.wait_for_log("good")'),
  });

  const suite = captureSuite({ cwd, ref: "HEAD" });
  assert.deepEqual(
    suite.tests.map((fact) => fact.path),
    ["tests/e2e/test_good.py"],
  );
  assert.match(
    suite.unparsed?.find((entry) => entry.path === PATH)?.reason ?? "",
    /per-file.*read bound/,
  );
});

test("native tuple loop targets and chained receiver calls invalidate parameter decisions", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(`        self.h(False)
    def h(self, x):
        for a, x in pairs: pass
        if x: app.wait_for_log("tuple")
        x.child.mutate()
        if x: app.wait_for_log("receiver")`),
  });

  assert.deepEqual(captureSuite({ cwd, ref: "HEAD" }).tests[0]?.expectations, [
    'log may show "tuple"',
    'log may show "receiver"',
  ]);
});

test("native conditions leave unsupported string escapes and tuple context bindings undecided", (t) => {
  const cwd = repository(t, {
    [PATH]:
      simple(String.raw`        if "\a" == "\x07": app.wait_for_log("bell")
        self.check("\a", False)
    def check(self, text, flag):
        with f() as (a, flag): pass
        if text == "\x07": app.wait_for_log("helper bell")
        if flag: app.wait_for_log("context")`),
  });

  assert.deepEqual(captureSuite({ cwd, ref: "HEAD" }).tests[0]?.expectations, [
    'log may show "bell"',
    'log may show "helper bell"',
    'log may show "context"',
  ]);
});

test("native mutable helper literals stay undecided when an alias can change them", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(`        self.check([])
    def check(self, items):
        alias = items
        alias.append(1)
        if items: app.wait_for_log("filled")
        else: app.wait_for_log("empty")
        self.assertTrue(items)`),
  });

  assert.deepEqual(captureSuite({ cwd, ref: "HEAD" }).tests[0]?.expectations, [
    'log may show "filled"',
    'log may show "empty"',
    "`items` is true",
  ]);
});

test("native actions followed through an exit guard make the later path possible", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(`        if unknown:
            self.act()
            return
        app.wait_for_log("after")
    def act(self):
        app.tap()`),
  });

  const fact = captureSuite({ cwd, ref: "HEAD" }).tests[0];
  assert.deepEqual(fact?.steps, ["may tap"]);
  assert.deepEqual(fact?.expectations, ['log may show "after"']);
});

test("native literal loop values cannot outlive a write in the loop body", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(`        for word in ("Coupon", "voucher"):
            word += "!"
            self.assertNotIn(word, app.log_text())`),
  });

  assert.deepEqual(captureSuite({ cwd, ref: "HEAD" }).tests[0]?.expectations, [
    "log text does not include `word`",
  ]);
});

test("native helper skips after a possible return remain conditional", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(`        if unknown: return
        self.skip_helper()
    def skip_helper(self):
        self.skipTest("other")`),
  });

  assert.equal(captureSuite({ cwd, ref: "HEAD" }).tests[0]?.skipped, undefined);
});

test("native expected exceptions retain steps without claiming success inside the context", (t) => {
  const cwd = repository(t, {
    [PATH]:
      simple(`        with self.assertRaisesRegex(AssertionError, "did not settle within 1s"):
            self.app.wait_for_quiet_log(settle_seconds=0.1, timeout=1)
            self.app.tap()
            self.assertTrue(self.app.ready())
        with self.assertRaises(TimeoutError): self.app.wait_for_state("ready")
        self.assertRaises(TimeoutError, self.app.wait_for_state, "ready")
        with self.assertLogs("app"):
            self.app.tap()
            self.app.wait_for_state("logged")
        self.app.wait_for_state("after")`),
  });

  const [fact] = captureSuite({ cwd, ref: "HEAD" }).tests;
  assert.deepEqual(fact?.expectations, [
    'raises `AssertionError` matching "did not settle within 1s"',
    "raises `TimeoutError`",
    "logs assertion holds",
    'state reaches "after"',
  ]);
  assert.ok(
    fact?.steps.some((step) => /wait.*quiet log.*settle_seconds/.test(step)),
  );
  assert.ok(fact?.steps.some((step) => /wait.*state.*ready/.test(step)));
  assert.ok(fact?.steps.includes("tap"));
  assert.deepEqual(fact?.assertions, [
    "assertRaisesRegex",
    "assertRaises",
    "assertLogs",
    "wait_for_state",
  ]);
});

test("native keyword waits describe waiting and failure assertions describe an unreachable failure", (t) => {
  const cwd = repository(t, {
    [PATH]:
      simple(`        self.app.wait_for_quiet_log(settle_seconds=0.1, timeout=1)
        self.app.wait_for_state(timeout=2)
        self.app.wait_for_state("ready", timeout=2)
        self.fail("broken")
        if unknown: self.fail("guarded")`),
  });

  const [fact] = captureSuite({ cwd, ref: "HEAD" }).tests;
  assert.deepEqual(fact?.steps, [
    "waits for quiet log `settle_seconds = 0.1, timeout = 1`",
    "waits for state `timeout = 2`",
  ]);
  assert.deepEqual(fact?.expectations, [
    'state reaches "ready"',
    'never reaches the failure "broken"',
    'never reaches the failure "guarded"',
  ]);
});

test("native loop exits make later loop proof and returning loop tails possible", (t) => {
  const bodies = [
    'for i in items:\n            if ready(): continue\n            self.app.wait_for_state("body")',
    "for i in (1, 2):\n            if ready(): break\n            self.assertEqual(self.app.state(), i)",
    'for i in items:\n            if ready(): return\n            self.app.wait_for_state("body")',
  ];

  const cwd = repository(t, {
    [PATH]: `import unittest\nclass ReadingTests(unittest.TestCase):\n${bodies.map((body, i) => `    def test_${i}(self):\n        ${body}\n        self.app.wait_for_state("after")`).join("\n")}\n`,
  });

  const facts = captureSuite({ cwd, ref: "HEAD" }).tests;
  assert.deepEqual(
    facts.map((fact) => fact.expectations),
    [
      ['state may reach "body"', 'state reaches "after"'],
      ["state may equal `i`", 'state reaches "after"'],
      ['state may reach "body"', 'state may reach "after"'],
    ],
  );
});

test("native skip decorators distinguish conditional skips and expected failures", (t) => {
  const decorators = [
    '@skipIf(unknown, "x")',
    '@skipUnless(unknown, "x")',
    '@skipIf(True, "x")',
    '@skipIf(False, "x")',
    '@skipUnless(True, "x")',
    '@skipUnless(False, "x")',
    "@expectedFailure",
  ];

  const cwd = repository(t, {
    [PATH]: `import unittest\nfrom unittest import skipIf, skipUnless, expectedFailure\nclass ReadingTests(unittest.TestCase):\n${decorators.map((decorator, i) => `    ${decorator}\n    def test_${i}(self):\n        self.app.tap()\n        self.assertTrue(self.app.ready())`).join("\n")}\n`,
  });

  const suite = captureSuite({ cwd, ref: "HEAD" });
  assert.deepEqual(
    suite.tests.map((fact) => Boolean(fact.skipped)),
    [false, false, true, false, false, true, false],
  );
  assert.deepEqual(suite.tests[0]?.expectations, ["ready may be true"]);
  assert.deepEqual(suite.tests[1]?.steps, ["may tap"]);
  assert.deepEqual(suite.tests[6]?.expectations, []);
  assert.deepEqual(suite.tests[6]?.assertions, []);
  assert.ok(
    suite.unparsed?.some((entry) =>
      /expected to fail, so its outcomes are not counted/.test(entry.reason),
    ),
  );
});

test("native undecided return guards leave a main path only for skips or repeated conditions", (t) => {
  const guards = [
    "if unknown: return",
    "if unknown: self.skipTest('x')",
    "if unknown: self.assertTrue(unknown); return",
    "if unknown: self.assertTrue(unknown); self.assertTrue(self.app.ready()); return",
    "self.q()",
  ];

  const cwd = repository(t, {
    [PATH]: `import unittest\nclass ReadingTests(unittest.TestCase):\n${guards.map((guard, i) => `    def test_${i}(self):\n        ${guard}\n        self.assertEqual(1, 2)`).join("\n")}\n    def q(self, quick=True):\n        if quick: return\n        self.assertEqual(1, 2)\n`,
  });

  const facts = captureSuite({ cwd, ref: "HEAD" }).tests;
  assert.deepEqual(
    facts.map((fact) => fact.expectations),
    [
      ["1 may equal 2"],
      ["1 equals 2"],
      ["1 equals 2"],
      ["ready may be true", "1 may equal 2"],
      ["1 may equal 2", "1 equals 2"],
    ],
  );
});

test("native saved reads expire after actions and never compare a phrase with itself", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(`        before = self.app.state()
        self.assertNotEqual(self.app.state(), before)
        self.assertEqual(before, "idle")
        self.app.tap()
        self.assertNotEqual(self.app.state(), before)
        self.assertEqual(before, "idle")
        fresh = self.app.state()
        self.check()
        self.assertEqual(fresh, "ready")
    def check(self): self.app.tap()`),
  });

  assert.deepEqual(captureSuite({ cwd, ref: "HEAD" }).tests[0]?.expectations, [
    "state does not equal `before`",
    'state equals "idle"',
    '`before` equals "idle"',
    '`fresh` equals "ready"',
  ]);
});

test("native dictionary mutations invalidate scenario key claims", (t) => {
  const mutations = [
    'env.pop("A")',
    'del env["A"]',
    "env.update(other)",
    "env.clear()",
    'env.setdefault("B", "two")',
  ];

  const cwd = repository(t, {
    [PATH]: `import unittest\nclass ReadingTests(unittest.TestCase):\n${mutations.map((mutation, i) => `    def test_${i}(self):\n        env = {"A": "one"}\n        ${mutation}\n        with Scenario("read", env_overrides=env) as scenario:\n            app = scenario.app\n            app.tap()`).join("\n")}\n`,
  });

  for (const fact of captureSuite({ cwd, ref: "HEAD" }).tests)
    assert.deepEqual(fact.setup, ['scenario "read"', "env overrides `env`"]);
});

test("native bare helper names skip class scope and lambda bodies alone are deferred", (t) => {
  const cwd = repository(t, {
    [PATH]:
      simple(`        wait_ready(self.app)
        self.assertTrue(poll(lambda: self.app.wait_for_state("never")))
        self.app.wait_until(lambda: self.app.wait_for_state("also never"))
        ignored = lambda: self.app.tap()
    def wait_ready(self, app): app.wait_for_state("method")`) +
      '\ndef wait_ready(app): app.wait_for_state("module")\n',
  });

  const [fact] = captureSuite({ cwd, ref: "HEAD" }).tests;
  assert.deepEqual(fact?.expectations, [
    'state reaches "module"',
    '`poll(lambda: self.app.wait_for_state("never"))` is true',
  ]);
  assert.deepEqual(fact?.steps, ["wait until"]);
});

test("native conditional declarations leave named unread entries and imported TestCase bases stay unresolved", (t) => {
  const cwd = repository(t, {
    [PATH]: `import unittest
from shared import SharedTestCase
if unknown:
    class Maybe(unittest.TestCase):
        def test_maybe(self): pass
else:
    class Other(unittest.TestCase):
        def test_other(self): pass
try:
    class Tried(unittest.TestCase):
        def test_tried(self): pass
except Exception: pass
if False:
    class Never(unittest.TestCase):
        def test_never(self): pass
class ReadingTests(unittest.TestCase):
    if unknown:
        def test_conditional(self): pass
    try:
        def test_try(self): pass
    except Exception:
        def test_except(self): pass
    if False:
        def test_false(self): pass
class W(SharedTestCase):
    def test_own(self): self.assertTrue(True)
`,
  });

  const suite = captureSuite({ cwd, ref: "HEAD" });
  assert.deepEqual(
    suite.tests.map((fact) => fact.title),
    ["own"],
  );
  const unread = suite.unparsed?.map((entry) => entry.reason).join("\n") ?? "";

  for (const name of [
    "Maybe",
    "Other",
    "Tried",
    "test_conditional",
    "test_try",
    "test_except",
  ])
    assert.ok(unread.includes(name), name);
  assert.doesNotMatch(unread, /Never|test_false/);
  assert.match(unread, /SharedTestCase.*inherited tests cannot be read/);
});

test("native Python support edits remain visible beside test edits", (t) => {
  for (const change of [
    'EXPECTED = "new"',
    '@patch("driver", return_value="new")',
  ]) {
    const original =
      `EXPECTED = "old"\n` +
      simple("        self.assertEqual(self.app.state(), EXPECTED)").replace(
        "    def test_",
        '    @patch("driver", return_value="old")\n    def test_',
      );

    const cwd = repository(t, { [PATH]: original });

    const head = (
      change.startsWith("@")
        ? original.replace('@patch("driver", return_value="old")', change)
        : original.replace('EXPECTED = "old"', change)
    ).replace("self.app.state()", "self.app.text()");

    const result = capture(cwd, { [PATH]: head });
    assert.ok(
      result.testChanges.some((entry) => entry.testId === `file:${PATH}`),
      change,
    );
    assert.ok(
      result.testChanges.some((entry) => !entry.testId?.startsWith("file:")),
      change,
    );
  }
});

test("native prototype names cannot crash capture or invent helper ownership", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(`        self.app.constructor()
        self.app.__proto__()
        self.app.toString()
        self.app.hasOwnProperty()
        self.assertTrue(True)`),
  });

  const suite = parseCaptureArtifact(
    capture(cwd, {
      [PATH]: simple("        self.app.tap()\n        self.assertTrue(True)"),
    }),
  );

  assert.deepEqual(suite.base.tests[0]?.steps, [
    "constructor",
    "proto",
    "to string",
    "has own property",
  ]);
  assert.equal(suite.base.tests[0]?.stepHelpers, undefined);
});

// The per-file read bound stops a file after a fixed amount of helper work,
// so few of its tests are read before the rest are refused. Counting those
// tests measures the work without a clock: here at most 8 are read. With the
// bound 64 times looser, 620 are, and capture takes seconds.
test("native file expansion budgets read at most 32 tests of a file with distinct bindings, cached helpers or nested literal loops", (t) => {
  const fixtures = [
    `import unittest\nclass ReadingTests(unittest.TestCase):\n${Array.from({ length: 1_500 }, (_, i) => `    def test_${i}(self): self.big(${i})`).join("\n")}\n    def big(self, i):\n${Array.from({ length: 8_000 }, (_, i) => `        v${i} = ${i}`).join("\n")}\n        self.assertTrue(True)\n`,
    `import unittest\nclass ReadingTests(unittest.TestCase):\n${Array.from({ length: 2_500 }, (_, i) => `    def test_${i}(self): self.big()`).join("\n")}\n    def big(self):\n${"        self.assertTrue(True)\n".repeat(2_000)}`,
    simple(
      `${Array.from({ length: 12 }, (_, i) => `${" ".repeat(8 + i * 4)}for n${i} in (1, 2, 3):`).join("\n")}\n${" ".repeat(56)}self.assertTrue(True)`,
    ),
  ];

  for (const [index, source] of fixtures.entries()) {
    const cwd = repository(t, {
      [PATH]: source,
      "tests/e2e/test_good.py": simple("        self.assertTrue(True)"),
    });

    const first = captureSuite({ cwd, ref: "HEAD" });
    const second = captureSuite({ cwd, ref: "HEAD" });

    // A test is read when it is captured or refused on its own; the per-file
    // refusal covers every test after the bound.
    const read =
      first.tests.filter((fact) => fact.path === PATH).length +
      (first.unparsed ?? []).filter(
        (entry) => entry.path === PATH && !/per-file/.test(entry.reason),
      ).length;

    const measured = `fixture ${index}: ${read} tests read before the per-file read bound; bound 32`;

    process.stdout.write(`${measured}\n`);
    assert.ok(read <= 32, measured);
    assert.deepEqual(second, first);
    assert.ok(
      first.tests.some((fact) => fact.path === "tests/e2e/test_good.py"),
    );
    assert.equal(
      first.unparsed?.filter(
        (entry) =>
          entry.path === PATH && /per-file.*read bound/.test(entry.reason),
      ).length,
      1,
    );
    assert.ok(first.tests.filter((fact) => fact.path === PATH).length < 1_500);
  }
});

test("native round eight cases agree with isolated Python unittest execution and loading", (t) => {
  const source = readFileSync(
    new URL("./fixtures/unittest/test_round8_runtime.py", import.meta.url),
    "utf8",
  );

  const cwd = repository(t, {
    "tests/e2e/test_oracle.py": source,
    "tests/e2e/shared.py":
      "import unittest\nclass SharedTestCase(unittest.TestCase):\n    def test_inherited(self): self.assertTrue(True)\n",
  });

  const run = spawnSync(
    "python3",
    [
      "-I",
      "-m",
      "unittest",
      "discover",
      "-s",
      "tests/e2e",
      "-p",
      "test_oracle.py",
      "-v",
    ],
    { cwd, encoding: "utf8" },
  );

  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stderr, /Ran 15 tests/);
  assert.match(run.stderr, /OK \(skipped=2, expected failures=1\)/);
  assert.match(run.stderr, /test_class_branch.*ok/);
  assert.match(run.stderr, /test_inherited.*ok/);
  const suite = captureSuite({ cwd, ref: "HEAD" });
  const names = suite.tests.map((fact) => fact.title);
  assert.ok(names.includes("own"));
  assert.ok(!names.includes("inherited"));
  assert.ok(!names.includes("class branch"));

  const expected = suite.tests.find(
    (fact) => fact.title === "expected failure",
  );

  assert.equal(expected?.skipped, undefined);
  assert.deepEqual(expected?.expectations, []);
  const context = suite.tests.find((fact) => fact.title === "raises context");
  assert.deepEqual(context?.expectations, ["raises `TimeoutError`"]);
  const unread = suite.unparsed?.map((entry) => entry.reason).join("\n") ?? "";
  assert.match(unread, /Possible/);
  assert.match(unread, /Alternative/);
  assert.match(unread, /Tried/);
  assert.match(unread, /test_class_branch/);
  assert.match(unread, /test_class_try/);
  assert.match(unread, /shared.SharedTestCase.*inherited tests/);
});

test("native expected exception contexts under unknown guards keep their uncertainty", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(`        if unknown:
            with self.assertRaises(TimeoutError):
                self.app.wait_for_state("ready")
        self.app.wait_for_state("after")`),
  });

  assert.deepEqual(captureSuite({ cwd, ref: "HEAD" }).tests[0]?.expectations, [
    "may raise `TimeoutError`",
    'state reaches "after"',
  ]);
});

test("native saved read aliases and helper parameters expire at driver steps", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(`        before = self.app.state()
        alias = before
        self.app.tap()
        self.assertEqual(alias, "idle")
        fresh = self.app.state()
        self.check(fresh)
    def check(self, saved):
        self.app.tap()
        self.assertEqual(saved, "idle")`),
  });

  assert.deepEqual(captureSuite({ cwd, ref: "HEAD" }).tests[0]?.expectations, [
    '`alias` equals "idle"',
    '`saved` equals "idle"',
  ]);
});

test("native waits without a positional target describe only their step", (t) => {
  const cwd = repository(t, {
    [PATH]: simple("        self.app.wait_for_quiet_log()"),
  });

  const fact = captureSuite({ cwd, ref: "HEAD" }).tests[0];
  assert.deepEqual(fact?.expectations, []);
  assert.deepEqual(fact?.steps, ["waits for quiet log"]);
});

test("the real continuous-write deadline test records only its expected failure and time checks", (t) => {
  const source = readFileSync(
    new URL("./fixtures/unittest/test_harness_settling.py", import.meta.url),
    "utf8",
  );

  const cwd = repository(t, { "src/app.py": "VERSION = 1" });
  const added = capture(cwd, { [PATH]: source });

  const fact = added.head.tests.find(
    (entry) => entry.title === "lines that never stop time out",
  );

  assert.deepEqual(fact?.expectations, [
    'raises `AssertionError` matching "log did not settle within 1s"',
    "`timer.now` equals 1",
    "`timer.last_line_at` equals 1",
    "the number of `self.app.log_text().splitlines()` equals `timer.ticks`",
  ]);

  const report = renderReport(
    createBehaviourReport(added, reviewDeterministically(added)),
  );

  const line = report
    .split("\n")
    .find(
      (entry) =>
        entry.startsWith("- **Given**") &&
        entry.includes("lines that never stop time out"),
    );

  assert.ok(
    line?.includes(
      'raises `AssertionError` matching "log did not settle within 1s"',
    ),
  );
  assert.doesNotMatch(line ?? "", /quiet log reaches|quiet log is reached/);
  const inventory = renderInventory(added.head);
  assert.match(inventory, /lines that never stop time out/);
  assert.doesNotMatch(inventory, /quiet log reaches 0\.1/);
});

test("native repeated-condition guards with a returned helper keep the later path possible", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(`        if unknown:
            self.assertTrue(unknown)
            return self.act()
        self.assertEqual(self.app.state(), "after")
    def act(self): self.app.tap()`),
  });

  const fact = captureSuite({ cwd, ref: "HEAD" }).tests[0];
  assert.deepEqual(fact?.steps, ["may tap"]);
  assert.deepEqual(fact?.expectations, ['state may equal "after"']);
});

test("native unread classes, methods and file budgets never claim accepted tests were removed", (t) => {
  const before = simple("        app.tap()\n        self.assertTrue(True)");

  const heads = [
    before
      .replace("import unittest", "from base_case import E2EBase")
      .replace("unittest.TestCase", "E2EBase"),
    before.replace("unittest.TestCase", "E2EBase") +
      "\n    def test_other(self): self.assertTrue(True)\n",
    before
      .replace("class Reading", 'if sys.platform == "darwin":\n class Reading')
      .replace("    def", "     def")
      .replaceAll("        ", "         "),
    simple(
      "        self.big()\n    def big(self):\n" +
        Array.from(
          { length: 101 },
          (_, i) => `        app.wait_for_log("${i}")`,
        ).join("\n"),
    ),
    simple(
      "        self.big()\n    def big(self):\n" +
        Array.from(
          { length: 8000 },
          (_, i) => `        value_${i} = "${"x".repeat(140)}"`,
        ).join("\n"),
    ),
  ];

  for (const head of heads) {
    const cwd = repository(t, { [PATH]: before });
    acceptSuite(cwd);
    const result = capture(cwd, { [PATH]: head });
    assert.ok(result.head.unparsed?.length);
    assert.ok(
      result.head.unparsed?.some((entry) => entry.changed && entry.inSuite),
    );
    assert.equal(
      result.testChanges.some((change) => change.status === "deleted"),
      false,
    );

    const report = createBehaviourReport(
      result,
      reviewDeterministically(result),
    );

    assert.equal(
      report.hardFailure,
      false,
      report.hardFailureReasons.join("\n"),
    );
    const record = renderReport(report);
    assert.doesNotMatch(
      record,
      /no longer proves|no replacement test found|no longer exist/,
    );
    assert.match(record, /test file unread/);
  }
});

test("native list mutations end the saved read phrase", (t) => {
  const mutations = [
    "s.sort()",
    's.remove("a")',
    "s.reverse()",
    's.append("c")',
    's.extend(["c"])',
    "s.pop()",
    's.insert(0, "c")',
    "s.clear()",
    's[:] = ["c"]',
  ];

  const cwd = repository(t, {
    [PATH]:
      "import unittest\nclass ReadingTests(unittest.TestCase):\n" +
      mutations
        .map(
          (mutation, i) =>
            `    def test_${i}(self):\n        s = app.spoken_lines()\n        ${mutation}\n        self.assertEqual(s, ["a", "b"])`,
        )
        .join("\n"),
  });

  for (const fact of captureSuite({ cwd, ref: "HEAD" }).tests)
    assert.deepEqual(fact.expectations, ['`s` equals `["a", "b"]`']);
});

test("native saved reads survive only intervening assertions", (t) => {
  const interruptions = [
    'app.wait_for_state("ready")',
    "app.tap()",
    "helper()",
    "other = helper()",
    "other = 1",
    "for item in items:\n            helper()",
  ];

  const cwd = repository(t, {
    [PATH]:
      "import unittest\nclass ReadingTests(unittest.TestCase):\n" +
      interruptions
        .map(
          (interruption, i) =>
            `    def test_${i}(self):\n        before = app.state()\n        ${interruption}\n        self.assertEqual(before, "idle")`,
        )
        .join("\n") +
      '\n    def test_assertions(self):\n        spoken = " ".join(app.spoken_lines())\n        self.assertIn("a", spoken)\n        assert True\n        self.assertIn("b", spoken)\n',
  });

  const facts = captureSuite({ cwd, ref: "HEAD" }).tests;

  for (const fact of facts.slice(0, -1))
    assert.ok(
      fact.expectations.includes('`before` equals "idle"'),
      fact.expectations.join("\n"),
    );
  assert.deepEqual(facts.at(-1)?.expectations, [
    'spoken lines include "a"',
    "True is true",
    'spoken lines include "b"',
  ]);
});

test("native waits inside assertions keep the assertion and never become positive wait outcomes", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(`        self.assertFalse(app.wait_for_log("never"))
        assert not app.wait_for_log("never")
        self.assertTrue(not app.wait_for_log("never"))
        self.assertEqual(app.wait_for_log("never"), False)
        ok = app.wait_for_log("never")
        self.assertFalse(ok)
        app.wait_for_idle(5)`),
  });

  const fact = captureSuite({ cwd, ref: "HEAD" }).tests[0];
  assert.deepEqual(fact?.expectations, [
    '`app.wait_for_log("never")` is false',
    '`not app.wait_for_log("never")` is true',
    '`app.wait_for_log("never")` equals False',
  ]);
  assert.deepEqual(fact?.steps, ["waits for idle `5`"]);
});

test("native mock assertions and TestCase helper parameters count as assertions", (t) => {
  const cwd = repository(t, {
    [PATH]:
      simple(`        m.assert_called_once_with(1)
        self.app.tap.assert_called_once()
        scenario.mock.stop.assert_called_once()
        chk(self, app.state())`) +
      '\ndef chk(t, v):\n    t.assertEqual(v, "ready")\n',
  });

  const fact = captureSuite({ cwd, ref: "HEAD" }).tests[0];
  assert.deepEqual(fact?.expectations, [
    "`m` was called once with 1",
    "`self.app.tap` was called once",
    "`scenario.mock.stop` was called once",
    'state equals "ready"',
  ]);
  assert.ok(fact?.assertions.length);
  assert.equal(
    fact?.readability.deductions.some((entry) => entry.principle === "P7"),
    false,
  );
});

test("native inline contexts, class helpers and saved methods keep their steps and assertions", (t) => {
  const cwd = repository(t, {
    [PATH]:
      simple(`        with Scenario("x") as s: s.app.tap()
        H.chk3(self, "b")
        f = self.chk3
        f("b")
    def chk3(self, value): self.assertEqual(app.state(), value)`) +
      "\nclass H:\n    def chk3(t, value): t.assertEqual(app.text(), value)\n",
  });

  const fact = captureSuite({ cwd, ref: "HEAD" }).tests[0];
  assert.deepEqual(fact?.steps, ["tap"]);
  assert.deepEqual(fact?.setup, ['scenario "x"']);
  assert.deepEqual(fact?.expectations, ['text equals "b"', 'state equals "b"']);
});

test("native test shell changes ignore docstrings and imports and never hard-fail alone", (t) => {
  const before =
    '"""Module words."""\nimport unittest\nimport unused\nclass ReadingTests(unittest.TestCase):\n    """Class words."""\n    def test_reads(self):\n        app.tap()\n        self.assertTrue(True)\n';

  for (const head of [
    before.replace("Module words", "New module words"),
    before.replace("Class words", "New class words"),
    before.replace("import unused\n", ""),
    before + "\n# a comment\n",
    before + "\ndef unused_helper():\n    return 1\n",
    before + '\nEXPECTED = "ready"\n',
    before + "\nconfigure()\n",
  ]) {
    const cwd = repository(t, { [PATH]: before });
    acceptSuite(cwd);
    const result = capture(cwd, { [PATH]: head });

    const report = createBehaviourReport(
      result,
      reviewDeterministically(result),
    );

    assert.equal(
      report.hardFailure,
      false,
      report.hardFailureReasons.join("\n"),
    );
    const record = renderReport(report);
    assert.doesNotMatch(record, /undeclared support file/);

    if (head.includes("configure()"))
      assert.doesNotMatch(record, /Shared code in this test file changed/);
    else assert.deepEqual(result.testChanges, []);
  }
});

test("native added readable test files have no extra support record and inventory keeps full setup names", (t) => {
  const cwd = repository(t, { "src/app.py": "VERSION = 1" });

  const source =
    simple(`        with Scenario("reading", SAMPLEAPP_E2E_COUPON_STATE="used", description="${"setup ".repeat(60)}") as s:
            s.app.tap()
            self.assertEqual(s.app.state(), "ready")`);

  const result = capture(cwd, { [PATH]: source });
  assert.equal(result.testChanges.length, 1);
  assert.deepEqual(result.head.tests[0]?.setup?.slice(0, 2), [
    'scenario "reading"',
    "env SAMPLEAPP_E2E_COUPON_STATE=used",
  ]);
  const inventory = renderInventory(result.head);
  assert.ok(inventory.includes('state equals "ready"'));
  assert.ok(inventory.includes("env SAMPLEAPP_E2E_COUPON_STATE=used"));
});

test("native helper and lifecycle docstrings and local imports do not change hashes", (t) => {
  const before = simple(`        self.check()
    def setUp(self):
        """Setup words."""
        pass
    def check(self):
        """Helper words."""
        import unused
        app.tap()
        self.assertTrue(True)`);

  const cwd = repository(t, { [PATH]: before });
  acceptSuite(cwd);

  const result = capture(cwd, {
    [PATH]: before
      .replace("Setup words", "New setup words")
      .replace("Helper words", "New helper words")
      .replace("import unused", "import other"),
  });

  assert.equal(
    result.base.tests[0]?.sourceHash,
    result.head.tests[0]?.sourceHash,
  );
  assert.deepEqual(result.testChanges, []);
});

test("native round nine assertions agree with isolated Python unittest execution", (t) => {
  const source = readFileSync(
    new URL("./fixtures/unittest/test_round9_runtime.py", import.meta.url),
    "utf8",
  );

  const cwd = repository(t, { [PATH]: source });

  const run = spawnSync(
    "python3",
    ["-I", "-m", "unittest", "discover", "-s", "tests/e2e", "-v"],
    { cwd, encoding: "utf8" },
  );

  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stderr, /Ran 6 tests/);
  const suite = captureSuite({ cwd, ref: "HEAD" });
  assert.equal(suite.tests.length, 6);
  assert.deepEqual(suite.unparsed, []);
  const byTitle = new Map(suite.tests.map((fact) => [fact.title, fact]));
  assert.deepEqual(byTitle.get("mutated lines")?.expectations, [
    'spoken lines equal `["b", "a"]`',
    '`s` equals `["a", "b"]`',
  ]);
  assert.deepEqual(byTitle.get("saved read")?.expectations, [
    'state reaches "ready"',
    '`before` equals "idle"',
  ]);
  assert.doesNotMatch(
    byTitle.get("negated waits")?.expectations.join("\n") ?? "",
    /log shows/,
  );
  assert.deepEqual(byTitle.get("mock assertions")?.expectations, [
    "`m` was called once with 1",
  ]);
  assert.deepEqual(byTitle.get("helper calls")?.expectations, [
    '`value` equals "ready"',
  ]);
  assert.deepEqual(byTitle.get("inline context")?.steps, ["tap"]);
});

test("native inline docstrings and imports stay out of support hashes", (t) => {
  const before =
    '"""Module words."""; import unused\n' +
    simple(`        self.check()
    def check(self): """Helper words."""; app.tap(); self.assertTrue(True)
class Other: """Class words."""`);

  const cwd = repository(t, { [PATH]: before });
  acceptSuite(cwd);

  const result = capture(cwd, {
    [PATH]: before
      .replaceAll("words", "description")
      .replace("import unused", "import other"),
  });

  assert.equal(
    result.base.tests[0]?.sourceHash,
    result.head.tests[0]?.sourceHash,
  );
  assert.deepEqual(result.testChanges, []);
});

test("native whitespace literals stay visible in records and inventories", (t) => {
  const cwd = repository(t, {});

  const result = capture(cwd, {
    [PATH]:
      simple(`        with Scenario("spaces", env_overrides={"VALUE": "a  b"}) as scenario:
            app = scenario.app
            app.tap()
        self.assertNotIn("  ", joined)
        self.assertEqual(app.field_text(), "a  b")
        self.assertIn("\\t", joined)
        self.assertIn("\\n", joined)
        self.assertEqual(app.field_text(), " ")
        self.assertEqual(app.field_text(), "\\t\\n  ")
        self.assertEqual(app.spoken_lines(), ["a  b"])
        self.assertEqual(app.field_text(), r"a  b")`),
  });

  const report = renderReport(
    createBehaviourReport(result, reviewDeterministically(result)),
  );

  const inventory = renderInventory(result.head);

  for (const text of [report, inventory]) {
    assert.ok(text.includes("`joined` does not include two spaces"), text);
    assert.ok(text.includes('`"a\\u0020\\u0020b"`'), text);
    assert.ok(text.includes('`"\\t"`'), text);
    assert.ok(text.includes('`"\\n"`'), text);
    assert.ok(text.includes("field text equals one space"), text);
    assert.ok(text.includes('`"\\t\\n\\u0020\\u0020"`'), text);
    assert.ok(text.includes('`["a\\u0020\\u0020b"]`'), text);
    assert.ok(text.includes('env VALUE=`"a\\u0020\\u0020b"`'), text);
  }
});

test("native unread neighbours do not hide accepted deletions", (t) => {
  const readable = `class Readable(unittest.TestCase):
    def test_keep_one(self): self.assertTrue(True)
    def test_will_be_deleted(self): self.assertTrue(True)
`;

  const imported = `class ViaImportedBase(E2EBase):
    def test_imported_base(self): pass
`;

  const expected = `class Expected(unittest.TestCase):
    @unittest.expectedFailure
    def test_expected(self): self.assertTrue(False)
`;

  const cases = [
    [
      imported,
      readable.replace(
        "    def test_will_be_deleted(self): self.assertTrue(True)\n",
        "",
      ) + imported,
      1,
    ],
    [
      expected,
      readable.replace(
        "    def test_will_be_deleted(self): self.assertTrue(True)\n",
        "",
      ) + expected,
      1,
    ],
    [imported, imported, 2],
    [
      "class Other(unittest.TestCase):\n    def test_other(self): self.assertTrue(True)\n",
      readable.replace(
        "    def test_will_be_deleted(self): self.assertTrue(True)\n",
        "",
      ) +
        "class Other(E2EBase):\n    def test_other(self): self.assertTrue(True)\n",
      1,
    ],
  ] as const;

  for (const [neighbour, head, count] of cases) {
    const cwd = repository(t, {
      [PATH]:
        "import unittest\nfrom base_case import E2EBase\n" +
        readable +
        neighbour,
    });

    acceptSuite(cwd);

    const result = parseCaptureArtifact(
      capture(cwd, {
        [PATH]: "import unittest\nfrom base_case import E2EBase\n" + head,
      }),
    );

    const removed = result.base.tests.filter(
      (fact) =>
        fact.title === "will be deleted" ||
        (count === 2 && fact.title === "keep one"),
    );

    assert.equal(
      result.testChanges.filter((change) => change.status === "deleted").length,
      count,
    );

    const report = createBehaviourReport(
      result,
      reviewDeterministically(result),
    );

    assert.equal(report.hardFailure, true);
    assert.match(report.hardFailureReasons.join("\n"), /no longer exist/);
    const record = renderReport(report);

    // The deleted test never acts as the user, so it proved nothing at base
    // and is listed under its own section (#678); it is not hidden.
    assert.match(record, /Deleted tests that proved nothing/);

    for (const fact of removed) assert.ok(record.includes(fact.title), record);
  }
});

test("native deferred and indirect assertions say their outcome could not be read", (t) => {
  const bodies = [
    "check_response(self, True)",
    "poll(self._check)",
    "poll(lambda: self.assertTrue(app.state()))",
    "self.addCleanup(self.assertEqual, 1, 1)",
    'getattr(self, "x")()',
    "if v != 1: raise AssertionError",
    'if v != 1:\n            raise AssertionError("wrong")',
    "saved = self._check\n        poll(saved)",
  ];

  const cwd = repository(t, {
    [PATH]:
      "import unittest\nfrom helpers import check_response, poll\nclass ReadingTests(unittest.TestCase):\n" +
      bodies
        .map(
          (body, i) =>
            `    def test_indirect_${i}(self):\n        app.tap()\n        ${body}\n`,
        )
        .join("") +
      "    def test_empty(self): app.tap()\n    def _check(self): self.assertTrue(app.state())\n",
  });

  const suite = captureSuite({ cwd, ref: "HEAD" });
  assert.equal(suite.tests.length, bodies.length + 1);

  for (const fact of suite.tests.slice(0, -1)) {
    const reasons = [
      ...fact.orientation.deductions,
      ...fact.readability.deductions,
    ]
      .map((item) => item.reason)
      .join("\n");

    assert.doesNotMatch(
      reasons,
      /asserts nothing|does not assert an observable outcome/,
      fact.title,
    );
    assert.match(reasons, /no outcome could be read/, fact.title);
    assert.deepEqual(fact.expectations, []);
    assert.deepEqual(fact.assertions, []);
  }

  assert.match(
    suite.tests
      .at(-1)!
      .readability.deductions.map((item) => item.reason)
      .join("\n"),
    /asserts nothing/,
  );
});

test("native named assertion helpers keep their words without inventing the check", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(`        self.assert_shelf_items(app, targets)
        self.assert_order_delivered(app)`),
  });

  const suite = captureSuite({ cwd, ref: "HEAD" });
  assert.deepEqual(suite.tests[0]?.expectations, [
    "shelf items assertion holds",
    "order delivered assertion holds",
  ]);
});

test("native unread scopes leave deletions visible within one class and one catalogue entry", (t) => {
  const before = `import unittest
class ReadingTests(unittest.TestCase):
    def test_keep_one(self): self.assertTrue(True)
    def test_deleted(self): self.assertTrue(True)
    def test_unread(self): self.assertTrue(True)
`;

  const heads = [
    before
      .replace("    def test_deleted(self): self.assertTrue(True)\n", "")
      .replace(
        "    def test_unread",
        "    if unknown:\n        def test_unread",
      ),
    before
      .replace("    def test_deleted(self): self.assertTrue(True)\n", "")
      .replace(
        "    def test_unread(self): self.assertTrue(True)",
        "    def test_unread(self):\n" +
          Array.from(
            { length: 101 },
            (_, i) => `        app.wait_for_log("${i}")`,
          ).join("\n"),
      ),
  ];

  for (const head of heads) {
    const cwd = repository(t, { [PATH]: before });
    const base = captureSuite({ cwd, ref: "HEAD" });
    write(cwd, {
      ".behaviorproof/catalogue.json": JSON.stringify([
        {
          key: "reading",
          feature: "Reading",
          given: "text exists",
          when: "the user reads",
          then: ["text is read"],
          testIds: base.tests.map((fact) => fact.id),
        },
      ]),
    });
    git(cwd, "add", ".");
    git(cwd, "commit", "-m", "accept suite");
    git(cwd, "branch", "-f", "main", "HEAD");
    const result = parseCaptureArtifact(capture(cwd, { [PATH]: head }));

    const unread = result.head.unparsed?.find(
      (entry) => entry.scope?.kind === "tests",
    );

    assert.ok(unread);
    unread.reason = "changed wording that names no class or test";

    const report = createBehaviourReport(
      result,
      reviewDeterministically(result),
    );

    const deleted = base.tests.find((fact) => fact.title === "deleted")!;
    const unknown = base.tests.find((fact) => fact.title === "unread")!;
    assert.equal(
      result.testChanges.filter((change) => change.status === "deleted").length,
      1,
    );
    assert.equal(report.hardFailure, true);
    assert.ok(
      report.hardFailureReasons.some(
        (reason) =>
          reason.includes("no longer exist") && reason.includes(deleted.id),
      ),
    );
    assert.ok(
      report.hardFailureReasons.every((reason) => !reason.includes(unknown.id)),
    );
    // The deleted test never acts as the user, so it proved nothing at base
    // and is listed under its own section (#678); it is not hidden.
    assert.match(renderReport(report), /Deleted tests that proved nothing/);
  }
});

test("native indirect assertions stay unread beside a directly read assertion", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(`        app.tap()
        self.assertEqual(app.state(), "ready")
        check_response(self, True)`),
  });

  const fact = captureSuite({ cwd, ref: "HEAD" }).tests[0]!;
  assert.deepEqual(fact.expectations, ['state equals "ready"']);
  assert.match(
    fact.readability.deductions.map((item) => item.reason).join("\n"),
    /some outcomes could not be read/,
  );
  assert.ok(
    fact.orientation.deductions.every((item) => item.principle !== "P3"),
  );
});

test("native reads and non-asserting callbacks keep the distinction from indirect assertions", (t) => {
  const cwd = repository(t, {
    [PATH]: `import unittest
class ReadingTests(unittest.TestCase):
    def test_reads_values(self):
        app.tap()
        self.assertEqual(len(self.values), 1)
    def test_no_assertion(self):
        app.tap()
        poll(lambda: app.tap())
        action(self)
    def action(self): app.tap()
def action(case): case.action()
`,
  });

  const [read, empty] = captureSuite({ cwd, ref: "HEAD" }).tests;
  assert.ok(read && empty);
  assert.ok(
    read.readability.deductions.every((item) => item.principle !== "P7"),
  );
  assert.match(
    empty.readability.deductions.map((item) => item.reason).join("\n"),
    /asserts nothing/,
  );
});

for (const form of ["imported base", "conditional class"]) {
  test(`native unread ${form} keeps accepted IDs on the next production-only PR`, (t) => {
    const before = simple("        self.assertTrue(True)");
    const cwd = repository(t, { [PATH]: before, "src/app.py": "value = 1\n" });
    acceptSuite(cwd);

    const unread =
      form === "imported base"
        ? before.replace("unittest.TestCase", "E2EBase")
        : 'import sys\nif sys.platform == "darwin":\n' +
          before
            .split("\n")
            .map((line) => `    ${line}`)
            .join("\n");

    const first = parseCaptureArtifact(capture(cwd, { [PATH]: unread }));
    const acceptedId = first.base.tests[0]!.id;
    assert.equal(
      createBehaviourReport(first, reviewDeterministically(first)).hardFailure,
      false,
    );
    git(cwd, "branch", "-f", "main", "HEAD");

    const next = parseCaptureArtifact(
      capture(cwd, { "src/app.py": "value = 2\n" }),
    );

    assert.deepEqual(next.base.tests, []);
    assert.ok(
      next.head.catalogue?.some((entry) => entry.testIds.includes(acceptedId)),
    );
    const report = createBehaviourReport(next, reviewDeterministically(next));
    assert.equal(
      report.hardFailure,
      false,
      report.hardFailureReasons.join("\n"),
    );
    assert.doesNotMatch(
      renderReport(report),
      /no longer exist|no longer proves|no replacement test found/,
    );
    assert.deepEqual(next.testChanges, []);
  });
}

test("native budget unread IDs cover early and late tests while a real deletion still fails", (t) => {
  const tests = Array.from(
    { length: 300 },
    (_, i) => `    def test_${i}(self): self.assertTrue(True)\n`,
  ).join("");

  const before =
    "import unittest\nclass ReadingTests(unittest.TestCase):\n" +
    tests +
    "    def test_deleted(self): self.assertTrue(True)\n";

  const cwd = repository(t, { [PATH]: before, "src/app.py": "value = 1\n" });
  const accepted = captureSuite({ cwd, ref: "HEAD" }).tests;
  acceptSuite(cwd);

  const after =
    "import unittest\nclass ReadingTests(unittest.TestCase):\n" +
    tests.replaceAll("self.assertTrue(True)", "self.big()") +
    "    def big(self):\n" +
    "        self.assertTrue(True)\n".repeat(4000);

  const result = parseCaptureArtifact(capture(cwd, { [PATH]: after }));

  const deleted = accepted.find((fact) =>
    fact.source?.includes("def test_deleted("),
  )!;

  for (const name of ["test_2", "test_250"]) {
    const id = accepted.find((fact) =>
      fact.source?.includes(`def ${name}(`),
    )!.id;

    assert.ok(
      result.head.unparsed?.some(
        (entry) =>
          entry.scope?.kind === "tests" && entry.scope.testIds.includes(id),
      ),
      name,
    );
    assert.ok(
      result.testChanges.every((change) => change.testId !== id),
      name,
    );
  }

  const report = createBehaviourReport(result, reviewDeterministically(result));
  assert.equal(report.hardFailure, true);
  assert.equal(
    result.testChanges.filter((change) => change.status === "deleted").length,
    1,
  );
  assert.ok(
    report.hardFailureReasons.some(
      (reason) =>
        reason.includes("no longer exist") && reason.includes(deleted.id),
    ),
  );

  for (const reason of report.hardFailureReasons.filter((reason) =>
    reason.includes("no longer exist"),
  )) {
    assert.ok(
      accepted.every(
        (fact) => fact.id === deleted.id || !reason.includes(fact.id),
      ),
      reason,
    );
  }

  // Keep only the still-declared tests in the accepted catalogue for PR 2.
  write(cwd, {
    ".behaviorproof/catalogue.json": JSON.stringify(
      result.head.catalogue!.filter(
        (entry) => !entry.testIds.includes(deleted.id),
      ),
    ),
  });
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "accept deletion");
  git(cwd, "branch", "-f", "main", "HEAD");

  const next = parseCaptureArtifact(
    capture(cwd, { "src/app.py": "value = 2\n" }),
  );

  const nextReport = createBehaviourReport(next, reviewDeterministically(next));
  assert.equal(
    nextReport.hardFailure,
    false,
    nextReport.hardFailureReasons.join("\n"),
  );
});

for (const body of [
  "requests.get(self.url)",
  "WebDriverWait(self.driver, 10)",
  "os.path.exists(self.path)",
  "sorted(self.items)",
  "print(self.name)",
  "time.sleep(self.delay)",
  "self.addCleanup(self._cleanup)",
  "poll(self._action)",
  "case = self\n        requests.get(case.url)",
  "saved = self._cleanup\n        self.addCleanup(saved)",
]) {
  test(`native ordinary arguments assert nothing: ${body.split("\n").at(-1)!.trim()}`, (t) => {
    const cwd = repository(t, {
      [PATH]: simple(
        `        ${body}\n    def _cleanup(self): pass\n    def _action(self): app.tap()`,
      ),
    });

    const fact = captureSuite({ cwd, ref: "HEAD" }).tests[0]!;
    assert.deepEqual(fact.assertions, []);
    assert.deepEqual(fact.expectations, []);
    assert.equal(
      fact.orientation.deductions.find((item) => item.principle === "P3")
        ?.reason,
      "does not assert an observable outcome",
    );
    assert.equal(
      fact.readability.deductions.find((item) => item.principle === "P7")
        ?.reason,
      "asserts nothing, so no outcome can be read from the test",
    );
  });
}

test("native followed helpers do not spread unread outcomes from ordinary self attributes", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(
      `        self._request()\n        self.assertTrue(True)\n    def _request(self): requests.get(self.url)`,
    ),
  });

  const fact = captureSuite({ cwd, ref: "HEAD" }).tests[0]!;
  assert.deepEqual(fact.expectations, ["True is true"]);
  assert.ok(
    fact.readability.deductions.every((item) => item.principle !== "P7"),
  );
});

for (const [imports, body, support] of [
  ["from support import check_response", "check_response(r)", true],
  ["from support import verify_state", "verify_state(self.app)", true],
  ["from support import check_response", "poll(check_response)", true],
  ["from .support import check_response", "check_response(r)", false],
  ["from support import check_response as check", "check(r)", true],
  ["", "from support import check_response\n        check_response(r)", true],
  [
    "from support import check_response",
    "saved = check_response\n        saved(r)",
    true,
  ],
] as const) {
  test(`native local imported helpers leave outcomes unread: ${imports} ${body}`, (t) => {
    const cwd = repository(t, {
      [PATH]: `${imports}\n` + simple(`        ${body}`),
      ...(support
        ? {
            "tests/e2e/support.py":
              "raise RuntimeError('capture must not import this')\n",
          }
        : {}),
    });

    const fact = captureSuite({ cwd, ref: "HEAD" }).tests[0]!;
    assert.deepEqual(fact.expectations, []);
    assert.deepEqual(fact.assertions, []);
    assert.ok(
      fact.orientation.deductions.every((item) => item.principle !== "P3"),
    );
    assert.match(
      fact.readability.deductions.find((item) => item.principle === "P7")
        ?.reason ?? "",
      /no outcome could be read/,
    );
  });
}

test("native third-party calls and builtins still assert nothing and imported calls do not obscure direct assertions", (t) => {
  const cwd = repository(t, {
    [PATH]:
      "from support import check_response\nfrom requests import get\n" +
      simple(
        '        print("x")\n        requests.get("http://x")\n        get("http://x")',
      ),
    "tests/e2e/support.py": "def check_response(r): assert r\n",
    "other/support.py": "def check_response(r): assert r\n",
  });

  const empty = captureSuite({ cwd, ref: "HEAD" }).tests[0]!;
  assert.ok(
    empty.orientation.deductions.some((item) => item.principle === "P3"),
  );
  assert.match(
    empty.readability.deductions.find((item) => item.principle === "P7")!
      .reason,
    /asserts nothing/,
  );

  const result = capture(cwd, {
    [PATH]:
      "from support import check_response\n" +
      simple("        check_response(r)\n        self.assertTrue(True)"),
  });

  assert.ok(
    result.head.tests[0]!.readability.deductions.every(
      (item) => item.principle !== "P7",
    ),
  );
});

test("native file budget keeps four read tests and 296 unread tests out of removal claims", (t) => {
  const methods = (body: string) =>
    Array.from(
      { length: 300 },
      (_, i) => `    def test_${i}(self): app.tap(); ${body}\n`,
    ).join("");

  const header = "import unittest\nclass ReadingTests(unittest.TestCase):\n";

  const cwd = repository(t, {
    [PATH]: header + methods("self.assertTrue(True)"),
  });

  acceptSuite(cwd);
  const accepted = captureSuite({ cwd, ref: "HEAD" }).tests;

  const result = parseCaptureArtifact(
    capture(cwd, {
      [PATH]:
        header +
        methods("self.big()") +
        "    def big(self, extra=True):\n" +
        "        self.assertTrue(True)\n".repeat(2500),
    }),
  );

  assert.equal(result.head.tests.length, 4);

  const remaining = result.head.unparsed!.find(
    (entry) =>
      entry.reason === "remaining tests exceed the per-file read bound",
  )!;

  assert.ok(remaining.scope?.kind === "tests");
  assert.equal(remaining.scope.testIds.length, 296);

  for (const name of ["test_2", "test_250"]) {
    const id = accepted.find((fact) =>
      fact.source?.includes(`def ${name}(`),
    )!.id;

    assert.ok(
      result.testChanges.every(
        (change) => change.testId !== id || change.status !== "deleted",
      ),
    );
  }

  const report = createBehaviourReport(result, reviewDeterministically(result));
  assert.equal(report.hardFailure, false, report.hardFailureReasons.join("\n"));
  assert.doesNotMatch(
    renderReport(report),
    /no longer exist|no longer proves|no replacement test found/,
  );
});

for (const body of [
  "case = self\n        check(case)",
  "poll(self._check)",
  "case = self\n        poll(case._check)",
  "poll(self._check_later)",
  "self.addCleanup(self.fail, 'wrong')",
]) {
  test(`native TestCase and asserting method values remain unread: ${body}`, (t) => {
    const cwd = repository(t, {
      [PATH]:
        "import unittest\nclass Base(unittest.TestCase):\n    def _check(self): self.assertTrue(True)\n    def _check_later(self): self._check()\nclass ReadingTests(Base):\n    def test_checks_outcome(self):\n        " +
        body +
        "\n",
    });

    const fact = captureSuite({ cwd, ref: "HEAD" }).tests[0]!;
    assert.deepEqual(fact.assertions, []);
    assert.ok(
      fact.orientation.deductions.every((item) => item.principle !== "P3"),
    );
    assert.match(
      fact.readability.deductions.find((item) => item.principle === "P7")
        ?.reason ?? "",
      /no outcome could be read/,
    );
  });
}

test("native local import decisions use the captured ref and sibling path", (t) => {
  const cwd = repository(t, {
    [PATH]:
      "from support import check_response\n" +
      simple("        check_response(r)"),
    "elsewhere/support.py": "def check_response(r): assert r\n",
    "tests/e2e/test_other.py": simple(
      "        from .other import ordinary\n        ordinary(r)",
    ),
  });

  write(cwd, { "tests/e2e/support.py": "def check_response(r): assert r\n" });

  const base = captureSuite({ cwd, ref: "HEAD" }).tests.find(
    (fact) => fact.path === PATH,
  )!;

  assert.match(
    base.readability.deductions.find((item) => item.principle === "P7")!.reason,
    /asserts nothing/,
  );
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "add local support");

  const head = captureSuite({ cwd, ref: "HEAD" }).tests.find(
    (fact) => fact.path === PATH,
  )!;

  assert.match(
    head.readability.deductions.find((item) => item.principle === "P7")!.reason,
    /no outcome could be read/,
  );
});

for (const action of [
  'self.driver.find_element(By.ID, "checkout").click()',
  'page.get_by_role("button").click()',
  'self.client.post("/login")',
  'requests.post("/login")',
  'subprocess.run(["open", "app"])',
  "self.login()",
  "order.submit()",
]) {
  test(`native unread action wording states only what capture knows: ${action}`, (t) => {
    const cwd = repository(t, {
      [PATH]: simple(`        ${action}\n        self.assertTrue(True)`),
    });

    const fact = captureSuite({ cwd, ref: "HEAD" }).tests[0]!;
    assert.deepEqual(fact.orientation.deductions, [
      {
        points: 30,
        reason: "no user or product action could be read",
        principle: "P2",
      },
    ]);
  });
}

for (const production of [false, true]) {
  test(`an edited unread native test has an honest status, production change: ${production}`, (t) => {
    const source =
      'from support import E2EBase\nclass A(E2EBase):\n    def test_checkout(self):\n        self.driver.click("old")\n';

    const cwd = repository(t, {
      [PATH]: source,
      "src/app.py": "VERSION = 1\n",
    });

    const artifact = parseCaptureArtifact(
      capture(cwd, {
        [PATH]: source.replace('"old"', '"new"'),
        ...(production ? { "src/app.py": "VERSION = 2\n" } : {}),
      }),
    );

    const report = createBehaviourReport(
      artifact,
      reviewDeterministically(artifact),
    );

    assert.equal(report.hardFailure, false);
    assert.equal(report.reviewRequired, true);
    assert.deepEqual(report.testChanges, []);
    assert.ok(report.unparsed.some((entry) => entry.changed));

    for (const enforcement of ["advisory", "blocking"] as const) {
      const status = commitStatusDescription(report, {
        enforcement,
        approved: false,
        green: false,
      });

      assert.ok(
        status.startsWith(
          enforcement === "advisory"
            ? "Advisory: an unread test file changed; see the record"
            : "An unread test file changed. Sign-off needed in the PR report",
        ),
        status,
      );
      assert.doesNotMatch(status, /no E2E proof changed/);
    }

    const record = renderReport(report);
    assert.match(record, /no E2E tests were captured/);
    assert.doesNotMatch(record, /no Playwright E2E/);
  });
}

for (const [imports, body, helperPath] of [
  [
    "from tests.helpers import check_response",
    "check_response(r)",
    "tests/helpers.py",
  ],
  [
    "from tests.e2e.support import check_response",
    "check_response(r)",
    "tests/e2e/support.py",
  ],
  [
    "from e2e.support import check_response",
    "check_response(r)",
    "tests/e2e/support.py",
  ],
  ["from support import check", "check(r)", "tests/e2e/support/__init__.py"],
  ["import helpers", "helpers.check_response(r)", "tests/e2e/helpers.py"],
  ["import support as s", "s.check(r)", "support/__init__.py"],
  ["from . import support", "support.check(r)", "tests/e2e/support.py"],
  [
    "import tests.helpers",
    "tests.helpers.check_response(r)",
    "tests/helpers.py",
  ],
  [
    "from support import check_response",
    "poll(lambda: check_response(r))",
    "tests/e2e/support.py",
  ],
  [
    "from support import check_response",
    "poll(check=check_response)",
    "tests/e2e/support.py",
  ],
  ["import support as s", "poll(lambda: s.check(r))", "tests/e2e/support.py"],
] as const) {
  test(`native module and callback outcomes stay unread: ${imports}; ${body}`, (t) => {
    const cwd = repository(t, {
      [PATH]: imports + "\n" + simple(`        ${body}`),
      [helperPath]: "raise RuntimeError('capture must not run helpers')\n",
    });

    const fact = captureSuite({ cwd, ref: "HEAD" }).tests[0]!;
    assert.deepEqual(fact.assertions, []);
    assert.deepEqual(fact.expectations, []);
    assert.ok(
      fact.orientation.deductions.every((item) => item.principle !== "P3"),
    );
    assert.equal(
      fact.readability.deductions.find((item) => item.principle === "P7")
        ?.reason,
      "no outcome could be read",
    );
  });
}

for (const callback of [
  "poll(lambda: self._verify())",
  "poll(lambda: verify(r))",
  "poll(check=self._verify)",
]) {
  test(`native asserting callbacks leave outcomes unread without claiming proof: ${callback}`, (t) => {
    const cwd = repository(t, {
      [PATH]:
        "def verify(r): assert r\n" +
        simple(`        ${callback}`) +
        "    def _verify(self): self.assertTrue(True)\n",
    });

    const fact = captureSuite({ cwd, ref: "HEAD" }).tests[0]!;
    assert.deepEqual(fact.assertions, []);
    assert.deepEqual(fact.expectations, []);
    assert.ok(
      fact.orientation.deductions.every((item) => item.principle !== "P3"),
    );
    assert.equal(
      fact.readability.deductions.find((item) => item.principle === "P7")
        ?.reason,
      "no outcome could be read",
    );
  });
}

for (const body of [
  'print("x"); requests.post("/login"); get("/login")',
  "poll(lambda: noop(r))",
  "poll(check=self._noop)",
  "poll(lambda: self._noop())",
]) {
  test(`native ordinary callbacks and external calls still assert nothing: ${body}`, (t) => {
    const cwd = repository(t, {
      [PATH]:
        "from requests import get\nimport requests\ndef noop(r): print(r)\n" +
        simple(`        ${body}`) +
        "    def _noop(self): pass\n",
    });

    const fact = captureSuite({ cwd, ref: "HEAD" }).tests[0]!;
    assert.ok(
      fact.orientation.deductions.some((item) => item.principle === "P3"),
    );
    assert.match(
      fact.readability.deductions.find((item) => item.principle === "P7")!
        .reason,
      /asserts nothing/,
    );
  });
}

test("native page objects imported locally and assigned in setup leave outcomes unread", (t) => {
  const cwd = repository(t, {
    [PATH]:
      "from pages import LoginPage\n" +
      simple("        self.page.verify_home_shown()") +
      "    def setUp(self):\n        self.page = LoginPage(self.driver)\n",
    "tests/e2e/pages.py": "raise RuntimeError('capture must not run pages')\n",
  });

  const fact = captureSuite({ cwd, ref: "HEAD" }).tests[0]!;
  assert.deepEqual(fact.assertions, []);
  assert.deepEqual(fact.expectations, []);
  assert.ok(
    fact.orientation.deductions.every((item) => item.principle !== "P3"),
  );
  assert.equal(
    fact.readability.deductions.find((item) => item.principle === "P7")?.reason,
    "no outcome could be read",
  );
});

for (const [label, source] of [
  [
    "unresolved class",
    `class ${"A".repeat(4050)}(E2EBase):\n    def test_checkout(self): pass\n`,
  ],
  [
    "unresolved base",
    `class A(${"B".repeat(4050)}TestCase):\n    def test_checkout(self): pass\n`,
  ],
  [
    "conditional method",
    `class A(unittest.TestCase):\n    if unknown:\n        def test_${"x".repeat(4050)}(self): pass\n`,
  ],
  [
    "conditional class",
    `if unknown:\n    class ${"A".repeat(4050)}(unittest.TestCase):\n        def test_checkout(self): pass\n`,
  ],
  [
    "expected failure",
    `class A(unittest.TestCase):\n    @unittest.expectedFailure\n    def test_${"x".repeat(4050)}(self): self.assertTrue(True)\n`,
  ],
  [
    "item bound",
    `class ${"A".repeat(4050)}(unittest.TestCase):\n    def test_checkout(self):\n${Array.from({ length: 101 }, (_, i) => `        app.tap(${i})\n`).join("")}`,
  ],
  [
    "multiple bases",
    `class A(unittest.TestCase, ${Array.from({ length: 100 }, (_, i) => `Base${i}${"x".repeat(60)}`).join(", ")}):\n    def test_checkout(self): pass\n`,
  ],
  [
    "overlong raw class",
    `class ${"A".repeat(5000)}(unittest.TestCase):\n    def test_checkout(self): self.assertTrue(True)\n`,
  ],
] as const) {
  test(`native long identifiers produce a valid report: ${label}`, (t) => {
    const cwd = repository(t, {
      [PATH]: "import unittest\n" + simple("        self.assertTrue(True)"),
    });

    const artifact = parseCaptureArtifact(
      capture(cwd, { [PATH]: "import unittest\n" + source }),
    );

    const report = createBehaviourReport(
      artifact,
      reviewDeterministically(artifact),
    );

    assert.ok(renderReport(report).length);
    assert.ok(artifact.head.unparsed?.length || artifact.overCaps?.length);

    for (const entry of artifact.head.unparsed ?? []) {
      assert.ok(entry.reason.length <= 4096);

      if (entry.scope?.kind === "class")
        assert.ok(entry.scope.name.length <= 4096);
    }

    if (label === "overlong raw class")
      assert.ok(
        artifact.overCaps?.some(
          (cap) => "field" in cap && cap.field === "text",
        ),
      );
  });
}

test("native module resolution handles ten thousand imports in one bounded ref read", (t) => {
  const imports = Array.from(
    { length: 10_000 },
    (_, i) => `from m${i} import check${i}\n`,
  ).join("");

  const cwd = repository(t, {
    [PATH]: imports + simple("        check9999(r)"),
    "tests/e2e/test_other.py": imports + simple("        check9999(r)"),
    "m9999.py": "raise RuntimeError('capture must not run this')\n",
  });

  const tracePath = path.join(cwd, ".git", "capture-trace");

  const result = spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "--input-type=module",
      "-e",
      'import { captureSuite } from "./src/capture.ts"; process.stdout.write(JSON.stringify(captureSuite({cwd:process.argv[1],ref:"HEAD"})));',
      cwd,
    ],
    { encoding: "utf8", env: { ...process.env, GIT_TRACE: tracePath } },
  );

  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr);
  const suite = JSON.parse(result.stdout);
  assert.equal(suite.tests.length, 2);

  for (const fact of suite.tests)
    assert.equal(
      fact.readability.deductions.find(
        (item: { principle: string }) => item.principle === "P7",
      )?.reason,
      "no outcome could be read",
    );

  const trace = readFileSync(tracePath, "utf8");
  assert.equal(
    trace
      .split("\n")
      .filter((line) =>
        /ls-tree -r -z --name-only --full-tree HEAD$/.test(line),
      ).length,
    1,
  );
  assert.doesNotMatch(trace, /ls-tree[^\n]*m[0-9]+\.py/);
});

test("native very long conditional class names stay within the read bound", (t) => {
  const cwd = repository(t, {
    [PATH]: `import unittest\nif unknown:\n    class ${"A".repeat(100_000)}(unittest.TestCase):\n        def test_checkout(self): pass\n`,
  });

  const suite = captureSuite({ cwd, ref: "HEAD" });
  const unread = suite.unparsed ?? [];
  assert.equal(suite.tests.length, 0);
  assert.ok(unread.length);
  assert.ok(unread[0]!.reason.length <= 4096);
  assert.ok(JSON.stringify(unread).length < 1000);
});

for (const body of [
  "import helpers; helpers.check_response(r)",
  "import support as s; s.check(r)",
  "from . import support; support.check(r)",
]) {
  test(`native imports beside their call leave the outcome unread: ${body}`, (t) => {
    const cwd = repository(t, {
      [PATH]: simple(`        ${body}`),
      "tests/e2e/helpers.py": "raise RuntimeError('do not run helpers')\n",
      "tests/e2e/support.py": "raise RuntimeError('do not run support')\n",
    });

    const fact = captureSuite({ cwd, ref: "HEAD" }).tests[0]!;
    assert.deepEqual(fact.assertions, []);
    assert.ok(
      fact.orientation.deductions.every((item) => item.principle !== "P3"),
    );
    assert.equal(
      fact.readability.deductions.find((item) => item.principle === "P7")
        ?.reason,
      "no outcome could be read",
    );
  });
}

test("native import resolution reads the captured tree separately for each ref", (t) => {
  const source = "from support import check\n" + simple("        check(r)");
  const cwd = repository(t, { [PATH]: source });
  write(cwd, { "tests/e2e/support.py": "assert False\n" });

  const before = captureSuite({ cwd, ref: "HEAD" }).tests[0]!;
  assert.ok(
    before.orientation.deductions.some((item) => item.principle === "P3"),
  );

  const artifact = parseCaptureArtifact(
    capture(cwd, {
      "tests/e2e/support.py":
        "raise RuntimeError('read paths, never run helpers')\n",
    }),
  );

  assert.ok(
    artifact.base.tests[0]!.orientation.deductions.some(
      (item) => item.principle === "P3",
    ),
  );
  assert.ok(
    artifact.head.tests[0]!.orientation.deductions.every(
      (item) => item.principle !== "P3",
    ),
  );
});

test("native names that have no spoken words still produce valid artifact text", (t) => {
  const cwd = repository(t, {});
  const names = ["Tests", "Test", "_", "_Tests"];

  const artifact = parseCaptureArtifact(
    capture(
      cwd,
      Object.fromEntries(
        names.map((name, i) => [
          `tests/e2e/test_names_${i}.py`,
          `import unittest\nclass ${name}(unittest.TestCase):\n    def test_checks_an_outcome(self):\n        app.___()\n        self.assertTrue(True)\n`,
        ]),
      ),
    ),
  );

  assert.equal(artifact.head.tests.length, 4);

  for (const fact of artifact.head.tests) {
    assert.deepEqual(fact.suite, [fact.testClass]);
    assert.deepEqual(fact.steps, ["`___`"]);
    assert.deepEqual(fact.interactions, ["___"]);
  }

  assert.ok(
    renderReport(
      createBehaviourReport(artifact, reviewDeterministically(artifact)),
    ).length,
  );
});

test("a test with read outcomes says only some could not be read", (t) => {
  const cwd = repository(t, {
    "tests/e2e/helpers.py": "def check_json_ok(case, r): case.assertTrue(r)\n",
    [PATH]:
      "import unittest\nfrom helpers import check_json_ok\n" +
      "class Checkout(unittest.TestCase):\n" +
      "    def test_returns_receipt(self):\n" +
      "        r = self.app.checkout()\n" +
      "        check_json_ok(self, r)\n" +
      '        self.assertEqual(r.json()["receipt"], "r-1")\n',
  });

  const fact = captureSuite({ cwd, ref: "HEAD" }).tests[0]!;
  assert.deepEqual(fact.assertions, ["assertEqual"]);
  assert.equal(
    fact.readability.deductions.find((item) => item.principle === "P7")?.reason,
    "some outcomes could not be read",
  );
});

test("an expected failure says its outcomes could not be read, not that it asserts nothing", (t) => {
  const cwd = repository(t, {
    [PATH]:
      "import unittest\nclass Known(unittest.TestCase):\n" +
      "    @unittest.expectedFailure\n" +
      "    def test_known_bug(self):\n" +
      "        self.assertEqual(self.app.state(), 1)\n",
  });

  const fact = captureSuite({ cwd, ref: "HEAD" }).tests[0]!;
  assert.deepEqual(fact.assertions, []);
  assert.ok(
    fact.orientation.deductions.every((item) => item.principle !== "P3"),
  );
  assert.equal(
    fact.readability.deductions.find((item) => item.principle === "P7")?.reason,
    "no outcome could be read",
  );
});

test("an expected failure that asserts nothing still says so", (t) => {
  const cwd = repository(t, {
    [PATH]:
      "import unittest\nclass Known(unittest.TestCase):\n" +
      "    @unittest.expectedFailure\n" +
      "    def test_known_bug(self):\n" +
      "        self.app.tap()\n",
  });

  const fact = captureSuite({ cwd, ref: "HEAD" }).tests[0]!;
  assert.ok(
    fact.orientation.deductions.some((item) => item.principle === "P3"),
  );
  assert.match(
    fact.readability.deductions.find((item) => item.principle === "P7")
      ?.reason ?? "",
    /asserts nothing/,
  );
});

const asyncReason = "async without a known IsolatedAsyncioTestCase base";

for (const [base, skipped] of [
  ["unittest.TestCase", asyncReason],
  ["unittest.IsolatedAsyncioTestCase", undefined],
  ["IsolatedAsyncioTestCase", undefined],
  ["CustomTestCase", asyncReason],
] as const) {
  test(`async unittest methods on ${base} preserve running proof rules`, (t) => {
    const cwd = repository(t, { "src/app.py": "VERSION = 1" });

    const added = capture(cwd, {
      [PATH]: `import unittest\nfrom external import CustomTestCase\nclass ReadingTests(${base}):\n    async def test_reads_text(self):\n        app.tap()\n        self.assertEqual(app.text, "Ready")\n`,
    });

    const fact = added.head.tests[0]!;

    assert.equal(fact.skipped, skipped);

    assert.ok(fact.assertions.includes("assertEqual"));

    const report = createBehaviourReport(added, reviewDeterministically(added));

    if (skipped) assert.ok(renderReport(report).includes(asyncReason));

    if (base === "CustomTestCase")
      assert.match(JSON.stringify(added.head.unparsed), /inherited tests/);
  });
}

for (const [name, classes, skipped] of [
  [
    "local async chain",
    "class Base(unittest.IsolatedAsyncioTestCase): pass\nclass Middle(Base): pass\nclass ReadingTests(Middle):",
    undefined,
  ],
  [
    "effective owner",
    'class Mixin:\n    async def test_reads_text(self):\n        app.tap()\n        self.assertEqual(app.text, "Ready")\nclass ReadingTests(Mixin, unittest.IsolatedAsyncioTestCase):',
    undefined,
  ],
  [
    "local plain chain",
    "class Base(unittest.TestCase): pass\nclass Middle(Base): pass\nclass ReadingTests(Middle):",
    asyncReason,
  ],
  [
    "explicit skip",
    'class ReadingTests(unittest.TestCase):\n    @unittest.skip("later")',
    "marked skip",
  ],
] as const) {
  test(`async unittest ${name} retains outcomes and running classification`, (t) => {
    const cwd = repository(t, { "src/app.py": "VERSION = 1" });

    const body =
      name === "effective owner"
        ? "    pass\n"
        : '    async def test_reads_text(self):\n        app.tap()\n        self.assertEqual(app.text, "Ready")\n';

    const added = capture(cwd, {
      [PATH]: `import unittest\n${classes}\n${body}`,
    });

    const fact = added.head.tests.at(-1)!;
    assert.equal(fact.skipped, skipped);
    assert.ok(fact.assertions.includes("assertEqual"));
    assert.ok(fact.expectations.length);

    const record = renderReport(
      createBehaviourReport(added, reviewDeterministically(added)),
    );

    if (skipped) assert.ok(record.includes(skipped));
    else assert.doesNotMatch(record, /Behaviours no longer pinned/);
  });
}

for (const base of ["TestCase", "IsolatedAsyncioTestCase"]) {
  test(`async accepted proof exclusion on ${base}`, (t) => {
    const source = `import unittest\nclass ReadingTests(unittest.${base}):\n    async def test_reads_text(self):\n        app.tap()\n        self.assertEqual(app.text, "Ready")\n`;

    const cwd = repository(t, { [PATH]: source, "src/app.py": "VERSION = 1" });
    acceptSuite(cwd);

    const added = capture(cwd, { "src/app.py": "VERSION = 2" });

    const report = createBehaviourReport(added, reviewDeterministically(added));
    assert.equal(report.hardFailure, base === "TestCase");

    const record = renderReport(report);

    if (base === "TestCase") assert.ok(record.includes(asyncReason));
    else assert.doesNotMatch(record, /Behaviours no longer pinned/);
  });
}

for (const [decorator, skipped] of [
  ['@ut.skip("later")', "marked skip"],
  ['@ut.skipIf(True, "later")', "marked skipIf"],
  ['@ut.skipUnless(False, "later")', "marked skipUnless"],
  ["@ut.expectedFailure", undefined],
] as const) {
  test(`unittest alias reads ${decorator}`, (t) => {
    const cwd = repository(t, {});

    const artifact = capture(cwd, {
      [PATH]: `import unittest as ut
class Reading(ut.TestCase):
    ${decorator}
    def test_reads_text(self):
        self.assertEqual(app.read(), "hello")
`,
    });

    const fact = artifact.head.tests[0]!;

    assert.equal(fact.skipped, skipped);

    const record = renderReport(
      createBehaviourReport(artifact, reviewDeterministically(artifact)),
    );

    if (skipped) assert.match(record, /not.running/i);

    if (decorator.includes("expectedFailure")) {
      assert.deepEqual(fact.assertions, []);

      assert.ok(
        artifact.head.unparsed?.some((item) =>
          item.reason.includes("expected to fail"),
        ),
      );
    }

    assert.ok(
      !artifact.head.unparsed?.some((item) =>
        item.reason.includes("unresolved base"),
      ),
    );
  });
}

for (const [imports, base, decorator, skipped] of [
  [
    "from unittest import TestCase, skip as later",
    "TestCase",
    '@later("later")',
    "marked skip",
  ],
  ["import unittest as ut", "ut.IsolatedAsyncioTestCase", "", undefined],
  ["import mylib as ut", "unittest.TestCase", '@ut.skip("later")', undefined],
  [
    "import unittest as ut\nut = other",
    "unittest.TestCase",
    '@ut.skip("later")',
    undefined,
  ],
  [
    "import unittest",
    "unittest.TestCase",
    '@unittest.skip("later")',
    "marked skip",
  ],
] as const) {
  test(`unittest alias guard ${imports}`, (t) => {
    const cwd = repository(t, {});

    const artifact = capture(cwd, {
      [PATH]: `${imports}
class Reading(${base}):
    ${decorator}
    ${base.includes("Isolated") ? "async " : ""}def test_reads_text(self):
        self.assertEqual(app.read(), "hello")
`,
    });

    assert.equal(artifact.head.tests[0]!.skipped, skipped);
  });
}

function sharedCodeChanged(
  t: TestContext,
  before: string,
  after: string | null,
): boolean {
  const cwd = repository(t, { [PATH]: before });

  if (after === null) git(cwd, "rm", PATH);

  return capture(cwd, after === null ? {} : { [PATH]: after }).testChanges.some(
    ({ testId }) => testId === `file:${PATH}`,
  );
}

test("a test file that gains tests and a helper only they use has no shared-code change", (t) => {
  const source = simple("        app.tap()\n        self.assertTrue(True)");

  assert.ok(
    !sharedCodeChanged(
      t,
      source,
      source +
        "\nFAKE_KEY_SEED = 1\ndef dictate(driver):\n    driver.tap(FAKE_KEY_SEED)\nclass Added(unittest.TestCase):\n    def test_dictates(self):\n        dictate(app)\n        self.assertTrue(True)\n",
    ),
  );
});

for (const [name, before, after] of [
  [
    "a helper that an unchanged test uses still counts as shared code when it changes",
    "def used(driver):\n    driver.tap()\n",
    "def used(driver):\n    driver.press('read')\n",
  ],
  [
    "a module-level statement that names no unit still counts when it changes",
    "configure(1)\n",
    "configure(2)\n",
  ],
  [
    "removing unattributable module code still counts as shared code",
    "configure(1)\n",
    null,
  ],
] as const) {
  test(name, (t) => {
    const source = simple("        used(app)\n        self.assertTrue(True)");

    assert.ok(sharedCodeChanged(t, before + source, after && after + source));
  });
}

for (const [name, prefix, body, expected] of [
  [
    "transitive constants",
    "__proto__ = 1\nSEED = __proto__\ndef first(d):\n    second(d)\ndef second(d):\n    d.tap(SEED)\n",
    "first(app)",
    true,
  ],
  ["removed helper", "def first(d):\n    d.tap()\n", "first(app)", true],
  ["class attribute chains", "", "app.tap(self.KEY)", true],
  [
    "inherited helper",
    "class Base(unittest.TestCase):\n    def finish(self):\n        app.tap(self.SEED)\n",
    "self.finish()",
    true,
  ],
  [
    "explicit class attribute",
    "class Settings:\n    SEED = 1\n",
    "app.tap(Settings.SEED)",
    true,
  ],
  [
    "used constructor",
    "class Helper:\n    def __init__(self, driver):\n        driver.tap()\n",
    "helper = Helper(app)",
    true,
  ],
  [
    "unused helper matching test name",
    "def test_reads_text(driver):\n    driver.tap()\n",
    "app.tap()",
    false,
  ],
] as const) {
  test(`shared-code references: ${name}`, (t) => {
    let source =
      prefix + simple(`        ${body}\n        self.assertTrue(True)`);

    if (name === "inherited helper")
      source = source.replace(
        "class ReadingTests(unittest.TestCase):",
        "class ReadingTests(Base):\n    SEED = 1",
      );

    if (name === "class attribute chains")
      source += "    SEED = 1\n    KEY = SEED\n";

    assert.equal(
      sharedCodeChanged(
        t,
        source,
        name === "removed helper"
          ? source.replace(prefix, "")
          : source
              .replace("= 1", "= 2")
              .replace("driver.tap()", "driver.press(1)"),
      ),
      expected,
    );
  });
}

test("standalone unittest helpers keep their support-file record", (t) => {
  const cwd = repository(t, {
    [PATH]: simple("        app.tap()\n        self.assertTrue(True)"),
    "tests/e2e/helpers.py": "VERSION = 1\n",
  });

  const result = capture(cwd, {
    "tests/e2e/helpers.py": "VERSION = 1\n# explain the seed\n",
  });

  assert.equal(result.testChanges[0]?.testId, "file:tests/e2e/helpers.py");
});

for (const hook of [
  "setUpModule",
  "tearDownModule",
  "setUpClass",
  "tearDownClass",
]) {
  test(`review: ${hook} retains shared-code dependencies`, (t) => {
    const moduleHook = hook.endsWith("Module");

    const setup = moduleHook
      ? `def ${hook}():\n    app.launch(1)\n`
      : "SEED = 1\n";

    const body = "        app.tap()\n        self.assertTrue(True)";

    const source =
      setup +
      simple(
        moduleHook
          ? body
          : `${body}\n    @classmethod\n    def ${hook}(cls):\n        app.launch(f"key-{SEED}")`,
      );

    assert.ok(
      sharedCodeChanged(
        t,
        source,
        source
          .replace("launch(1)", "launch(2)")
          .replace("SEED = 1", "SEED = 2"),
      ),
    );
  });
}

for (const [name, source] of [
  [
    "f-string constants",
    "SEED = 1\n" +
      simple('        app.type(f"key-{SEED}")\n        self.assertTrue(True)'),
  ],
  [
    "test default arguments",
    "SEED = 1\n" +
      simple("        app.tap(seed)\n        self.assertTrue(True)").replace(
        "(self):",
        "(self, seed=SEED):",
      ),
  ],
  [
    "bare module names shadowed by class members",
    "def tap(d):\n    d.press(1)\n" +
      simple(
        "        tap(app)\n        self.assertTrue(True)\n    def tap(self):\n        pass",
      ),
  ],
  [
    "duplicate class names",
    "def used(d):\n    d.press(1)\n" +
      simple("        app.tap()\n        self.assertTrue(True)") +
      "class ReadingTests(unittest.TestCase):\n    def test_other(self):\n        used(app)\n        self.assertTrue(True)\n",
  ],
  [
    "unread tests",
    "def used(d):\n    d.press(1)\n" +
      simple("        app.tap()\n        self.assertTrue(True)") +
      "ReadingTests.test_generated = make_test(used)\n",
  ],
] as const) {
  test(`review: ${name} retain shared-code changes`, (t) => {
    assert.ok(
      sharedCodeChanged(
        t,
        source,
        source.replace("SEED = 1", "SEED = 2").replace("press(1)", "press(2)"),
      ),
    );
  });

  if (["f-string constants", "test default arguments"].includes(name)) {
    test(`review precision: new helpers stay separate with ${name}`, (t) => {
      assert.equal(
        sharedCodeChanged(
          t,
          source,
          source + "\ndef unused_new_helper():\n    return 1\n",
        ),
        false,
      );
    });
  }
}

test("review class scope: helpers for new tests do not change an existing class's shared code", (t) => {
  const source = simple(
    "        self.finish()\n        self.assertTrue(True)\n    def finish(self):\n        app.tap()",
  );

  const added =
    "    def new_helper(self):\n        app.press('new')\n    def test_new(self):\n        self.new_helper()\n        self.assertTrue(True)\n";

  assert.equal(sharedCodeChanged(t, source, source + added), false);
});

test("unittest support stays with each class and file", () => {
  for (const file of [PATH, "tests/e2e/test_other.py"]) {
    const source = `import unittest
class First(unittest.TestCase):
    def test_reads(self):
        self.first_helper()
        self.assertTrue(True)
    def first_helper(self): pass
class Second(unittest.TestCase):
    def test_reads(self):
        self.second_helper()
        self.assertTrue(True)
    def second_helper(self): pass
`;

    const result = readUnittest(file, source);

    assert.equal(result.facts.length, 2);

    for (const [at, helper] of [
      "First.first_helper",
      "Second.second_helper",
    ].entries())
      assert.ok(
        result.supportUnits?.[result.facts[at]!.id]?.refs.includes(helper),
      );
  }
});

for (const [name, source] of Object.entries({
  override:
    "import unittest\nclass Base(unittest.TestCase):\n    def finish(self):\n        app.tap(1)\nclass ReadingTests(Base):\n    def finish(self):\n        super().finish()\n    def test_reads(self):\n        self.finish()\n        self.assertTrue(True)\n",
  transitive:
    "def used():\n    app.tap(1)\nimport unittest\nclass Base(unittest.TestCase):\n    def finish(self):\n        used()\nclass ReadingTests(Base):\n    def finish(self):\n        super().finish()\n    def test_reads(self):\n        self.finish()\n        self.assertTrue(True)\n",
  type: "import unittest\nclass ReadingTests(unittest.TestCase):\n    SEED = 1\n    def test_reads(self):\n        app.tap(type(self).SEED)\n        self.assertTrue(True)\n",
  class:
    "import unittest\nclass ReadingTests(unittest.TestCase):\n    SEED = 1\n    def test_reads(self):\n        app.tap(self.__class__.SEED)\n        self.assertTrue(True)\n",
})) {
  test(`hierarchy references: ${name}`, (t) => {
    assert.ok(sharedCodeChanged(t, source, source.replace("1", "2")));
  });
}

for (const member of [
  "asyncSetUp",
  "asyncTearDown",
  "run",
  "__init__",
  "debug",
  "subTest",
  "__call__",
  "doCleanups",
  "_callTestMethod",
  "__init_subclass__",
]) {
  for (const added of [false, true]) {
    test(`unchanged tests retain ${added ? "added" : "changed"} ${member} support`, (t) => {
      const hook = (value: number) =>
        `    ${member.startsWith("async") ? "async " : ""}def ${member}(self):\n        app.tap(${value})\n`;

      const source = simple(
        "        app.tap()\n        self.assertTrue(True)",
      ).replace("unittest.TestCase", "unittest.IsolatedAsyncioTestCase");

      assert.ok(
        sharedCodeChanged(t, source + (added ? "" : hook(1)), source + hook(2)),
      );
    });
  }
}

for (const support of [
  "A = B = VALUE",
  "server = start(port=VALUE)",
  "_ = start(VALUE)",
  "@register(VALUE)\ndef unused():\n    pass",
]) {
  test(`unchanged tests retain module support ${support}`, (t) => {
    const source = simple("        app.tap(B)\n        self.assertTrue(True)");
    assert.ok(
      sharedCodeChanged(
        t,
        support.replace("VALUE", "1") + "\n" + source,
        support.replace("VALUE", "2") + "\n" + source,
      ),
    );
  });
}

for (const support of ["A = B = VALUE", "server = start(port=VALUE)"]) {
  test(`unchanged tests retain class support ${support}`, (t) => {
    const source = simple(
      "        app.tap(self.B)\n        self.assertTrue(True)",
    );

    assert.ok(
      sharedCodeChanged(
        t,
        source + "    " + support.replace("VALUE", "1") + "\n",
        source + "    " + support.replace("VALUE", "2") + "\n",
      ),
    );
  });
}

test("unchanged tests retain base class creation support", (t) => {
  const source = (value: number) =>
    `import unittest\nclass Base(unittest.TestCase):\n    def __init_subclass__(cls):\n        app.tap(${value})\nclass ReadingTests(Base):\n    def test_reads_text(self):\n        app.tap()\n        self.assertTrue(True)\n`;

  assert.ok(sharedCodeChanged(t, source(1), source(2)));
});

for (const [probe, support, use] of [
  ["P1", "def tap(driver):\n    driver.tap()\n", "tap(app)"],
  ["P4", "tap = 3\n", "app.type(tap)"],
]) {
  test(`head-only support used by a new test stays narrow (${probe})`, (t) => {
    const source = simple("        app.tap(); self.assertTrue(True)");
    assert.equal(
      sharedCodeChanged(
        t,
        source,
        source +
          "\n" +
          support +
          `class Added(unittest.TestCase):\n    def test_added(self):\n        ${use}\n        self.assertTrue(True)\n`,
      ),
      false,
    );
  });
}
