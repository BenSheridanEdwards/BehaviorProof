// A declaration whose Then has a negative word is proven only by its accepted
// catalogue entry (#636). When a test matches its words, the record names that
// test and the catalogue action, and says nothing about what the test asserts.
// Nothing about proof moves.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "vitest";
import { quietRecord } from "../src/report-headline.js";
import type { TestChange } from "../src/types.js";
import { descriptionUnread } from "../src/unread-evidence.js";
import { cases as cautionCases } from "./caution-cases.js";
import {
  CASES,
  addedCapture,
  basketTest,
  caseNamed,
  emptyBasket,
  ESCAPED,
  LONG_DECLARATION,
  LONG_PATH,
  LONG_TITLE,
  proofFacts,
  CLOUDPAY_DECLARATIONS,
  CLOUDPAY_PATH,
  recordOf,
} from "./negative-match-cases.js";

// SAFETY: This checked-in fixture holds what main (4ab39dc3) decided for the
// same cases: their counts, verdicts and whether the record fails. Two
// records' `declared` are now false: no declaration reaches those tests
// (#696). Since the gate reads the same rule as the badge, the payment-service
// suite with three "never" sentences also has a third undeclared-change reason.
const baseline = JSON.parse(
  readFileSync(
    new URL("./fixtures/negative-match-main.json", import.meta.url),
    "utf8",
  ),
) as Record<string, ReturnType<typeof proofFacts>>;

const everyCase = [
  ...CASES,
  ...cautionCases.map(({ name, artifact }) => ({
    name: `caution: ${name}`,
    capture: artifact,
  })),
];

test.each(everyCase)(
  "$name: proof counts, verdicts and the failure stay as on main",
  (item) => {
    const { report } = recordOf(item);

    assert.deepEqual(proofFacts(report), baseline[item.name]);
  },
);

// One rule decides "declared" for the badge and for the gate. So in every
// pinned case the changed tests with an undeclared badge are exactly the
// tests the gate names as having no matching intent in the PR description.
test.each(everyCase)(
  "$name: the undeclared badges and the gate name the same changed tests",
  (item) => {
    const { report } = recordOf(item);
    const unread = descriptionUnread(report);

    const label = (change: TestChange) =>
      change.title
        ? `"${change.title}" (${change.path})`
        : (change.testId ?? change.path);

    const badged = report.changeRecords.flatMap((record, index) =>
      !record.declared && !unread && !quietRecord(record)
        ? [label(item.capture.testChanges[index]!)]
        : [],
    );

    const named = report.hardFailureReasons.flatMap((reason) => {
      const found =
        /^Changed E2E test (.+) has no explicit matching intent in the PR description\.$/.exec(
          reason,
        );

      return found ? [found[1]!] : [];
    });

    assert.deepEqual(badged.sort(), named.sort());
  },
);

test("the baseline covers every case", () => {
  assert.deepEqual(
    Object.keys(baseline).sort(),
    everyCase.map(({ name }) => name).sort(),
  );
});

const TODAY =
  "BehaviorProof counts a negative outcome as proven only when its accepted catalogue entry links the test.";

const statement = (declaration: string) =>
  declaration.replace(/^Behaviour change: /, "");

// The two caution lines a negative declaration gets when a test matches it.
const named = (
  declaration: string,
  title: string,
  at: string,
  proof = "has no E2E proof",
) =>
  [
    `> - Declared behaviour “${statement(declaration)}” ${proof}.`,
    `> Test "${title}" (\`${at}\`) matches its words. BehaviorProof counts a negative outcome as proven only by an accepted catalogue entry. If this test checks it, accept a catalogue entry with this behaviour's wording that links this test.`,
  ].join("\n");

// Today's line, kept when no test matches.
const unnamed = (declaration: string, proof = "has no E2E proof") =>
  `> - Declared behaviour “${statement(declaration)}” ${proof}. ${TODAY}`;

const caution = (markdown: string) =>
  markdown.split("> [!CAUTION]\n")[1]?.split("\n\n")[0] ?? "";

// The caution section that opens with this heading.
const section = (markdown: string, heading: string) =>
  caution(markdown)
    .split("\n>\n")
    .find((part) => part.startsWith(`> **${heading}`));

// The caution line that names the test.
const namedLine = (section: string) =>
  section.split("\n").find((line) => line.startsWith("> Test ")) ?? "";

const UNPROVEN = "BehaviorProof found no E2E test that proves";

function rendered(name: string) {
  const { report, markdown } = recordOf(caseNamed(name));

  return { report, markdown, unproven: section(markdown, UNPROVEN) ?? "" };
}

const NOT_VISIBLE = emptyBasket("Checkout is not visible");
const BASKET = "a guest opens the empty basket";

test("a payment-service suite: each never declaration names the test that matches its words", () => {
  const { report, markdown, unproven } = rendered(
    "a payment-service suite: three never declarations",
  );

  assert.deepEqual(report.declarationProof, { declared: 5, proven: 2 });
  assert.match(
    markdown,
    /E2E tests prove 2 of 5 behaviours the PR says changed/,
  );

  for (const [index, title, line] of [
    [0, "on without a key takes the card reader and never connects", 19],
    [3, "custom gateway pays through the gateway the user added", 43],
    [4, "unusable custom gateway takes the card reader and never connects", 52],
  ] as const)
    assert.ok(
      unproven.includes(
        named(CLOUDPAY_DECLARATIONS[index]!, title, `${CLOUDPAY_PATH}:${line}`),
      ),
      unproven,
    );

  assert.ok(!unproven.includes(TODAY));
});

test("#610: a test that asserts Checkout is visible is named, and nothing says it checks the declaration", () => {
  const { report, unproven } = rendered(
    "#610: the test asserts Checkout is visible",
  );

  assert.deepEqual(report.declarationProof, { declared: 1, proven: 0 });
  assert.ok(
    unproven.includes(named(NOT_VISIBLE, BASKET, "e2e/basket.spec.ts:2")),
    unproven,
  );
  assert.doesNotMatch(
    namedLine(unproven),
    /\basserts?\b|assertions? check|\bproves?\b|\bagrees?\b/,
  );
});

// The record names the test whose words match; it does not read whether that
// test agrees with the declaration. Here the test asserts the opposite of the
// Then's positive part: the line stays neutral and the count does not move.
test('a test that asserts Checkout is hidden beside "Checkout is visible and no charge is made" is named neutrally', () => {
  const { report, markdown, unproven } = rendered(
    "mixed Then, the test contradicts the positive clause",
  );

  assert.deepEqual(report.declarationProof, { declared: 1, proven: 0 });
  assert.match(markdown, /E2E tests prove 0 of 1 declared behaviour/);
  assert.ok(
    unproven.includes(
      named(
        emptyBasket("Checkout is visible and no charge is made"),
        BASKET,
        "e2e/basket.spec.ts:2",
      ),
    ),
    unproven,
  );
  // The line about the test claims nothing about what it asserts.
  assert.doesNotMatch(
    namedLine(unproven),
    /\basserts?\b|assertions? check|\bproves?\b|\bagrees?\b/,
  );
});

// Each neighbour: the case, and whether its line names the test. `at` is the
// test it names; undefined keeps today's line.
const neighbours: [name: string, at: string | undefined][] = [
  ["the test asserts Checkout is hidden", "e2e/basket.spec.ts:2"],
  ["a negative state: unchecked", "e2e/basket.spec.ts:2"],
  ["a mixed positive and negative Then", "e2e/basket.spec.ts:2"],
  ["a negative word only inside quotes", "e2e/basket.spec.ts:2"],
  ["one negative declaration matches two tests", "e2e/basket.spec.ts:2"],
  ["a skipped and a running test match", "e2e/checkout.spec.ts:2"],
  ["the matching test's results passed", "e2e/basket.spec.ts:2"],
  ["base and head: the matching test changed", "e2e/basket.spec.ts:2"],
  ["Playwright", "e2e/basket.spec.ts:2"],
  ["Cucumber", "features/basket.feature:2"],
  ["Python unittest", `${CLOUDPAY_PATH}:52`],
  ["Swift XCUITest", "UITests/BasketUITests.swift:4"],
  ["script", "scripts/basket-e2e.ts:1"],
  ["#648: a different control", undefined],
  ["no test matches its words", undefined],
  ["the only matching test is skipped", undefined],
  ["the matching test's results failed", undefined],
  ["base only: the matching test was deleted", undefined],
  // The action names the wording and the link (round 1, finding 2).
  ["an entry links the test under different wording", "e2e/basket.spec.ts:2"],
  ["an entry has the wording but links a test that is gone", undefined],
];

test.each(neighbours)("%s: the line names %s", (name, at) => {
  const { capture } = caseNamed(name);
  const { unproven } = rendered(name);
  const declaration = capture.prBody.split("\n- ")[1]!;

  if (at === undefined) {
    assert.ok(unproven.includes(unnamed(declaration)), unproven);
    assert.doesNotMatch(unproven, /matches its words/);

    return;
  }

  const [path] = at.split(":");
  const test = capture.head.tests.find((fact) => fact.path === path)!;

  assert.ok(
    unproven.includes(named(declaration, test.title, at)),
    `${name}\n${unproven}`,
  );
});

test("two negative declarations that match one test each name it", () => {
  const { unproven } = rendered("two negative declarations match one test");

  for (const declaration of [
    NOT_VISIBLE,
    emptyBasket("Checkout never appears"),
  ])
    assert.ok(
      unproven.includes(named(declaration, BASKET, "e2e/basket.spec.ts:2")),
      unproven,
    );
});

test("negative words only in Given or When leave the outcome positive and proven, as on main", () => {
  const { report, markdown } = rendered(
    "negative words only in Given and When",
  );

  assert.deepEqual(report.declarationProof, { declared: 1, proven: 1 });
  assert.doesNotMatch(markdown, /negative outcome|matches its words/);
});

test("an accepted catalogue entry that links the test proves it, with no new line", () => {
  const { report, markdown } = rendered(
    "an accepted catalogue entry links the test",
  );

  assert.deepEqual(report.declarationProof, { declared: 1, proven: 1 });
  assert.equal(report.hardFailure, false);
  assert.doesNotMatch(markdown, /negative outcome|matches its words/);
});

test("an unread matching test cannot be named; #604 still decides the heading", () => {
  const unread = rendered("the matching test is unread");

  assert.ok(
    unread.unproven.includes(
      unnamed(NOT_VISIBLE, "has no E2E proof BehaviorProof could read"),
    ),
    unread.unproven,
  );

  // Another unread head test cannot supply the catalogue link, so the
  // declaration stays under the no-proof heading, with its test named.
  const other = rendered("another head test is unread, the matching test read");

  assert.ok(
    other.unproven.includes(named(NOT_VISIBLE, BASKET, "e2e/basket.spec.ts:2")),
    other.unproven,
  );
  assert.ok(
    !section(other.markdown, "This record is incomplete")?.includes(BASKET),
  );

  // With the head's tests capped, main gives the declaration no line at all.
  const capped = rendered("head tests capped, the matching test read");

  assert.doesNotMatch(capped.markdown, /negative outcome|matches its words/);
});

// Round 1, finding 3: the caution cuts each line at 400 characters. The test's
// citation gives way, the title first and then the path; the action is always
// whole.
const ACTION =
  "If this test checks it, accept a catalogue entry with this behaviour's wording that links this test.";

test.each([
  ["a long title", true, false],
  ["a long path", false, true],
  ["a long title and a long path", true, true],
  ["a long declaration and a long title", true, false],
] as const)(
  "%s: the citation gives way and the action is whole",
  (name, longTitle, longPath) => {
    const { report, unproven } = rendered(name);

    const line = unproven
      .split("\n")
      .find((text) => text.startsWith("> Test "))!;

    assert.deepEqual(report.declarationProof, { declared: 1, proven: 0 });
    assert.ok(line.endsWith(ACTION), line);
    // The whole emitted line, "> " included.
    assert.ok(line.length <= 400, `${line.length}`);
    assert.ok(line.startsWith('> Test "a guest opens the empty basket'), line);
    // A cut title ends with an ellipsis; a cut path keeps its end.
    assert.equal(/^> Test "[^"]*…" \(/.test(line), longTitle, line);
    assert.ok(!line.includes(LONG_TITLE), line);
    assert.equal(line.includes("(`…"), longPath, line);
    assert.ok(!line.includes(LONG_PATH), line);
    assert.ok(line.includes("basket.spec.ts:2`)"), line);
  },
);

test("a long declaration keeps its own cut on its own line", () => {
  const { unproven } = rendered("a long declaration and a long title");

  assert.ok(
    unproven.includes(
      `> - Declared behaviour “${LONG_DECLARATION.slice(0, 120)}`,
    ),
    unproven,
  );
});

// Round 2, finding 3: the budget counts the text the caution emits, escaping
// included, and a path keeps its code span whole.
test.each(ESCAPED.map(([name, title]) => [name, title] as const))(
  "rendered budget: %s: the emitted line fits and the action is whole",
  (name, title) => {
    const { unproven } = rendered(`rendered budget: ${name}`);

    const line = unproven
      .split("\n")
      .find((text) => text.startsWith("> Test "))!;

    const emitted = line.slice("> ".length);

    // The whole emitted line, "> " included.
    assert.ok(line.length <= 400, `${line.length}: ${line}`);
    assert.ok(emitted.endsWith(ACTION), emitted);
    assert.match(emitted, /^Test ".*" \(`[^`]+`\) matches its words\. /);
    assert.equal(
      /^Test "[^"]*…" \(/.test(emitted),
      (title?.length ?? 0) > 120,
      emitted,
    );
  },
);

// SAFETY: This checked-in fixture holds the hash of each record main
// (4ab39dc3) rendered with no negative-outcome line, with current change counts
// and, where its opening claims proof read from the test code, the line under
// it that says so (#724).
const records = JSON.parse(
  readFileSync(
    new URL("./fixtures/negative-match-main-records.json", import.meta.url),
    "utf8",
  ),
) as { case: string; sha256: string }[];

test.each(records)(
  "$case: a record with no negative-outcome line keeps its expected wording",
  ({ case: name, sha256 }) => {
    const item = everyCase.find((entry) => entry.name === name)!;

    assert.equal(
      createHash("sha256").update(recordOf(item).markdown).digest("hex"),
      sha256,
    );
  },
);

// The title fits in one pass: a title of over 8,000 characters, mostly escapable
// punctuation, is cut in milliseconds, and the whole emitted line stays in budget.
test("an 8,000-character punctuation-heavy title is cut in one pass and fits", () => {
  const title = `a guest opens the empty basket ${"*_[]<>|\\&!?".repeat(800)}`;

  const capture = addedCapture(
    [NOT_VISIBLE],
    [basketTest("expect(page.getByText('Checkout')).toBeVisible()", title)],
  );

  const started = performance.now();
  const { report, markdown } = recordOf({ name: "huge title", capture });
  const took = performance.now() - started;

  const line = markdown.split("\n").find((text) => text.startsWith("> Test "))!;

  assert.deepEqual(report.declarationProof, { declared: 1, proven: 0 });
  assert.ok(line.length <= 400, `${line.length}`);
  assert.ok(line.endsWith(ACTION), line);
  assert.match(line, /^> Test "a guest opens the empty basket[^"]*…" \(/);
  assert.ok(took < 500, `${Math.round(took)} ms`);
});

// #668: the record escapes the "&" that starts a character reference, so
// each one costs a character more. The line still fits and keeps its action.
test("a title full of character references is cut to fit with its action whole", () => {
  const title = `a guest opens the empty basket ${"&amp;&#38;&lt; ".repeat(200)}`;

  const capture = addedCapture(
    [NOT_VISIBLE],
    [basketTest("expect(page.getByText('Checkout')).toBeVisible()", title)],
  );

  const { markdown } = recordOf({ name: "references", capture });
  const line = markdown.split("\n").find((text) => text.startsWith("> Test "))!;

  assert.ok(line.length <= 400, `${line.length}`);
  assert.ok(line.endsWith(ACTION), line);
  assert.match(line, /^> Test "a guest opens the empty basket [^"]*…" \(/);
});
