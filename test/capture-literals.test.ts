import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "vitest";
import { parseCaptureArtifact } from "../src/artifact.js";
import {
  CAPTURE_LIMITS,
  captureRepository,
  captureSuite,
} from "../src/capture.js";
import { run } from "../src/cli.js";
import { createBehaviourReport } from "../src/policy.js";
import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { commitStatusDescription } from "../src/github-report.js";
import { renderReport } from "../src/report.js";
import { tempDir } from "./temp-dir.js";
import { gitReads } from "./git-reads.js";

const python = `import unittest
class NativeTests(unittest.TestCase):
    def test_refuses_without_a_field(self):
        app.tap()
        self.assertIn("Choose a delivery slot", app.surfaces()[-1]["error"])
`;

const playwright = `import { test, expect } from "@playwright/test";
test("refuses without a field", async ({ page }) => {
  await page.getByRole("button", { name: "Dictate" }).click();
  await expect(page.getByRole("alert")).toContainText("Choose a delivery slot");
});`;

function repository(
  t: TestContext,
  before: Record<string, string>,
  after: Record<string, string>,
) {
  const cwd = tempDir(t, "behaviorproof-literals-");

  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

  const write = (files: Record<string, string>) => {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
      writeFileSync(path.join(cwd, file), text);
    }
  };

  const commit = (...parents: string[]) => {
    git("add", ".");

    return git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "commit-tree",
      git("write-tree"),
      ...parents,
      "-m",
      "snapshot",
    );
  };

  git("init", "-q", "-b", "main");
  write({
    ".behaviorproof/config.json": JSON.stringify({
      playwrightImports: ["@playwright/test"],
      unittest: true,
    }),
    "tests/e2e/test_native.py": python,
    "tests/e2e/native.spec.ts": playwright,
    ...before,
  });
  const initial = commit();
  const suite = captureSuite({ cwd, ref: initial });
  write({
    ".behaviorproof/catalogue.json": JSON.stringify(
      suite.tests.map((fact, i) => ({
        key: `native-${i}`,
        feature: "Dictation",
        given: "no field is selected",
        when: fact.title,
        then: fact.expectations,
        testIds: [fact.id],
      })),
    ),
  });
  const baseRef = commit("-p", initial);
  write(after);
  const headRef = commit("-p", baseRef);

  const capture = parseCaptureArtifact(
    captureRepository({ cwd, baseRef, headRef, prBody: "" }),
  );

  return { cwd, capture, baseRef, headRef };
}

test("removed production text warns about unchanged Python and Playwright assertions without a hard failure", async (t) => {
  const { cwd, capture } = repository(
    t,
    {
      "App.swift":
        'let error = "Choose a delivery slot, then pay. Nothing was charged."\n',
    },
    {
      "App.swift":
        'let error = "Select a text field first. Nothing was charged."\n',
    },
  );

  assert.deepEqual(capture.removedLiterals, [
    {
      path: "App.swift",
      line: 1,
      value: "Choose a delivery slot, then pay. Nothing was charged.",
    },
  ]);

  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
  );

  assert.equal(report.hardFailure, false);
  assert.equal(report.reviewRequired, true);
  assert.equal(report.literalFindings?.length, 2);
  const markdown = renderReport(report, { enforcement: "blocking" });
  assert.match(markdown, /2 need a look/);
  assert.match(markdown, /blocking: waiting for approval/);
  assert.ok(
    markdown.includes(
      'Test "refuses without a field" (tests/e2e/test\\_native.py:5) checks for "Choose a delivery slot", text this PR removed from App.swift:1.',
    ),
  );
  assert.match(markdown, /> \[!CAUTION\]/);
  assert.match(markdown, /\*\*Code and tests may disagree:\*\*/);
  assert.doesNotMatch(markdown, /This record is incomplete or inconsistent/);
  assert.match(
    markdown,
    /BehaviorProof can't yet link app code to the tests that cover it in this repository\./,
  );
  assert.match(
    markdown,
    /^### 🛠️ Code changed under these behaviours\n\n- BehaviorProof can't yet link app code/m,
  );
  assert.match(markdown, /1 app file changed/);

  const status = commitStatusDescription(report, {
    enforcement: "advisory",
    approved: false,
    green: true,
  });

  assert.match(status, /tests check text removed from code.*2 need a look/);
  assert.doesNotMatch(status, /no E2E proof changed/);
  const captureFile = path.join(cwd, "capture.json");
  writeFileSync(captureFile, JSON.stringify(capture));
  const out = path.join(cwd, "report");
  assert.equal(
    await run([
      "report",
      "--capture",
      captureFile,
      "--out",
      out,
      "--agent",
      "none",
    ]),
    0,
  );
  const json = JSON.parse(readFileSync(path.join(out, "report.json"), "utf8"));
  assert.equal(json.literalFindings.length, 2);
  assert.equal(json.hardFailure, false);
});

for (const [name, before, after] of [
  [
    "a literal moved within its file",
    {
      "App.swift":
        'let error = "Choose a delivery slot"\nlet other = "other value"\n',
    },
    {
      "App.swift":
        'let other = "other value"\nlet error = "Choose a delivery slot"\n',
    },
  ],
  [
    "a literal kept in another changed file",
    {
      "App.swift": 'let error = "Choose a delivery slot"\n',
      "Other.swift": 'let other = "other value"\n',
    },
    {
      "App.swift": 'let error = "Select a text field"\n',
      "Other.swift": 'let other = "Choose a delivery slot"\n',
    },
  ],
  [
    "a literal retained in an unchanged source file",
    {
      "App.swift": 'let error = "Choose a delivery slot"\n',
      "Strings.swift": 'let message = "Choose a delivery slot"\n',
    },
    { "App.swift": "let error = Strings.message\n" },
  ],
  [
    "an asserted fragment retained in unchanged source",
    {
      "App.swift": 'let error = "Choose a delivery slot, then pay."\n',
      "Strings.swift": 'let prefix = "Choose a delivery slot"\n',
    },
    { "App.swift": 'let error = "Select a text field"\n' },
  ],
  [
    "a quoted comment removed",
    {
      "App.swift": '// "Choose a delivery slot"\nlet error = "other value"\n',
    },
    { "App.swift": '// changed comment\nlet error = "other value"\n' },
  ],
  [
    "an asserted fragment retained in another changed file",
    {
      "App.swift": 'let error = "Choose a delivery slot, then pay."\n',
      "Other.swift": 'let prefix = "old value"\n',
    },
    {
      "App.swift": 'let error = "Select a text field"\n',
      "Other.swift": 'let prefix = "Choose a delivery slot"\n',
    },
  ],
  [
    "quoted text inside a regular expression",
    { "app.ts": 'const message = /"Choose a delivery slot"/;' },
    { "app.ts": 'const message = /"Select a field"/;' },
  ],
  [
    "short and whitespace literals",
    {
      "tests/e2e/test_native.py":
        python.replace('"Choose a delivery slot"', '"field"') +
        '        self.assertIn("       ", app.field_text())\n',
      "App.swift": 'let error = "field"\nlet empty = "       "\n',
    },
    { "App.swift": 'let error = "other value"\nlet empty = ""\n' },
  ],
] as const) {
  test(`removed-literal findings ignore ${name}`, (t) => {
    const { capture } = repository(t, before, after);

    const report = createBehaviourReport(
      capture,
      reviewDeterministically(capture),
    );

    assert.equal(report.literalFindings?.length ?? 0, 0);
    assert.equal(report.reviewRequired, false);
    assert.doesNotMatch(renderReport(report), /The test may now fail/);
  });
}

test("head assertions that were updated no longer warn, while old assertions still do", (t) => {
  const { capture } = repository(
    t,
    {
      "app.ts": 'export const error = "Choose a delivery slot, then pay.";',
    },
    {
      "app.ts": 'export const error = "Select a text field first.";',
      "tests/e2e/test_native.py": python.replace(
        "Choose a delivery slot",
        "Select a text field",
      ),
    },
  );

  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
  );

  assert.equal(report.literalFindings?.length, 1);
  assert.match(
    renderReport(report),
    /native.spec.ts:4.*checks for "Choose a delivery slot"/,
  );
  assert.doesNotMatch(
    renderReport(report),
    /test_native.py:3.*The test may now fail/,
  );
});

test("removed-literal hints read Swift and Cucumber expectations through the same policy", (t) => {
  const { capture } = repository(
    t,
    {
      ".behaviorproof/config.json": JSON.stringify({
        playwrightImports: ["@playwright/test"],
        unittest: true,
        xcuitest: true,
        cucumber: true,
      }),
      "App.swift": 'let error = "Choose a delivery slot, then pay."\n',
      "tests/e2e/native.feature":
        'Feature: Dictation\n  Scenario: refuses without a field\n    Given no field is selected\n    When dictation starts\n    Then the error includes "Choose a delivery slot"\n',
      "AppUITests/NativeUITests.swift":
        'import XCTest\nclass NativeUITests: XCTestCase {\nfunc testRefusesWithoutAField() {\nlet app = XCUIApplication()\napp.launch()\nXCTAssertTrue(app.staticTexts["Choose a delivery slot"].exists)\n}\n}\n',
    },
    { "App.swift": 'let error = "Select a text field first."\n' },
  );

  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
  );

  assert.equal(report.literalFindings?.length, 4);
  assert.ok(
    report.literalFindings?.some(({ path }) => path.endsWith(".feature")),
  );
  assert.ok(
    report.literalFindings?.some(({ path }) => path.endsWith(".swift")),
  );
});

test("production literals keep their decoded text and base line in Python, Swift and TypeScript", (t) => {
  const { capture } = repository(
    t,
    {
      "app.py":
        '# ignored "comment text"\nmessage = (\n    "Choose a delivery slot"\n)\n',
      "app.ts":
        '// ignored "comment text"\nexport const message = "Choose a delivery slot";\n',
      "App.swift": 'let message = #"Choose a delivery slot"#\n',
    },
    {
      "app.py": 'message = "Select a field"\n',
      "app.ts": 'export const message = "Select a field";\n',
      "App.swift": 'let message = "Select a field"\n',
    },
  );

  assert.deepEqual(capture.removedLiterals, [
    { path: "App.swift", line: 1, value: "Choose a delivery slot" },
    { path: "app.py", line: 3, value: "Choose a delivery slot" },
    { path: "app.ts", line: 2, value: "Choose a delivery slot" },
  ]);
});

for (const [file, opening, closing, escaped] of [
  ["app.ts", "const message = `", "`;", "\\u0073"],
  ["app.py", 'message = """', '"""', "\\u0073"],
  ["App.swift", 'let message = """', '"""', "\\u{73}"],
] as const) {
  test(`a multiline string finding names the removed checked line in ${file}`, (t) => {
    const before = `${opening}\nCheckout help\nChoose a delivery slot, then pay.\n${closing}\n`;

    const { capture } = repository(
      t,
      { [file]: before },
      { [file]: before.replace("Choose a delivery slot", "Select a field") },
    );

    const report = createBehaviourReport(
      capture,
      reviewDeterministically(capture),
    );

    assert.equal(report.literalFindings?.length, 2);

    for (const finding of report.literalFindings ?? []) {
      assert.deepEqual(finding.removedFrom, { path: file, line: 3 });
    }

    assert.ok(
      renderReport(report).includes(`text this PR removed from ${file}:3.`),
    );
  });

  test(`a decoded multiline string without an exact checked line names its start in ${file}`, (t) => {
    const before = `${opening}\nCheckout help\nChoose a delivery ${escaped}lot, then pay.\n${closing}\n`;

    const { capture } = repository(
      t,
      { [file]: before },
      {
        [file]: before.replace(
          `Choose a delivery ${escaped}lot`,
          "Select a field",
        ),
      },
    );

    const report = createBehaviourReport(
      capture,
      reviewDeterministically(capture),
    );

    assert.equal(report.literalFindings?.length, 2);
    assert.ok(
      renderReport(report).includes(
        `text this PR removed from the string starting at ${file}:1.`,
      ),
    );
  });
}

test("a multiline string finding uses the first removed occurrence of the checked text", (t) => {
  const before =
    "const message = `\nChoose a delivery slot\nOther help\nChoose a delivery slot\n`;\n";

  const { capture } = repository(
    t,
    { "app.ts": before },
    {
      "app.ts": before.replaceAll("Choose a delivery slot", "Select a field"),
    },
  );

  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
  );

  assert.equal(report.literalFindings?.length, 2);
  assert.ok(
    renderReport(report).includes("text this PR removed from app.ts:2."),
  );
});

test("different checked fragments name their own removed lines in one multiline string", (t) => {
  const before =
    "const message = `\nCheckout help\nChoose a delivery slot\nNothing was charged\n`;\n";

  const { capture } = repository(
    t,
    {
      "app.ts": before,
      "tests/e2e/native.spec.ts": playwright.replace(
        "Choose a delivery slot",
        "Nothing was charged",
      ),
    },
    {
      "app.ts":
        "const message = `\nCheckout help\nSelect a field\nTry again\n`;\n",
    },
  );

  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
  );

  assert.equal(report.literalFindings?.length, 2);

  for (const finding of report.literalFindings ?? []) {
    assert.deepEqual(finding.removedFrom, {
      path: "app.ts",
      line: finding.path.endsWith(".py") ? 3 : 4,
    });
  }
});

test("checked text spanning source lines names the multiline string's start", (t) => {
  const checked = "Choose a\ndelivery slot";

  const { capture } = repository(
    t,
    {
      "app.ts":
        "const message = `\nCheckout help\nChoose a\ndelivery slot\n`;\n",
      "tests/e2e/native.spec.ts": "",
      "tests/e2e/test_native.py": python.replace(
        JSON.stringify("Choose a delivery slot"),
        JSON.stringify(checked),
      ),
    },
    { "app.ts": 'const message = "Select a field";\n' },
  );

  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
  );

  assert.equal(report.literalFindings?.length, 1);
  assert.ok(
    renderReport(report).includes(
      "text this PR removed from the string starting at app.ts:1.",
    ),
  );
});

test("removed literals have deterministic per-file and per-PR caps", (t) => {
  const before: Record<string, string> = {};
  const after: Record<string, string> = {};

  for (let file = 0; file < 10; file += 1) {
    before[`src/file${file}.swift`] = Array.from(
      { length: 40 },
      (_, i) => `let value${i} = "removed message ${file}-${i}"`,
    ).join("\n");
    after[`src/file${file}.swift`] = "let value = 0\n";
  }

  const { capture } = repository(t, before, after);
  assert.equal(capture.removedLiterals?.length, 256);
  assert.equal(
    capture.removedLiterals?.filter(({ path }) => path === "src/file0.swift")
      .length,
    32,
  );
});

for (const file of [
  "en.lproj/Localizable.strings",
  "Strings.xcstrings",
  "locale/en/messages.po",
  "locales/en/messages.json",
  "assets/messages.xml",
  "assets/messages.yml",
  "assets/messages.json",
  "App.storyboard",
  "assets/messages.custom",
  "assets/messages",
  "contests/messages.swift",
  "Latest.swift",
]) {
  test(`unchanged production text in ${file} prevents a removed-literal hint`, (t) => {
    const { capture } = repository(
      t,
      {
        "App.swift": 'let error = "Choose a delivery slot"\n',
        [file]: '"message" = "Choose a delivery slot";',
      },
      { "App.swift": "let error = Strings.message\n" },
    );

    assert.equal(
      createBehaviourReport(capture, reviewDeterministically(capture))
        .literalFindings,
      undefined,
    );
  });
}

for (const [name, source] of [
  ["Python NotIn", python.replace("assertIn", "assertNotIn")],
  [
    "Python NotEqual",
    python.replace(
      'self.assertIn("Choose a delivery slot", app.surfaces()[-1]["error"])',
      'self.assertNotEqual(app.field_text(), "Choose a delivery slot")',
    ),
  ],
  [
    "Playwright not",
    playwright.replace(".toContainText(", ".not.toContainText("),
  ],
] as const) {
  test(`negative ${name} assertion names the text it checks when that text is removed`, (t) => {
    const { capture } = repository(
      t,
      {
        "App.swift": 'let message = "Choose a delivery slot"\n',
        "tests/e2e/test_native.py": name.startsWith("Python") ? source : "",
        "tests/e2e/native.spec.ts": name.startsWith("Playwright") ? source : "",
      },
      { "App.swift": 'let message = "Select a field"\n' },
    );

    const report = createBehaviourReport(
      capture,
      reviewDeterministically(capture),
    );

    assert.equal(report.literalFindings?.length, 1);
    assert.equal(report.reviewRequired, true);
    assert.match(renderReport(report), /checks for "Choose a delivery slot"/);
    assert.doesNotMatch(renderReport(report), /may now fail/);
  });
}

test("a production search past its byte bound yields no findings", (t) => {
  const { capture } = repository(
    t,
    {
      "App.swift": 'let message = "Choose a delivery slot"\n',
      ...Object.fromEntries(
        Array.from({ length: 9 }, (_, i) => [
          `src/large${i}.swift`,
          " ".repeat(1_000_000),
        ]),
      ),
    },
    { "App.swift": 'let message = "Select a field"\n' },
  );

  assert.equal(capture.removedLiterals, undefined);
});

test("a production search past its path bound yields no findings", (t) => {
  const { cwd, baseRef, headRef } = repository(
    t,
    {
      "App.swift": 'let message = "Choose a delivery slot"\n',
      "Other.swift": "let number = 1\n",
    },
    { "App.swift": 'let message = "Select a field"\n' },
  );

  const capture = captureRepository(
    { cwd, baseRef, headRef, prBody: "" },
    { ...CAPTURE_LIMITS, sourceReads: 1 },
  );

  assert.equal(capture.removedLiterals, undefined);
});

for (const file of [
  "SampleAppTests/DisplayTests.swift",
  "tests/unit/messages.py",
  "test_messages.py",
]) {
  test(`unchanged test text in ${file} does not suppress a production hint`, (t) => {
    const { capture } = repository(
      t,
      {
        "App.swift": 'let error = "Choose a delivery slot"\n',
        [file]: 'let expected = "Choose a delivery slot"\n',
      },
      { "App.swift": 'let error = "Select a field"\n' },
    );

    assert.equal(
      createBehaviourReport(capture, reviewDeterministically(capture))
        .literalFindings?.length,
      2,
    );
  });
}

for (const [name, path, source] of [
  [
    "Playwright count zero",
    "tests/e2e/native.spec.ts",
    playwright
      .replace('.toContainText("Choose a delivery slot")', ".toHaveCount(0)")
      .replace('getByRole("alert")', 'getByText("Choose a delivery slot")'),
  ],
  [
    "Swift not exists",
    "AppUITests/NativeUITests.swift",
    'XCTAssert(!app.staticTexts["Choose a delivery slot"].exists)',
  ],
  [
    "Swift nonexistence",
    "AppUITests/NativeUITests.swift",
    'XCTAssertTrue(app.staticTexts["Choose a delivery slot"].waitForNonExistence(timeout: 2))',
  ],
  [
    "Swift exists false",
    "AppUITests/NativeUITests.swift",
    'XCTAssertEqual(app.staticTexts["Choose a delivery slot"].exists, false)',
  ],
  [
    "Python regex absent",
    "tests/e2e/test_native.py",
    python.replace(
      'self.assertIn("Choose a delivery slot", app.surfaces()[-1]["error"])',
      'self.assertIsNone(re.search("Choose a delivery slot", app.log()))',
    ),
  ],
] as const) {
  test(`${name} reports only the removed text the test checks`, (t) => {
    const { capture } = repository(
      t,
      {
        ".behaviorproof/config.json": JSON.stringify({
          unittest: true,
          xcuitest: true,
        }),
        "App.swift": 'let error = "Choose a delivery slot"\n',
        "tests/e2e/native.spec.ts": "",
        "tests/e2e/test_native.py": "",
        [path]: path.endsWith(".swift")
          ? `import XCTest\nclass NativeUITests: XCTestCase {\nfunc testRefusal() {\nlet app = XCUIApplication()\napp.launch()\n${source}\n}\n}\n`
          : source,
      },
      { "App.swift": 'let error = "Select a field"\n' },
    );

    const report = createBehaviourReport(
      capture,
      reviewDeterministically(capture),
    );

    assert.equal(report.literalFindings?.length, 1);
    assert.equal(report.literalFindings[0]?.literal, "Choose a delivery slot");
    assert.match(
      renderReport(report),
      /checks for "Choose a delivery slot", text this PR removed from App.swift:1\./,
    );
    assert.doesNotMatch(renderReport(report), /may now fail/);
  });
}

test("production text imported by a test still prevents a literal finding", (t) => {
  const { capture } = repository(
    t,
    {
      "App.swift": 'let error = "Choose a delivery slot"\n',
      "src/messages.ts": 'export const error = "Choose a delivery slot";',
      "tests/e2e/native.spec.ts": playwright.replace(
        'test("refuses',
        'import { error } from "../../src/messages";\ntest("refuses',
      ),
    },
    { "App.swift": 'let error = "Select a field"\n' },
  );

  assert.equal(
    createBehaviourReport(capture, reviewDeterministically(capture))
      .literalFindings,
    undefined,
  );
});

for (const file of [
  "tests/e2e/fixture.json",
  "e2e/fixture.json",
  "SampleAppTests/fixture.xml",
  "tests/unit/fixture.json",
]) {
  test(`text in test support ${file} does not suppress a finding`, (t) => {
    const { capture } = repository(
      t,
      {
        "App.swift": 'let error = "Choose a delivery slot"\n',
        [file]: '"Choose a delivery slot"',
      },
      { "App.swift": 'let error = "Select a field"\n' },
    );

    assert.equal(
      createBehaviourReport(capture, reviewDeterministically(capture))
        .literalFindings?.length,
      2,
    );
  });
}

test("binary content does not suppress a literal finding", (t) => {
  const { capture } = repository(
    t,
    {
      "App.swift": 'let error = "Choose a delivery slot"\n',
      "assets/binary.swift": "\0Choose a delivery slot",
    },
    { "App.swift": 'let error = "Select a field"\n' },
  );

  assert.equal(
    createBehaviourReport(capture, reviewDeterministically(capture))
      .literalFindings?.length,
    2,
  );
});

test("retained production text is read in a batch while preserving findings", (t) => {
  const { cwd, baseRef, headRef } = repository(
    t,
    {
      "App.swift": 'let error = "Choose a delivery slot"\n',
      ...Object.fromEntries(
        Array.from({ length: 50 }, (_, i) => [
          `assets/file${i}.swift`,
          'let value = "other text"\n',
        ]),
      ),
    },
    { "App.swift": 'let error = "Select a field"\n' },
  );

  const reads = gitReads(() => {
    const capture = captureRepository({ cwd, baseRef, headRef, prBody: "" });
    assert.equal(
      createBehaviourReport(capture, reviewDeterministically(capture))
        .literalFindings?.length,
      2,
    );
  });

  assert.equal(
    reads.ran.filter((command) =>
      command.startsWith(`git show ${headRef}:assets/`),
    ).length,
    0,
  );
  assert.ok(reads.asked.includes(`${headRef}:assets/file49.swift`));
});

test("a large binary does not consume the production text budget", (t) => {
  const { capture } = repository(
    t,
    {
      "App.swift": 'let error = "Choose a delivery slot"\n',
      "assets/large.custom": "\0" + "x".repeat(9_000_000),
    },
    { "App.swift": 'let error = "Select a field"\n' },
  );

  assert.equal(
    createBehaviourReport(capture, reviewDeterministically(capture))
      .literalFindings?.length,
    2,
  );
});

for (const [name, helper] of [
  ["inline", undefined],
  [
    "a script helper",
    `import assert from 'node:assert/strict';\nexport function expectSaved(text: string) { assert.equal(text, 'Saved for later'); }\n`,
  ],
] as const) {
  test(`a script check in ${name} still warns when production drops its text`, (t) => {
    const check = helper
      ? "expectSaved(await page.getByRole('status').textContent());"
      : "assert.equal(await page.getByRole('status').textContent(), 'Saved for later');";

    const { capture } = repository(
      t,
      {
        ".behaviorproof/config.json": JSON.stringify({
          playwrightImports: ["@playwright/test"],
          scripts: ["scripts/*-e2e.ts"],
        }),
        "src/app.ts": 'export const note = "Saved for later";\n',
        "scripts/save-e2e.ts": `import assert from 'node:assert/strict';\nimport { chromium } from 'playwright-core';\n${helper ? "import { expectSaved } from './lib/checks';\n" : ""}await page.getByRole('button', {name:'Save'}).click();\n${check}\n`,
        ...(helper ? { "scripts/lib/checks.ts": helper } : {}),
      },
      { "src/app.ts": 'export const note = "Saved";\n' },
    );

    const report = createBehaviourReport(
      capture,
      reviewDeterministically(capture),
    );

    assert.equal(report.literalFindings?.[0]?.literal, "Saved for later");
    assert.match(renderReport(report), /Code and tests may disagree/);
  });
}

test("production text a root script imports still prevents a literal finding", (t) => {
  const { capture } = repository(
    t,
    {
      ".behaviorproof/config.json": JSON.stringify({
        playwrightImports: ["@playwright/test"],
        scripts: ["*-e2e.ts"],
      }),
      "src/app.ts": 'export const note = "Saved for later";\n',
      "src/messages.ts": 'export const saved = "Saved for later";\n',
      "save-e2e.ts": `import assert from 'node:assert/strict';\nimport { chromium } from 'playwright-core';\nimport { saved } from './src/messages';\nawait page.getByRole('button', {name:'Save'}).click();\nassert.equal(await page.getByRole('status').textContent(), 'Saved for later');\n`,
    },
    { "src/app.ts": 'export const note = "Saved";\n' },
  );

  assert.equal(
    createBehaviourReport(capture, reviewDeterministically(capture))
      .literalFindings,
    undefined,
  );
});

test("root production text a root script imports still prevents a literal finding", (t) => {
  const { capture } = repository(
    t,
    {
      ".behaviorproof/config.json": JSON.stringify({
        playwrightImports: ["@playwright/test"],
        scripts: ["*-e2e.ts"],
      }),
      "src/app.ts": 'export const note = "Saved for later";\n',
      "messages.ts": 'export const saved = "Saved for later";\n',
      "save-e2e.ts": `import assert from 'node:assert/strict';\nimport { chromium } from 'playwright-core';\nimport { saved } from './messages';\nawait page.getByRole('button', {name:'Save'}).click();\nassert.equal(await page.getByRole('status').textContent(), 'Saved for later');\n`,
    },
    { "src/app.ts": 'export const note = "Saved";\n' },
  );

  assert.equal(
    createBehaviourReport(capture, reviewDeterministically(capture))
      .literalFindings,
    undefined,
  );
});
