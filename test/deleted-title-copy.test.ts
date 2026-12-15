import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "vitest";
import { run } from "../src/cli.js";
import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { extractTestFacts } from "../src/extract.js";
import { createBehaviourReport } from "../src/policy.js";
import { renderReport } from "../src/report.js";
import { readScriptTest } from "../src/script-tests.js";
import { tempDir } from "./temp-dir.js";
import { proofSignature, type TestResults } from "../src/fact-proof.js";
import type {
  CaptureArtifact,
  CatalogueEntry,
  TestChange,
  TestFact,
} from "../src/types.js";

// #620 and #678: one rule decides whether a deleted test's behaviour lost its
// proof. It lost it only when the test could prove at base and no head test
// proves the same evidence now: not the same test under a retitle, not
// another test its accepted entries name, and not a test with the same test
// body, actions and outcomes (policy's `proofSignature` and an equal
// `sourceHash`, which leaves out the title). "Now" is policy's rule: a
// test that needs results proves only once they passed. A shared title alone
// vouches for nothing. The review's gap, the "Behaviour changed" opening, the
// record's sections and the catalogue check all follow it.

const TITLE = "shows the account balance";

// The reviewer's gap for a lost behaviour, or policy's when no reviewer gap
// covers it.
const LOST =
  /lost its proof: the test that proved it was deleted|proved a behaviour that nothing in the head suite proves now/;

const CHANGED = /^\*\*Behaviour changed/m;
const UNPINNED = /^### ❌ Behaviours no longer pinned/m;
const STILL_PINNED = /^### 🗑️ Deleted tests whose behaviour is still pinned/m;
const PROVED_NOTHING = /^### 🗑️ Deleted tests that proved nothing — 1$/m;

// The catalogue check's hard failure for an accepted entry left with no
// test that proves it (#605).
const ENTRY_GONE = /references E2E test ID\(s\) that no longer exist/;

// Every test shows the balance unless `page` names another page, which
// makes it an unrelated test.
function fact(
  path: string,
  options: {
    skip?: boolean;
    title?: string;
    check?: boolean;
    page?: string;
  } = {},
): TestFact {
  const page = options.page ?? "account";
  const label = page === "account" ? "Balance" : `${page} heading`;

  const check =
    options.check === false
      ? ""
      : `await expect(page.getByText(${JSON.stringify(label)})).toBeVisible();`;

  return extractTestFacts(
    path,
    `
    import { test, expect } from "@playwright/test";
    test${options.skip ? ".skip" : ""}(${JSON.stringify(options.title ?? TITLE)}, async ({ page }) => {
      await page.goto(${JSON.stringify(`/${page}`)});
      await page.getByRole("button", { name: ${JSON.stringify(page === "account" ? "Show balance" : `Open ${page}`)} }).click();
      ${check}
    });
  `,
  )[0]!;
}

// A test that needs results, as a Cucumber scenario does.
function needingResults(item: TestFact): TestFact {
  return { ...item, needsResults: true };
}

function change(item: TestFact, status: TestChange["status"]): TestChange {
  return { path: item.path, testId: item.id, title: item.title, status };
}

function entry(...tests: TestFact[]): CatalogueEntry {
  return {
    key: "account balance",
    feature: "Account",
    given: "the customer has an account",
    when: "the customer opens the balance",
    then: ["the balance appears"],
    testIds: tests.map((item) => item.id),
  };
}

type Case = {
  base: TestFact[];
  head: TestFact[];
  changes: TestChange[];
  results?: TestResults;
  catalogue?: CatalogueEntry[];
};

function render(
  { base, head, changes, results, catalogue = [] }: Case,
  options: Parameters<typeof renderReport>[1] = {},
) {
  const input: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "base", tests: base, catalogue },
    head: { ref: "head", tests: head, catalogue },
    testChanges: changes,
    prBody: "## Behaviour changes\n\nNone\n\n## E2E support changes\n\nNone",
    diffs: [],
  };

  const assessment = reviewDeterministically(input, results);
  const report = createBehaviourReport(input, assessment, results);

  return {
    // The base tests the review says lost their proof.
    removed: assessment.behaviours
      .filter((behaviour) => behaviour.change === "removed")
      .flatMap((behaviour) => behaviour.baseTestIds),
    markdown: renderReport(report, options),
    lost: report.gaps.filter(({ description }) => LOST.test(description)),
    omitted: report.hardFailureReasons.filter((reason) =>
      reason.includes("omitted from the behaviour review"),
    ),
    entryGone: report.hardFailureReasons.some((reason) =>
      ENTRY_GONE.test(reason),
    ),
    gone: report.hardFailureReasons.filter((reason) => ENTRY_GONE.test(reason)),
  };
}

// One record never says a behaviour is still pinned while its catalogue
// check says the entry lost its test (#678).
function assertAgrees(markdown: string, entryGone: boolean) {
  assert.ok(
    !(entryGone && /- Still pinned by “/.test(markdown)),
    `"Still pinned" beside the catalogue's hard failure:\n${markdown}`,
  );
}

// The deleted test lost its proof: the gap, the opening and the section say
// so together.
function assertLost(input: Case, deleted: TestFact) {
  const { removed, markdown, lost, omitted, entryGone } = render(input);

  assertAgrees(markdown, entryGone);

  assert.deepEqual(removed, [deleted.id], markdown);
  assert.equal(lost.length, 1, markdown);
  assert.match(markdown, CHANGED);
  assert.match(markdown, /^### ❌ Behaviours no longer pinned — 1$/m);
  assert.doesNotMatch(markdown, STILL_PINNED);
  assert.deepEqual(omitted, []);
}

// Another head test still proves the deleted test's behaviour.
function assertKept(input: Case, by: TestFact, deletions = 1) {
  const { removed, markdown, lost, omitted, entryGone } = render(input);

  assert.equal(entryGone, false, markdown);

  assert.deepEqual(removed, [], markdown);
  assert.equal(lost.length, 0, markdown);
  assert.doesNotMatch(markdown, CHANGED);
  assert.doesNotMatch(markdown, UNPINNED);
  assert.match(
    markdown,
    new RegExp(
      `^### 🗑️ Deleted tests whose behaviour is still pinned — ${deletions}$`,
      "m",
    ),
  );
  assert.equal(
    markdown.split(`- Still pinned by “${by.title}”:`).length - 1,
    deletions,
    markdown,
  );
  assert.deepEqual(omitted, []);
}

// The deleted test could not prove at base, so it took no proof with it.
function assertProvedNothing(input: Case, missing: string) {
  const { removed, markdown, lost, omitted } = render(input);

  assert.ok(markdown.includes(` · deleted · ${missing}`), markdown);

  assert.deepEqual(removed, [], markdown);
  assert.equal(lost.length, 0, markdown);
  assert.doesNotMatch(markdown, CHANGED);
  assert.doesNotMatch(markdown, UNPINNED);
  assert.doesNotMatch(markdown, STILL_PINNED);
  assert.match(markdown, PROVED_NOTHING);
  assert.match(markdown, /1 deleted test that proved nothing/);
  assert.deepEqual(omitted, []);
}

// No test was deleted, so no deleted-test section renders.
function assertNothingDeleted(input: Case) {
  const { removed, markdown, lost, omitted } = render(input);

  assert.deepEqual(removed, [], markdown);
  assert.equal(lost.length, 0, markdown);
  assert.doesNotMatch(markdown, UNPINNED);
  assert.doesNotMatch(markdown, STILL_PINNED);
  assert.doesNotMatch(markdown, /proved nothing/);
  assert.deepEqual(omitted, []);
}

const deleted = fact("e2e/account.spec.ts");
const skippedCopy = fact("e2e/balance.spec.ts", { skip: true });

// --- #678's table: the deleted test never proved, or a twin still proves ---

// The same test body under another title, and an unrelated test (#678).
const twin = fact("e2e/twin.spec.ts", {
  title: "balance is visible after show",
});

const other = fact("e2e/settings.spec.ts", {
  title: "opens settings",
  page: "settings",
});

const skippedDeleted = fact("e2e/account.spec.ts", { skip: true });

test("#678 A0: a deleted test skipped at base, beside an unrelated test, proved nothing", () => {
  assertProvedNothing(
    {
      base: [skippedDeleted, other],
      head: [other],
      changes: [change(skippedDeleted, "deleted")],
    },
    "it was skipped at base",
  );
});

test("#678 A: deleting one of two same-title tests that were both skipped at base proved nothing", () => {
  assertProvedNothing(
    {
      base: [skippedDeleted, skippedCopy],
      head: [skippedCopy],
      changes: [change(skippedDeleted, "deleted")],
    },
    "it was skipped at base",
  );
});

test("#678 B0: a deleted test whose unchanged twin under another title still proves is still pinned by the twin", () => {
  assertKept(
    {
      base: [deleted, twin],
      head: [twin],
      changes: [change(deleted, "deleted")],
    },
    twin,
  );
});

test("#678 B: a skipped same-title copy beside an unchanged twin keeps the behaviour pinned by the twin", () => {
  assertKept(
    {
      base: [deleted, twin],
      head: [skippedCopy, twin],
      changes: [change(deleted, "deleted"), change(skippedCopy, "added")],
    },
    twin,
  );
});

test("#678 control: a deleted proving test with no twin, beside an unrelated test, is still lost", () => {
  assertLost(
    {
      base: [deleted, other],
      head: [other],
      changes: [change(deleted, "deleted")],
    },
    deleted,
  );
});

// --- A look-alike vouches only with the same test body (#678) ---

// Two checkout tests whose actions and outcomes read alike: only the coupon
// code they type differs, and the proof signature leaves values out.
function coupon(path: string, title: string, code: string): TestFact {
  return extractTestFacts(
    path,
    `
    import { test, expect } from "@playwright/test";
    test(${JSON.stringify(title)}, async ({ page }) => {
      await page.goto("/checkout");
      await page.getByLabel("Coupon").fill(${JSON.stringify(code)});
      await page.getByRole("button", { name: "Apply" }).click();
      await expect(page.getByText("Discount applied")).toBeVisible();
    });
  `,
  )[0]!;
}

// The deleted test beside a head test with another identity.
function lookAlike(gone: TestFact, stays: TestFact): Case {
  return {
    base: [gone, stays],
    head: [stays],
    changes: [change(gone, "deleted")],
  };
}

// The same test without its source hash, as a capture that could not read
// the body records it.
function withoutHash(item: TestFact): TestFact {
  const copy = { ...item };

  delete copy.sourceHash;

  return copy;
}

function assertLookAlike(gone: TestFact, stays: TestFact) {
  assert.equal(proofSignature(gone), proofSignature(stays));
  assert.notEqual(gone.id, stays.id);
}

const welcome = coupon(
  "e2e/welcome.spec.ts",
  "applies the welcome coupon",
  "WELCOME",
);

const loyalty = coupon(
  "e2e/loyalty.spec.ts",
  "applies the loyalty coupon",
  "LOYALTY",
);

test("#678 coupon pair: deleting the LOYALTY coupon test beside the WELCOME one loses its proof", () => {
  assertLookAlike(loyalty, welcome);
  assert.notEqual(loyalty.sourceHash, welcome.sourceHash);

  assertLost(lookAlike(loyalty, welcome), loyalty);
});

test("a same-signature look-alike with a different body leaves the deleted test lost", () => {
  const reworded = extractTestFacts(
    "e2e/twin.spec.ts",
    `
    import { test, expect } from "@playwright/test";
    test("balance is visible after show", async ({ page }) => {
      await page.goto("/account");
      await page.getByRole("button", { name: "Show balance" }).click();
      await page.waitForLoadState();
      await expect(page.getByText("Balance")).toBeVisible();
    });
  `,
  )[0]!;

  assertLookAlike(deleted, reworded);
  assert.notEqual(deleted.sourceHash, reworded.sourceHash);

  assertLost(lookAlike(deleted, reworded), deleted);
});

for (const [side, gone, stays] of [
  ["the deleted test has", withoutHash(deleted), twin],
  ["the look-alike has", deleted, withoutHash(twin)],
  ["both tests have", withoutHash(deleted), withoutHash(twin)],
] as const) {
  test(`a look-alike vouches for nothing when ${side} no source hash`, () => {
    assertLookAlike(gone, stays);

    assertLost(lookAlike(gone, stays), gone);
  });
}

// --- The deleted test could not prove at base ---

test("a deleted test that was skipped at base proved nothing", () => {
  const skipped = fact("e2e/account.spec.ts", { skip: true });

  assertProvedNothing(
    {
      base: [skipped],
      head: [],
      changes: [change(skipped, "deleted")],
    },
    "it was skipped at base",
  );
});

test("a deleted test whose skip state was unknown at base proved nothing", () => {
  const unknown = {
    ...deleted,
    skipUnknown: "in a suite that calls test.skip() only on some code paths",
  };

  assertProvedNothing(
    {
      base: [unknown],
      head: [],
      changes: [change(unknown, "deleted")],
    },
    "its skip state at base could not be read",
  );
});

test("a deleted test that never checked a result proved nothing", () => {
  const unchecked = fact("e2e/account.spec.ts", { check: false });

  assertProvedNothing(
    {
      base: [unchecked],
      head: [],
      changes: [change(unchecked, "deleted")],
    },
    "it never checked a result",
  );
});

// Results describe the head commit only, so a deleted test that needs them
// is judged by its base facts: it acted and checked, so its proof is lost,
// whatever a stray row for its ID says.
test("a deleted test that needs results lost its proof, even with a failed row for its ID", () => {
  const scenario = needingResults(deleted);

  assertLost(
    {
      base: [scenario],
      head: [],
      changes: [change(scenario, "deleted")],
      results: {
        readable: true,
        rows: [{ testId: scenario.id, outcome: "failed" }],
      },
    },
    scenario,
  );
});

// --- The deleted test proved, and its same-title head copy cannot (#620) ---

test("a deleted test whose only same-title head copy is skipped has lost its proof", () => {
  assertLost(
    {
      base: [deleted],
      head: [skippedCopy],
      changes: [change(deleted, "deleted"), change(skippedCopy, "added")],
    },
    deleted,
  );
});

test("a deleted test whose same-title copy was already skipped at base has lost its proof, and the copy is not", () => {
  assertLost(
    {
      base: [deleted, skippedCopy],
      head: [skippedCopy],
      changes: [change(deleted, "deleted")],
    },
    deleted,
  );
});

test("a deleted test whose only same-title head copy did not run has lost its proof", () => {
  const copy = needingResults(fact("e2e/balance.spec.ts"));

  assertLost(
    {
      base: [deleted],
      head: [copy],
      changes: [change(deleted, "deleted"), change(copy, "added")],
      results: { readable: true, rows: [] },
    },
    deleted,
  );
});

test("a deleted test whose same-title head copy failed has lost its proof", () => {
  const copy = needingResults(fact("e2e/balance.spec.ts"));

  assertLost(
    {
      base: [deleted],
      head: [copy],
      changes: [change(deleted, "deleted"), change(copy, "added")],
      results: {
        readable: true,
        rows: [{ testId: copy.id, outcome: "failed" }],
      },
    },
    deleted,
  );
});

test("a deleted test whose differently titled look-alike is skipped has lost its proof", () => {
  const skippedOther = fact("e2e/other.spec.ts", {
    skip: true,
    title: "opens the balance",
  });

  assertLost(
    {
      base: [deleted, skippedOther],
      head: [skippedOther],
      changes: [change(deleted, "deleted")],
    },
    deleted,
  );
});

// --- A head test still proves the behaviour ---

test("a deleted test whose same-title head copy runs and proves is still pinned by it", () => {
  const copy = fact("e2e/balance.spec.ts");

  assertKept(
    {
      base: [deleted],
      head: [copy],
      changes: [change(deleted, "deleted"), change(copy, "added")],
    },
    copy,
  );
});

test("a deleted test whose same-title head copy passed its results is still pinned by it", () => {
  const copy = needingResults(fact("e2e/balance.spec.ts"));

  assertKept(
    {
      base: [deleted],
      head: [copy],
      changes: [change(deleted, "deleted"), change(copy, "added")],
      results: {
        readable: true,
        rows: [{ testId: copy.id, outcome: "passed" }],
      },
    },
    copy,
  );
});

// A copy waiting for results proves nothing yet, so it pins nothing (#678).
test("a deleted test whose only same-title head copy still waits for results has lost its proof for now", () => {
  const copy = needingResults(fact("e2e/balance.spec.ts"));

  const input = {
    base: [deleted],
    head: [copy],
    changes: [change(deleted, "deleted"), change(copy, "added")],
  };

  assertLost(input, deleted);
  assert.match(
    render(input).markdown,
    /“shows the account balance” still waits for results/,
  );
});

test("a deleted test with two same-title head copies, one proving and one skipped, is still pinned by the one that proves", () => {
  const proving = fact("e2e/balance.spec.ts");
  const skipped = fact("e2e/reload.spec.ts", { skip: true });

  assertKept(
    {
      base: [deleted],
      head: [skipped, proving],
      changes: [
        change(deleted, "deleted"),
        change(skipped, "added"),
        change(proving, "added"),
      ],
    },
    proving,
  );
});

const survivor = fact("e2e/other.spec.ts", { title: "opens the balance" });

test("an accepted entry that links another head test keeps a deleted test's behaviour pinned beside a skipped same-title copy", () => {
  const linked = fact("e2e/other.spec.ts", { title: "lists the accounts" });

  assertKept(
    {
      base: [deleted, linked],
      head: [linked, skippedCopy],
      changes: [change(deleted, "deleted"), change(skippedCopy, "added")],
      catalogue: [entry(deleted, linked)],
    },
    linked,
  );
});

test("an unchanged look-alike with another title and an accepted entry keeps a deleted test's behaviour pinned", () => {
  assertKept(
    {
      base: [deleted, survivor],
      head: [survivor],
      changes: [change(deleted, "deleted")],
      catalogue: [entry(deleted, survivor)],
    },
    survivor,
  );
});

test("two deleted tests that share one surviving look-alike are both still pinned by it", () => {
  const second = fact("e2e/second.spec.ts", {
    title: "shows the balance again",
  });

  assertKept(
    {
      base: [deleted, second, survivor],
      head: [survivor],
      changes: [change(deleted, "deleted"), change(second, "deleted")],
    },
    survivor,
    2,
  );
});

// --- A shared title alone vouches for nothing (#678 round 1, blocker 1) ---

const details = fact("e2e/account.spec.ts", { title: "shows details" });

// The same title on an unchanged test that checks the address instead.
const address = fact("e2e/address.spec.ts", {
  title: "shows details",
  page: "address",
});

test("a deleted test whose unchanged same-title test checks something else has lost its proof", () => {
  assertLost(
    {
      base: [details, address],
      head: [address],
      changes: [change(details, "deleted")],
    },
    details,
  );
});

test("a deleted test whose unchanged same-title test has the same evidence is still pinned by it", () => {
  const same = fact("e2e/details.spec.ts", { title: "shows details" });

  assertKept(
    {
      base: [details, same],
      head: [same],
      changes: [change(details, "deleted")],
    },
    same,
  );
});

test("an accepted entry naming the deleted test and a same-title test with other evidence keeps the behaviour pinned by that test", () => {
  assertKept(
    {
      base: [details, address],
      head: [address],
      changes: [change(details, "deleted")],
      catalogue: [entry(details, address)],
    },
    address,
  );
});

test("an accepted entry naming only the deleted test leaves it lost beside a same-title test with the same evidence", () => {
  const same = fact("e2e/details.spec.ts", { title: "shows details" });

  const { markdown, entryGone } = render({
    base: [details, same],
    head: [same],
    changes: [change(details, "deleted")],
    catalogue: [entry(details)],
  });

  assert.equal(entryGone, true, markdown);
  assert.match(markdown, /^### ❌ Behaviours no longer pinned — 1$/m);
  assert.doesNotMatch(markdown, STILL_PINNED);
});

// --- A survivor proves now only with the results policy needs (blocker 2) ---

// An accepted entry names the deleted test and a survivor that needs results:
// no results file, an unreadable one, or one whose row passed or failed.
function linkedSurvivor(outcome?: "unreadable" | "passed" | "failed") {
  const survivor = needingResults(
    fact("e2e/linked.spec.ts", { title: "lists the accounts", page: "list" }),
  );

  const results: TestResults =
    outcome === undefined
      ? undefined
      : outcome === "unreadable"
        ? { readable: false }
        : { readable: true, rows: [{ testId: survivor.id, outcome }] };

  return {
    survivor,
    input: {
      base: [deleted, survivor],
      head: [survivor],
      changes: [change(deleted, "deleted")],
      catalogue: [entry(deleted, survivor)],
      results,
    },
  };
}

test("a survivor still waiting for results never reads as still pinned beside the catalogue's hard failure", () => {
  const { input } = linkedSurvivor();
  const { markdown, entryGone } = render(input);

  assert.equal(entryGone, true, markdown);
  assert.doesNotMatch(markdown, /Still pinned by/);
  assert.match(markdown, /“lists the accounts” still waits for results/);
  assertLost(input, deleted);
});

test("a survivor whose results file could not be read pins nothing", () => {
  assertLost(linkedSurvivor("unreadable").input, deleted);
});

test("a survivor whose results passed keeps the behaviour pinned, with no hard failure", () => {
  const { input, survivor } = linkedSurvivor("passed");

  assertKept(input, survivor);
});

test("a survivor whose results failed pins nothing, beside the catalogue's hard failure", () => {
  const { input } = linkedSurvivor("failed");
  const { markdown, entryGone } = render(input);

  assert.equal(entryGone, true, markdown);
  assert.doesNotMatch(markdown, /still waits for results/);
  assertLost(input, deleted);
});

// The report command resolves the base ref to the commit capture read the
// base tests at, and links a deleted script there; without the refs it
// names the place with no link.
test("the report command links a deleted script to the base commit it resolves", async (t) => {
  const cwd = tempDir(t, "behaviorproof-deleted-link-");

  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();

  git("init", "-q", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.invalid");
  mkdirSync(path.join(cwd, ".behaviorproof"));
  mkdirSync(path.join(cwd, "scripts"));

  writeFileSync(
    path.join(cwd, ".behaviorproof/config.json"),
    JSON.stringify({ scripts: ["scripts/*-e2e.ts"] }),
  );

  writeFileSync(
    path.join(cwd, "scripts/settings-e2e.ts"),
    `${SCRIPT_IMPORTS}const page = await (await chromium.launch()).newPage(); await page.click('#save'); assert.ok(await page.isVisible('#saved'));\n`,
  );

  git("add", ".");
  git("commit", "-qm", "base");
  const base = git("rev-parse", "HEAD");
  git("rm", "-q", "scripts/settings-e2e.ts");
  git("commit", "-qm", "head");
  const head = git("rev-parse", "HEAD");
  const body = path.join(cwd, "body.md");
  const capture = path.join(cwd, "capture.json");

  writeFileSync(
    body,
    "## Behaviour changes\n\nNone\n\n## E2E support changes\n\nNone\n",
  );

  const report = async (out: string, refs: string[]) => {
    const args = ["--agent", "none", "--head-sha", head, ...refs];

    const code = await run([
      "report",
      "--capture",
      capture,
      "--out",
      out,
      ...args,
    ]);

    assert.equal(code, 0);

    return readFileSync(path.join(out, "report.md"), "utf8");
  };

  assert.equal(
    await run([
      "capture",
      "--base",
      "HEAD~1",
      "--head",
      "HEAD",
      "--cwd",
      cwd,
      "--out",
      capture,
      "--pr-body-file",
      body,
    ]),
    0,
  );

  const linked = await report(path.join(cwd, "linked"), [
    "--repository",
    cwd,
    "--base",
    "HEAD~1",
    "--head",
    "HEAD",
  ]);

  assert.match(linked, /^### ❌ Behaviours no longer pinned — 1$/m);
  assert.match(
    linked,
    new RegExp(`\\.\\./blob/${base}/scripts/settings-e2e\\.ts`),
  );
  assert.doesNotMatch(linked, new RegExp(`blob/${head}/scripts`));

  const unlinked = await report(path.join(cwd, "unlinked"), []);

  assert.match(unlinked, /`scripts\/settings-e2e\.ts:1`/);
  assert.doesNotMatch(unlinked, /\.\.\/blob\/[^)]*settings-e2e/);
});

// --- Each accepted entry is decided and worded with its own proof (#678) ---

// An accepted entry with its own key and outcome, naming `tests`.
function keyed(key: string, outcome: string, ...tests: TestFact[]) {
  return { ...entry(...tests), key, then: [outcome] };
}

const opens = fact("e2e/opens.spec.ts", {
  title: "opens the balance",
  page: "open",
});

const reloads = fact("e2e/reload.spec.ts", {
  title: "reloads the balance",
  page: "reload",
});

// The record's section under `heading`, up to the next one.
function sectionOf(markdown: string, heading: string): string {
  return (
    markdown.split("\n### ").find((part) => part.startsWith(heading)) ?? ""
  );
}

test("a deleted test in two entries, the first lost and the second still proven, is lost only in the first entry's wording", () => {
  const input = {
    base: [deleted, opens],
    head: [opens],
    changes: [change(deleted, "deleted")],
    catalogue: [
      keyed("balance shown", "the balance appears", deleted),
      keyed("balance opened", "the balance opens", deleted, opens),
    ],
  };

  const { markdown, removed, gone } = render(input);
  const lost = sectionOf(markdown, "❌ Behaviours no longer pinned");
  const kept = sectionOf(markdown, "🗑️ Deleted tests whose behaviour");

  assert.deepEqual(removed, [deleted.id], markdown);
  assert.equal(gone.length, 1, markdown);
  assert.match(gone[0]!, /behaviour balance shown references/);
  assert.match(markdown, CHANGED);
  assert.match(lost, /^❌ Behaviours no longer pinned — 1$/m);
  assert.match(lost, /the balance appears/);
  assert.doesNotMatch(lost, /the balance opens/);
  assert.match(kept, /— 1$/m);
  assert.match(
    kept,
    /Still pinned by “opens the balance”: .*the balance opens/,
  );
  assert.doesNotMatch(kept, /the balance appears/);
});

test("a deleted test in two entries still proven by different tests credits each entry to its own test", () => {
  const { markdown, removed, entryGone } = render({
    base: [deleted, opens, reloads],
    head: [opens, reloads],
    changes: [change(deleted, "deleted")],
    catalogue: [
      keyed("balance opened", "the balance opens", deleted, opens),
      keyed("balance reloaded", "the balance reloads", deleted, reloads),
    ],
  });

  const kept = sectionOf(markdown, "🗑️ Deleted tests whose behaviour");

  assert.deepEqual(removed, [], markdown);
  assert.equal(entryGone, false, markdown);
  assert.doesNotMatch(markdown, UNPINNED);
  assert.match(kept, /— 2$/m);
  assert.match(
    kept,
    /Still pinned by “opens the balance”: .*the balance opens/,
  );
  assert.match(
    kept,
    /Still pinned by “reloads the balance”: .*the balance reloads/,
  );
  assert.doesNotMatch(kept, /“opens the balance”: .*the balance reloads/);
  assert.doesNotMatch(kept, /“reloads the balance”: .*the balance opens/);
});

test("a deleted test in two entries, the first proven and the second waiting, names the second entry's test as waiting", () => {
  const waiting = needingResults(reloads);

  const { markdown, gone } = render({
    base: [deleted, opens, waiting],
    head: [opens, waiting],
    changes: [change(deleted, "deleted")],
    catalogue: [
      keyed("balance opened", "the balance opens", deleted, opens),
      keyed("balance reloaded", "the balance reloads", deleted, waiting),
    ],
  });

  const lost = sectionOf(markdown, "❌ Behaviours no longer pinned");
  const kept = sectionOf(markdown, "🗑️ Deleted tests whose behaviour");

  // The hard failure and "Still pinned" name different entries.
  assert.equal(gone.length, 1, markdown);
  assert.match(gone[0]!, /behaviour balance reloaded references/);
  assert.match(lost, /the balance reloads/);
  assert.match(lost, /“reloads the balance” still waits for results/);
  assert.doesNotMatch(markdown, /“opens the balance” still waits/);
  assert.match(
    kept,
    /Still pinned by “opens the balance”: .*the balance opens/,
  );
});

// --- Each missing piece of evidence reads as itself (#678 round 1) ---

test("a deleted test that asserted but never acted as the user says so", () => {
  const idle = { ...deleted, interactions: [] };

  assertProvedNothing(
    { base: [idle], head: [], changes: [change(idle, "deleted")] },
    "it never acted as the user",
  );
});

test("a deleted test that neither acted nor checked says both", () => {
  const empty = { ...deleted, interactions: [], assertions: [] };

  assertProvedNothing(
    { base: [empty], head: [], changes: [change(empty, "deleted")] },
    "it never acted as the user or checked a result",
  );
});

// Script tests read by capture itself, as the review found them (#678).
const SCRIPT = "scripts/saved-basket-e2e.ts";

const SCRIPT_IMPORTS =
  "import assert from 'node:assert/strict';\nimport { chromium } from 'playwright-core';\n";

function script(body: string, path = SCRIPT): TestFact {
  return readScriptTest(path, SCRIPT_IMPORTS + body).facts[0]!;
}

test("a deleted exported script function that only clicks never checked a result", () => {
  const clicks = script(
    "export async function scenario(page) { await page.getByRole('button', { name: 'Save' }).click(); }",
  );

  assert.equal(clicks.guardOutcomesOnly, true);
  assert.deepEqual(clicks.assertions, []);
  assertProvedNothing(
    { base: [clicks], head: [], changes: [change(clicks, "deleted")] },
    "it never checked a result",
  );
});

test("a deleted script test whose only assertions are failure guards says so", () => {
  const guarded = readScriptTest(
    SCRIPT,
    'export function need(v){if(!v) throw new Error("missing");}',
  ).facts[0]!;

  assert.deepEqual(guarded.assertions, ["failure guard"]);
  assertProvedNothing(
    { base: [guarded], head: [], changes: [change(guarded, "deleted")] },
    "it only had failure guards, no checked result",
  );
});

test("a deleted script test whose checks read exports it never called says so", () => {
  const uncalled = script("export function scenario(){assert.ok(saved);}");

  assertProvedNothing(
    { base: [uncalled], head: [], changes: [change(uncalled, "deleted")] },
    "its checks read exported functions it never called",
  );
});

// --- A deleted test links to the base, where its file and line are ---

const BASE_SHA = "b".repeat(40);
const HEAD_SHA = "c".repeat(40);
const refs = { baseRef: BASE_SHA, headSha: HEAD_SHA };

// The provenance link of the record's script entry under `heading`.
function linkUnder(markdown: string, heading: string): string {
  const section = markdown
    .split("\n### ")
    .find((part) => part.startsWith(heading));

  return /\]\(\.\.\/blob\/(\w+)\//.exec(section ?? "")?.[1] ?? "";
}

const provingScript = script(
  "const page = await (await chromium.launch()).newPage(); await page.click('#save'); assert.ok(await page.isVisible('#saved'));",
);

test("a deleted script under Behaviours no longer pinned links to the base commit", () => {
  const { markdown } = render(
    {
      base: [provingScript],
      head: [],
      changes: [change(provingScript, "deleted")],
    },
    refs,
  );

  assert.equal(linkUnder(markdown, "❌ Behaviours no longer pinned"), BASE_SHA);
  assert.doesNotMatch(markdown, new RegExp(HEAD_SHA + "/scripts"));
});

test("a deleted script under Deleted tests that proved nothing links to the base commit", () => {
  const clicks = script(
    "export async function scenario(page) { await page.click('#save'); }",
  );

  const { markdown } = render(
    { base: [clicks], head: [], changes: [change(clicks, "deleted")] },
    refs,
  );

  assert.equal(
    linkUnder(markdown, "🗑️ Deleted tests that proved nothing"),
    BASE_SHA,
  );
});

test("a deleted script names its base place without a link when the base commit is unknown", () => {
  const { markdown } = render(
    {
      base: [provingScript],
      head: [],
      changes: [change(provingScript, "deleted")],
    },
    { headSha: HEAD_SHA },
  );

  assert.match(markdown, /`scripts\/saved-basket-e2e\.ts:\d+`/);
  assert.doesNotMatch(markdown, /\.\.\/blob\//);
});

test("a script test that moved files still links to the head commit", () => {
  const moved = script(
    "const page = await (await chromium.launch()).newPage(); await page.click('#save'); assert.ok(await page.isVisible('#saved'));",
    "scripts/moved-settings-e2e.ts",
  );

  const { markdown } = render(
    {
      base: [provingScript],
      head: [moved],
      changes: [
        {
          ...change(moved, "renamed"),
          previousPath: provingScript.path,
          previousTestId: provingScript.id,
        },
      ],
    },
    refs,
  );

  assert.match(markdown, new RegExp(`blob/${HEAD_SHA}/scripts/moved`));
  assert.doesNotMatch(markdown, new RegExp(BASE_SHA));
});

// --- The survivor search is linear in the suite (#678) ---

// Head tests are indexed by proof signature once per capture, so each
// deleted test costs about the same however many tests remain. A search of
// every head test for each deletion makes each one cost as much as the
// whole head suite, so the review grows with deletions times remaining tests.
//
// The test compares the same work at two sizes on the same machine, in the
// process's own CPU time. It judges the growth, not seconds, so neither a
// slow machine nor a busy one changes the answer. Twenty times the deletions
// cost the index about 3.4 times the CPU time; they cost the search of every
// head test about 20 times. The bound of 8 leaves room on both sides.
test("judging 1,000 deletions costs under 8 times the CPU time of 50 against the same 5,000 remaining tests", () => {
  const variant = (prefix: string, index: number): TestFact => ({
    ...deleted,
    id: `e2e/${prefix}${index}.spec.ts::${prefix}${index}`,
    path: `e2e/${prefix}${index}.spec.ts`,
    title: `${prefix} ${index}`,
    interactions: [`click ${prefix}${index}`],
  });

  const kept = Array.from({ length: 5_000 }, (_, index) =>
    variant("kept", index),
  );

  // The CPU milliseconds this process spends judging `count` deletions.
  const judge = (count: number) => {
    const gone = Array.from({ length: count }, (_, index) =>
      variant("gone", index),
    );

    const started = process.cpuUsage();

    const { removed } = render({
      base: [...gone, ...kept],
      head: kept,
      changes: gone.map((item) => change(item, "deleted")),
    });

    const used = process.cpuUsage(started);

    assert.equal(removed.length, count);

    return (used.user + used.system) / 1000;
  };

  // The small size runs before and after the large one. The cheaper of the
  // two leaves out the first run's warm-up.
  const before = judge(50);
  const large = judge(1_000);
  const small = Math.min(before, judge(50));
  const growth = large / small;

  assert.ok(
    growth < 8,
    `1,000 deletions took ${growth.toFixed(1)} times the CPU time of 50 (${large.toFixed(0)} ms against ${small.toFixed(0)} ms)`,
  );
});

// --- No test was deleted ---

test("an unchanged skipped test is neither lost nor a behaviour change", () => {
  const other = fact("e2e/other.spec.ts", { title: "opens settings" });

  assertNothingDeleted({
    base: [skippedCopy],
    head: [skippedCopy, other],
    changes: [change(other, "added")],
  });
});

test("a test whose own ID is still at head is not deleted when it becomes skipped", () => {
  const nowSkipped = fact("e2e/account.spec.ts", { skip: true });

  assertNothingDeleted({
    base: [deleted],
    head: [nowSkipped],
    changes: [change(nowSkipped, "modified")],
  });
});

test("a retitled test that is now skipped stays paired with its base test", () => {
  const retitled = fact("e2e/account.spec.ts", {
    skip: true,
    title: "shows the balance",
  });

  assertNothingDeleted({
    base: [deleted],
    head: [retitled],
    changes: [{ ...change(retitled, "modified"), previousTestId: deleted.id }],
  });
});

test("a test whose file was renamed keeps its pairing when the renamed copy is skipped", () => {
  assertNothingDeleted({
    base: [deleted],
    head: [skippedCopy],
    changes: [
      {
        ...change(skippedCopy, "renamed"),
        previousPath: deleted.path,
        previousTestId: deleted.id,
      },
    ],
  });
});
