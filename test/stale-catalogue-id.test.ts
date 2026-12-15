import assert from "node:assert/strict";
import { test } from "vitest";
import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { extractTestFacts } from "../src/extract.js";
import { createBehaviourReport } from "../src/policy.js";
import { renderReport } from "../src/report.js";
import type { TestResults } from "../src/fact-proof.js";
import type { CaptureArtifact, TestFact } from "../src/types.js";

// #605 part 1: an accepted entry names two tests and the pull request deletes
// one. The other still proves the entry, so the record must not say the
// behaviour is no longer pinned or that nothing proves it.

function fact(title: string, check = true): TestFact {
  return extractTestFacts(
    "e2e/account.spec.ts",
    `
    import { test, expect } from "@playwright/test";
    test(${JSON.stringify(title)}, async ({ page }) => {
      await page.goto("/account");
      await page.getByRole("button", { name: "Show balance" }).click();
      ${check ? 'await expect(page.getByText("Balance")).toBeVisible();' : ""}
    });
  `,
  )[0]!;
}

const deleted = fact("shows the account balance");
const survivor = fact("shows the balance after a reload");

function deleting(head: TestFact[]): CaptureArtifact {
  const entry = {
    key: "account balance",
    feature: "Account",
    given: "the customer has an account",
    when: "the customer opens the balance",
    then: ["the balance appears"],
    testIds: [deleted.id, survivor.id],
  };

  return {
    schemaVersion: 1,
    base: { ref: "base", tests: [deleted, survivor], catalogue: [entry] },
    head: { ref: "head", tests: head, catalogue: [entry] },
    testChanges: [
      {
        path: deleted.path,
        testId: deleted.id,
        title: deleted.title,
        status: "deleted",
      },
    ],
    prBody: "## Behaviour changes\n\nNone\n\n## E2E support changes\n\nNone",
    diffs: [],
  };
}

function render(artifact: CaptureArtifact, results?: TestResults) {
  const report = createBehaviourReport(
    artifact,
    reviewDeterministically(artifact, results),
    results,
  );

  const markdown = renderReport(report);

  return {
    report,
    markdown,
    counts:
      markdown
        .split("\n")
        .find((line) => line.startsWith("- **Change counts:**")) ?? "",
  };
}

test("a deleted test whose accepted entry another test still proves is not called unpinned", () => {
  const { report, markdown, counts } = render(deleting([survivor]));

  assert.doesNotMatch(
    markdown,
    /no longer exist|Behaviours no longer pinned|no longer proves|nothing in the head suite proves now|unpinned/,
  );
  assert.ok(
    report.gaps.some(
      ({ description }) =>
        description ===
        `Accepted behaviour account balance references test ID ${deleted.id}, which this PR deleted; “${survivor.title}” still proves it, so accept the regenerated catalogue to drop the ID.`,
    ),
    report.gaps.map(({ description }) => description).join("\n"),
  );
  assert.match(
    markdown,
    /^### 🗑️ Deleted tests whose behaviour is still pinned — 1$/m,
  );
  assert.ok(
    markdown.includes(
      `- Still pinned by “${survivor.title}”: **given** the customer has an account, **when** the customer opens the balance, **then** the balance appears.\n  <sub>\`e2e/account.spec.ts:3\` — "${deleted.title}" · deleted</sub>`,
    ),
    markdown,
  );
  assert.equal(counts, "- **Change counts:** **1 deleted test still pinned**");
});

test("with both tests deleted, the record says the behaviour is no longer pinned", () => {
  const { markdown } = render({
    ...deleting([]),
    testChanges: [deleted, survivor].map((item) => ({
      path: item.path,
      testId: item.id,
      title: item.title,
      status: "deleted" as const,
    })),
  });

  assert.match(markdown, /references E2E test ID\(s\) that no longer exist/);
  assert.match(markdown, /^### ❌ Behaviours no longer pinned — 2$/m);
});

test("with a surviving test that checks nothing, the record says the behaviour is no longer pinned", () => {
  const unchecked = fact(survivor.title, false);

  const { markdown } = render({
    ...deleting([unchecked]),
    base: {
      ...deleting([unchecked]).base,
      tests: [deleted, unchecked],
    },
  });

  assert.match(markdown, /references E2E test ID\(s\) that no longer exist/);
  assert.match(markdown, /^### ❌ Behaviours no longer pinned — 1$/m);
  assert.doesNotMatch(markdown, /still pinned/);
});

test("with a second accepted entry that only the deleted test proved, the record says that behaviour is no longer pinned", () => {
  const artifact = deleting([survivor]);

  const only = {
    ...artifact.head.catalogue![0]!,
    key: "account balance on open",
    testIds: [deleted.id],
  };

  const { report, markdown } = render({
    ...artifact,
    base: { ...artifact.base, catalogue: [...artifact.base.catalogue!, only] },
    head: { ...artifact.head, catalogue: [...artifact.head.catalogue!, only] },
  });

  assert.match(
    markdown,
    /Accepted catalogue behaviour account balance on open references E2E test ID\(s\) that no longer exist/,
  );
  assert.ok(
    report.gaps.some(({ description }) =>
      description.startsWith(
        "Accepted behaviour account balance references test ID",
      ),
    ),
  );
  // Each entry is decided with its own proof (#678): the second entry lost
  // its only test, while the first is still pinned by the one left in it.
  assert.match(markdown, /^### ❌ Behaviours no longer pinned — 1$/m);
  assert.match(
    markdown,
    /^### 🗑️ Deleted tests whose behaviour is still pinned — 1$/m,
  );
});

test("with the regenerated catalogue accepted in the same pull request, the behaviour is still pinned by the test left in its entry", () => {
  const artifact = deleting([survivor]);
  const [entry] = artifact.head.catalogue!;

  const { report, markdown, counts } = render({
    ...artifact,
    head: {
      ...artifact.head,
      catalogue: [{ ...entry!, testIds: [survivor.id] }],
    },
  });

  assert.doesNotMatch(
    markdown,
    /no longer exist|Behaviours no longer pinned|no longer proves|nothing in the head suite proves now|unpinned/,
  );
  assert.ok(
    markdown.includes(
      `- Still pinned by “${survivor.title}”: **given** the customer has an account, **when** the customer opens the balance, **then** the balance appears.`,
    ),
    markdown,
  );
  assert.equal(counts, "- **Change counts:** **1 deleted test still pinned**");
  assert.ok(
    report.changeRecords.some(
      (record) => record.stillProvenBy?.title === survivor.title,
    ),
  );
});

test("with the regenerated catalogue accepted and the entry left to another key, the behaviour is no longer pinned", () => {
  const artifact = deleting([survivor]);
  const [entry] = artifact.head.catalogue!;

  const { markdown } = render({
    ...artifact,
    head: {
      ...artifact.head,
      catalogue: [
        { ...entry!, key: "reloaded balance", testIds: [survivor.id] },
      ],
    },
  });

  assert.match(markdown, /^### ❌ Behaviours no longer pinned — 1$/m);
  assert.doesNotMatch(markdown, /still pinned/);
});

// A surviving test that needs results keeps the behaviour pinned only when
// its results passed. Failed or missing results leave it not proven.
for (const outcome of ["passed", "failed", "missing"] as const)
  test(`with a surviving test that needs results, ${outcome} results ${outcome === "passed" ? "keep" : "do not keep"} the behaviour pinned`, () => {
    const waiting = { ...survivor, needsResults: true as const };
    const artifact = deleting([waiting]);

    const { markdown } = render(
      { ...artifact, base: { ...artifact.base, tests: [deleted, waiting] } },
      {
        readable: true,
        rows: outcome === "missing" ? [] : [{ testId: waiting.id, outcome }],
      },
    );

    if (outcome === "passed") {
      assert.match(
        markdown,
        /^### 🗑️ Deleted tests whose behaviour is still pinned — 1$/m,
      );
      assert.doesNotMatch(
        markdown,
        /no longer exist|Behaviours no longer pinned/,
      );
    } else {
      assert.match(
        markdown,
        /references E2E test ID\(s\) that no longer exist/,
      );
      assert.match(markdown, /^### ❌ Behaviours no longer pinned — 1$/m);
      assert.doesNotMatch(markdown, /still pinned/);
    }
  });
