import assert from "node:assert/strict";
import { test } from "vitest";
import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { extractTestFacts } from "../src/extract.js";
import { createBehaviourReport } from "../src/policy.js";
import { renderReport } from "../src/report.js";
import type { CaptureArtifact, CatalogueEntry } from "../src/types.js";

const tests = extractTestFacts(
  "e2e/session.spec.ts",
  `import { test, expect } from '@playwright/test';
test('joins session', async ({ page }) => {
 await page.getByRole('button', { name: 'Join' }).click();
 await expect(page.getByText('Joined')).toBeVisible();
});`,
);

const entry = (key: string): CatalogueEntry => ({
  key,
  feature: "Sessions",
  given: "a session",
  when: "the user joins",
  then: ["joined"],
  testIds: [tests[0]!.id],
});

function record(
  base: CatalogueEntry[] | undefined,
  head: CatalogueEntry[],
  full = true,
) {
  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests, ...(base ? { catalogue: base } : {}) },
    head: { ref: "HEAD", tests: full ? tests : [], catalogue: head },
    testChanges: [],
    diffs: [],
    prBody: "",
    ...(full
      ? {
          githubChanges: [
            { path: ".github/settings.yml", status: "modified" as const },
          ],
        }
      : {}),
  };

  return createBehaviourReport(capture, reviewDeterministically(capture));
}

test("a pull request that adds catalogue entries says how many", () => {
  const report = record(
    undefined,
    Array.from({ length: 170 }, (_, i) => entry(`key-${i}`)),
  );

  const text = renderReport(report);
  assert.ok(text.includes("**Accepted behaviours:** 170 added"));
  assert.ok(!text.includes("0 wording changed"));
});

test("changed and removed entries are counted by key", () => {
  const report = record(
    [entry("changed"), entry("removed")],
    [{ ...entry("changed"), then: ["left"] }],
  );

  const json = JSON.parse(JSON.stringify(report));
  assert.deepEqual(json.catalogueChange, {
    added: [],
    changed: ["changed"],
    removed: ["removed"],
  });
  assert.ok(
    renderReport(report).includes(
      "**Accepted behaviours:** 1 wording changed · 1 removed",
    ),
  );
});

test("a change to an entry's test IDs alone is not a wording change", () => {
  const report = record(
    [entry("kept")],
    [{ ...entry("kept"), testIds: ["new-test"] }, entry("new")],
  );

  assert.deepEqual(JSON.parse(JSON.stringify(report)).catalogueChange, {
    added: ["new"],
    changed: [],
    removed: [],
  });
  assert.ok(!renderReport(report).includes("wording changed"));
  assert.equal(
    JSON.parse(
      JSON.stringify(
        record([entry("kept")], [{ ...entry("kept"), testIds: ["new-test"] }]),
      ),
    ).catalogueChange,
    undefined,
  );
});

test("report.json carries the counts even when the record is one line", () => {
  const report = record(undefined, [entry("new")]);

  const quietCapture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [] },
    head: { ref: "HEAD", tests: [] },
    testChanges: [],
    diffs: [],
    prBody: "",
  };

  const quiet = createBehaviourReport(
    quietCapture,
    reviewDeterministically(quietCapture),
  );

  const counts = JSON.parse(JSON.stringify(report)).catalogueChange;

  assert.deepEqual(counts, { added: ["new"], changed: [], removed: [] });
  assert.equal(
    renderReport({ ...quiet, catalogueChange: counts }),
    renderReport(quiet),
  );
});
