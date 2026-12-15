// A test the PR adds or edits that capture cannot read (#641). The record
// lists it under Unread test entries with its location and reason, counts it
// as a gap this PR opens, and never calls its spec file a test helper. An
// unread test the PR does not touch stays out of the record, as before.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "vitest";

import { parseCaptureArtifact } from "../src/artifact.js";
import { captureRepository } from "../src/capture.js";
import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { extractTestFacts } from "../src/extract.js";
import { createBehaviourReport } from "../src/policy.js";
import { renderReport } from "../src/report.js";
import { git } from "./action-harness.js";
import { tempDir } from "./temp-dir.js";

const SPEC = "e2e/checkout.spec.ts";
const OTHER = "e2e/legacy.spec.ts";
const DYNAMIC = "dynamic test title cannot be read statically";
const NO_TITLE = "test has no title, so it has no test ID";

const named = `import { test, expect } from '@playwright/test';
test('a guest pays for an order', async ({ page }) => {
  await page.goto('/checkout');
  await expect(page.getByText('Paid')).toBeVisible();
});
`;

const unreadTest = (title: string) => `test(${title}, async ({ page }) => {
  await page.goto('/checkout');
  await expect(page.getByText('Refunded')).toBeVisible();
});
`;

const secondNamed = `test('a member pays for an order', async ({ page }) => {
  await page.goto('/checkout');
  await expect(page.getByText('Paid')).toBeVisible();
});
`;

function put(repo: string, files: Record<string, string>) {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    writeFileSync(path.join(repo, file), text);
  }

  git(repo, ["add", "."]);
  git(repo, ["commit", "-qm", "fixture"]);

  return git(repo, ["rev-parse", "HEAD"]);
}

// The issue's base: one named test, an accepted catalogue and the config.
function fixture(t: TestContext, extra: Record<string, string> = {}) {
  const repo = tempDir(t, "bp-added-unread-");
  git(repo, ["init", "-q"]);
  git(repo, ["config", "user.name", "Test"]);
  git(repo, ["config", "user.email", "test@example.com"]);
  const fact = extractTestFacts(SPEC, named)[0]!;

  const base = put(repo, {
    [SPEC]: named,
    ".behaviorproof/catalogue.json": JSON.stringify([
      {
        key: "paid-order",
        feature: "Checkout",
        given: "an order is open",
        when: "the guest pays",
        then: ["the order is paid"],
        testIds: [fact.id],
      },
    ]),
    ".behaviorproof/config.json": JSON.stringify({
      playwrightImports: ["@playwright/test"],
    }),
    ...extra,
  });

  return { repo, base };
}

// Capture as the action does, read the artifact as the report does, and
// render the record.
function record(repo: string, base: string) {
  const capture = parseCaptureArtifact(
    JSON.parse(
      JSON.stringify(
        captureRepository({
          cwd: repo,
          baseRef: base,
          headRef: "HEAD",
          prBody: "## Behaviour changes\n\nNone. No app behaviour change.",
        }),
      ),
    ),
  );

  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
  );

  return {
    capture,
    report,
    text: renderReport(report, { enforcement: "advisory" }),
  };
}

const lineOf = (source: string, text: string) =>
  source.split("\n").findIndex((line) => line.includes(text)) + 1;

// The folded Unread test entries list, one line per entry.
const unreadList = (text: string) => {
  const lines = text.split("\n");
  const start = lines.indexOf("- **Unread test entries:**");

  if (start < 0) return undefined;
  const entries: string[] = [];

  for (const line of lines.slice(start + 1)) {
    if (!line.startsWith("  - ")) break;
    entries.push(line);
  }

  return entries;
};

for (const { name, title, reason } of [
  { name: "a dynamic title", title: "dynamicTitle", reason: DYNAMIC },
  { name: "an empty title", title: "''", reason: NO_TITLE },
]) {
  test(`a test with ${name} that the PR adds to a spec file is listed under Unread test entries, counted as this PR's gap, and its file is not called a test helper`, (t) => {
    const { repo, base } = fixture(t);
    const head = `${named}${unreadTest(title)}`;
    put(repo, { [SPEC]: head });

    const { capture, report, text } = record(repo, base);
    const line = lineOf(head, `test(${title},`);

    assert.deepEqual(capture.head.unparsed, [
      { path: SPEC, line, reason, changed: true, inSuite: true },
    ]);

    assert.deepEqual(
      capture.testChanges.filter((change) => change.path === SPEC),
      [],
    );

    assert.deepEqual(
      unreadList(text),
      [`  - \`${SPEC}:${line}\` — ${reason}`],
      text,
    );

    assert.doesNotMatch(text, /in tests this PR does not change/);
    assert.doesNotMatch(text, /test helper/i);
    assert.doesNotMatch(text, /not declared in the PR description/);
    assert.match(text, /\*\*Change counts:\*\* \*\*1 test file unread\*\*/);
    assert.match(text, /\*\*Whole suite:\*\* 1 test · 1 unread — /);
    assert.equal(report.hardFailureReasons.length, 0, text);
  });
}

test("two unread tests the PR adds to one spec file are both listed, and the file counts once", (t) => {
  const { repo, base } = fixture(t);
  const head = `${named}${unreadTest("dynamicTitle")}${unreadTest("''")}`;
  put(repo, { [SPEC]: head });

  const { text } = record(repo, base);

  assert.deepEqual(
    unreadList(text),
    [
      `  - \`${SPEC}:${lineOf(head, "test(dynamicTitle,")}\` — ${DYNAMIC}`,
      `  - \`${SPEC}:${lineOf(head, "test('',")}\` — ${NO_TITLE}`,
    ],
    text,
  );

  assert.match(text, /\*\*Change counts:\*\* \*\*1 test file unread\*\*/);
});

test("an unread test the PR edits, by changing its title, is listed under Unread test entries", (t) => {
  const { repo, base } = fixture(t, {
    [SPEC]: `${named}${unreadTest("dynamicTitle")}`,
  });

  const head = `${named}${unreadTest("otherTitle")}`;
  put(repo, { [SPEC]: head });

  const { text } = record(repo, base);

  assert.deepEqual(
    unreadList(text),
    [`  - \`${SPEC}:${lineOf(head, "test(otherTitle,")}\` — ${DYNAMIC}`],
    text,
  );
  assert.doesNotMatch(text, /test helper/i);
});

test("an unread test in a file the PR does not touch stays out of the record and stays a gap in tests this PR does not change", (t) => {
  const legacy = `${named.split("\n")[0]}\n${unreadTest("dynamicTitle")}`;
  const { repo, base } = fixture(t, { [OTHER]: legacy });
  put(repo, { [SPEC]: `${named}${secondNamed}` });

  const { capture, text } = record(repo, base);

  assert.deepEqual(capture.head.unparsed, [
    { path: OTHER, line: lineOf(legacy, "dynamicTitle"), reason: DYNAMIC },
  ]);
  assert.equal(unreadList(text), undefined, text);
  assert.match(text, /1 gap in tests this PR does not change/);
  assert.doesNotMatch(text, /test files? unread/);
});

test("an unread test the PR only moves down, by adding a named test above it, stays out of the record", (t) => {
  const { repo, base } = fixture(t, {
    [SPEC]: `${named}${unreadTest("dynamicTitle")}`,
  });

  const head = `${named}${secondNamed}${unreadTest("dynamicTitle")}`;
  put(repo, { [SPEC]: head });

  const { capture, text } = record(repo, base);

  assert.deepEqual(capture.head.unparsed, [
    { path: SPEC, line: lineOf(head, "dynamicTitle"), reason: DYNAMIC },
  ]);
  assert.equal(unreadList(text), undefined, text);
  assert.match(text, /1 gap in tests this PR does not change/);
});

const multiline = (title: string) => `test(
  ${title},
  async ({ page }) => {
    await page.goto('/checkout');
  },
);
`;

test("an unread test whose title the PR changes on a line below the call's opening line is listed under Unread test entries", (t) => {
  const { repo, base } = fixture(t, {
    [SPEC]: `${named}${multiline("dynamicTitle")}`,
  });

  const head = `${named}${multiline("otherTitle")}`;
  put(repo, { [SPEC]: head });

  const { text } = record(repo, base);

  assert.deepEqual(
    unreadList(text),
    [`  - \`${SPEC}:${head.split("\n").indexOf("test(") + 1}\` — ${DYNAMIC}`],
    text,
  );
  assert.doesNotMatch(text, /in tests this PR does not change/);
  assert.doesNotMatch(text, /test helper/i);
});

test("an unread test whose body alone the PR changes is listed under Unread test entries, and its file is not called a test helper", (t) => {
  const { repo, base } = fixture(t, {
    [SPEC]: `${named}${unreadTest("dynamicTitle")}`,
  });

  const head = `${named}${unreadTest("dynamicTitle").replace("Refunded", "Cancelled")}`;
  put(repo, { [SPEC]: head });

  const { text } = record(repo, base);

  assert.deepEqual(
    unreadList(text),
    [`  - \`${SPEC}:${lineOf(head, "test(dynamicTitle,")}\` — ${DYNAMIC}`],
    text,
  );
  assert.doesNotMatch(text, /in tests this PR does not change/);
  assert.doesNotMatch(text, /test helper/i);
});

test("an unread test the PR inserts above one with the same opening line is the one listed, at its own line", (t) => {
  const { repo, base } = fixture(t, {
    [SPEC]: `${named}${unreadTest("dynamicTitle")}`,
  });

  const inserted = unreadTest("dynamicTitle").replace("Refunded", "Cancelled");
  const head = `${named}${inserted}${unreadTest("dynamicTitle")}`;
  put(repo, { [SPEC]: head });

  const { capture, text } = record(repo, base);

  assert.deepEqual(
    unreadList(text),
    [`  - \`${SPEC}:${lineOf(head, "test(dynamicTitle,")}\` — ${DYNAMIC}`],
    text,
  );

  assert.deepEqual(
    capture.head.unparsed?.map(({ line, changed }) => ({ line, changed })),
    [
      { line: lineOf(head, "test(dynamicTitle,"), changed: true },
      { line: lineOf(head, "Refunded") - 2, changed: undefined },
    ],
  );
});

const onOneLine = (title: string) =>
  `setup(); test(${title}, async ({ page }) => { await page.goto('/checkout'); });\n`;

test("an unread test that shares its line with an earlier call is compared by its own call, so a changed title is listed", (t) => {
  const { repo, base } = fixture(t, {
    [SPEC]: `${named}${onOneLine("dynamicTitle")}`,
  });

  const head = `${named}${onOneLine("otherTitle")}`;
  put(repo, { [SPEC]: head });

  const { text } = record(repo, base);

  assert.deepEqual(
    unreadList(text),
    [`  - \`${SPEC}:${lineOf(head, "setup();")}\` — ${DYNAMIC}`],
    text,
  );
  assert.doesNotMatch(text, /test helper/i);
});

test("an unread test whose only change is a space inside a string is listed, and one only reindented is not", (t) => {
  const spaced = (text: string, indent: string) =>
    `test(dynamicTitle, async ({ page }) => {
${indent}await expect(page.getByText(${text})).toBeVisible();
});
`;

  const { repo, base } = fixture(t, {
    [SPEC]: `${named}${spaced("'a b'", "  ")}`,
  });

  put(repo, { [SPEC]: `${named}${spaced("'a b'", "      ")}` });
  const reindented = record(repo, base);

  assert.equal(unreadList(reindented.text), undefined, reindented.text);

  const head = `${named}${spaced("'a  b'", "  ")}`;
  put(repo, { [SPEC]: head });

  const { text } = record(repo, base);

  assert.deepEqual(
    unreadList(text),
    [`  - \`${SPEC}:${lineOf(head, "test(dynamicTitle,")}\` — ${DYNAMIC}`],
    text,
  );
});

const pairOnOneLine = (known: string, title: string) =>
  `test('${known}', async ({ page }) => { await page.goto('/'); }); test(${title}, async ({ page }) => { await page.goto('/checkout'); });\n`;

test("an unread test after a read test on the same line is compared by its own call: a changed title is listed, and a change to the read test leaves it unmarked", (t) => {
  const { repo, base } = fixture(t, {
    [SPEC]: `${named}${pairOnOneLine("a guest opens the shop", "oldTitle")}`,
  });

  put(repo, {
    [SPEC]: `${named}${pairOnOneLine("a guest opens the store", "oldTitle")}`,
  });
  const readChanged = record(repo, base);

  assert.equal(unreadList(readChanged.text), undefined, readChanged.text);
  assert.equal(readChanged.capture.head.unparsed?.[0]?.changed, undefined);

  const head = `${named}${pairOnOneLine("a guest opens the shop", "newTitle")}`;
  put(repo, { [SPEC]: head });

  const { text } = record(repo, base);

  assert.deepEqual(
    unreadList(text),
    [`  - \`${SPEC}:${lineOf(head, "newTitle")}\` — ${DYNAMIC}`],
    text,
  );
});

// A `test.skip(condition, description)` call is an annotation, not a test,
// so extraction lists only the test call on the line as unread.
const withAnnotation = (title: string, note: string, after: boolean) => {
  const call = `test(${title}, async ({ page }) => { await page.goto('/checkout'); });`;
  const skip = `test.skip(true, '${note}');`;

  return `${after ? `${call} ${skip}` : `${skip} ${call}`}\n`;
};

for (const { where, after } of [
  { where: "before", after: false },
  { where: "after", after: true },
]) {
  test(`an unread test that shares its line with a test.skip annotation ${where} it is compared by its own call: a changed title is listed, and a changed annotation leaves it unmarked`, (t) => {
    const { repo, base } = fixture(t, {
      [SPEC]: `${named}${withAnnotation("oldTitle", "maintenance", after)}`,
    });

    put(repo, {
      [SPEC]: `${named}${withAnnotation("oldTitle", "outage", after)}`,
    });
    const annotationChanged = record(repo, base);

    assert.equal(
      unreadList(annotationChanged.text),
      undefined,
      annotationChanged.text,
    );

    const head = `${named}${withAnnotation("newTitle", "maintenance", after)}`;
    put(repo, { [SPEC]: head });

    const { capture, text } = record(repo, base);

    assert.equal(capture.head.unparsed?.length, 1);
    assert.deepEqual(
      unreadList(text),
      [`  - \`${SPEC}:${lineOf(head, "newTitle")}\` — ${DYNAMIC}`],
      text,
    );
  });
}

const returning = (body: string) =>
  `test(dynamicTitle, async ({ page }) => {\n${body}\n});\n`;

test("an unread test whose only change is a line break after return, so it returns before navigating, is listed under Unread test entries", (t) => {
  const { repo, base } = fixture(t, {
    [SPEC]: `${named}${returning("  return page.goto('/checkout');")}`,
  });

  const head = `${named}${returning("  return\n    page.goto('/checkout');")}`;
  put(repo, { [SPEC]: head });

  const { text } = record(repo, base);

  assert.deepEqual(
    unreadList(text),
    [`  - \`${SPEC}:${lineOf(head, "test(dynamicTitle,")}\` — ${DYNAMIC}`],
    text,
  );
});

test("an unread test only reindented, or broken over lines inside a statement, stays out of the record", (t) => {
  const { repo, base } = fixture(t, {
    [SPEC]: `${named}${returning("  return page.goto('/checkout');")}`,
  });

  put(repo, {
    [SPEC]: `${named}${returning("        return page.goto(\n          '/checkout');")}`,
  });

  const { capture, text } = record(repo, base);

  assert.equal(unreadList(text), undefined, text);
  assert.equal(capture.head.unparsed?.[0]?.changed, undefined);
});

test("an unread test whose only change is a space inside a template literal is listed under Unread test entries", (t) => {
  const { repo, base } = fixture(t, {
    [SPEC]: `${named}${returning("  return page.goto(`/checkout/ ${id}`);")}`,
  });

  const head = `${named}${returning("  return page.goto(`/checkout/  ${id}`);")}`;
  put(repo, { [SPEC]: head });

  const { text } = record(repo, base);

  assert.deepEqual(
    unreadList(text),
    [`  - \`${SPEC}:${lineOf(head, "test(dynamicTitle,")}\` — ${DYNAMIC}`],
    text,
  );
});
