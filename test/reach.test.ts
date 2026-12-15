import assert from "node:assert/strict";
import { test } from "vitest";

import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { extractTestFacts } from "../src/extract.js";
import { createBehaviourReport } from "../src/policy.js";
import { renderReport } from "../src/report.js";
import type { CaptureArtifact, CatalogueEntry } from "../src/types.js";
import { resolveReach } from "../src/reach.js";

const MAP = {
  "src/sessions/": ["session-list", "join"],
  "src/sessions/live/": ["live-view", "join"],
  "src/billing/": ["invoice"],
};

test("a path reaches the union of the keys of every prefix it sits under", () => {
  assert.deepEqual(resolveReach("src/sessions/live/view.ts", MAP), [
    "join",
    "live-view",
    "session-list",
  ]);
  assert.deepEqual(resolveReach("src/sessions/list.ts", MAP), [
    "join",
    "session-list",
  ]);
});

test("a path under no prefix reaches nothing, and prefixes are plain string prefixes", () => {
  assert.deepEqual(resolveReach("src/other.ts", MAP), []);
  assert.deepEqual(resolveReach("lib/src/sessions/list.ts", MAP), []);
  assert.deepEqual(resolveReach("src/sessions-old/list.ts", MAP), []);
  assert.deepEqual(resolveReach("src/sessions/list.ts", {}), []);
});

const SUITE = `import { expect, test } from "@playwright/test";

test("shows the session list", async ({ page }) => {
  await page.goto("/sessions");
  await expect(page.getByRole("list", { name: "Sessions" })).toBeVisible();
});

test("shows an error page for a broken link", async ({ page }) => {
  await page.goto("/sessions/broken");
  await expect(page.getByRole("heading", { name: "Error" })).toBeVisible();
});

test("shows the session heading", async ({ page }) => {
  await page.goto("/sessions/live");
  await expect(page.getByRole("heading", { name: "Live" })).toBeVisible();
});
`;

const facts = extractTestFacts("e2e/sessions.spec.ts", SUITE);

// SAFETY: SUITE has three tests in list, broken-link, heading order.
const [listTest, brokenTest, headingTest] = facts as [
  (typeof facts)[0],
  (typeof facts)[0],
  (typeof facts)[0],
];

const catalogue: CatalogueEntry[] = [
  {
    key: "session-list",
    feature: "Finding a session",
    given: "the user is signed in",
    when: "the user opens the sessions page",
    then: ["the list of sessions is visible"],
    testIds: [listTest.id],
  },
  {
    key: "broken-link",
    feature: "Joining a session",
    given: "a session link is broken",
    when: "the user opens it",
    then: ["an error page is shown"],
    testIds: [brokenTest.id],
  },
  {
    key: "session-heading",
    feature: "Finding a session",
    given: "the user opens a live session",
    when: "the page loads",
    then: ["the session heading is visible"],
    testIds: [headingTest.id],
  },
];

function reachCapture(
  overrides: Partial<CaptureArtifact> = {},
  maps: {
    head?: Record<string, string[]>;
    base?: Record<string, string[]>;
  } = {
    head: {
      "src/sessions/": ["session-list", "session-heading"],
      "src/links/": ["broken-link"],
      "src/typo/": ["no-such-key"],
    },
    base: {
      "src/sessions/": ["session-list"],
      "src/old/": ["broken-link"],
    },
  },
): CaptureArtifact {
  return {
    schemaVersion: 1,
    base: {
      ref: "main",
      tests: facts,
      catalogue,
      ...(maps.base ? { reach: maps.base } : {}),
    },
    head: {
      ref: "HEAD",
      tests: facts,
      catalogue,
      ...(maps.head ? { reach: maps.head } : {}),
    },
    testChanges: [],
    prBody: "## Behaviour changes\n\nNone\n",
    diffs: [],
    codeChanges: [
      { path: "src/links/parse.ts", status: "modified" },
      { path: "src/other.ts", status: "modified" },
      { path: "src/sessions/list.ts", status: "modified" },
      { path: "src/typo/x.ts", status: "added" },
    ],
    ...overrides,
  };
}

const report = (capture: CaptureArtifact) =>
  createBehaviourReport(capture, reviewDeterministically(capture));

test("report.json names what each changed path reaches, the unmapped paths, unknown keys, and the map change", () => {
  const code = report(reachCapture()).code!;
  assert.deepEqual(code.reach, [
    { path: "src/links/parse.ts", keys: ["broken-link"] },
    { path: "src/other.ts", keys: [] },
    { path: "src/sessions/list.ts", keys: ["session-heading", "session-list"] },
    // Its only key is not in the catalogue, so it reaches no known behaviour.
    { path: "src/typo/x.ts", keys: [] },
  ]);
  assert.deepEqual(code.unmapped, ["src/other.ts", "src/typo/x.ts"]);
  assert.deepEqual(code.unknownKeys, [
    { key: "no-such-key", prefixes: ["src/typo/"] },
  ]);
  assert.deepEqual(code.mapChange, {
    added: [
      { prefix: "src/links/", keys: ["broken-link"] },
      { prefix: "src/typo/", keys: ["no-such-key"] },
    ],
    removed: [{ prefix: "src/old/", keys: ["broken-link"] }],
    changed: [
      {
        prefix: "src/sessions/",
        keys: ["session-list", "session-heading"],
        previousKeys: ["session-list"],
      },
    ],
  });
});

test("a behaviour under changed code with an unchanged test is placed under changed code, in catalogue order", () => {
  const code = report(reachCapture()).code!;
  assert.deepEqual(code.behaviours, [
    {
      key: "session-list",
      feature: "Finding a session",
      statement:
        "Given the user is signed in, when the user opens the sessions page, then the list of sessions is visible.",
      paths: ["src/sessions/list.ts"],
      tests: [
        {
          path: "e2e/sessions.spec.ts",
          line: listTest.line,
          title: "shows the session list",
        },
      ],
    },
    {
      key: "broken-link",
      feature: "Joining a session",
      statement:
        "Given a session link is broken, when the user opens it, then an error page is shown.",
      paths: ["src/links/parse.ts"],
      tests: [
        {
          path: "e2e/sessions.spec.ts",
          line: brokenTest.line,
          title: "shows an error page for a broken link",
        },
      ],
    },
    {
      key: "session-heading",
      feature: "Finding a session",
      statement:
        "Given the user opens a live session, when the page loads, then the session heading is visible.",
      paths: ["src/sessions/list.ts"],
      tests: [
        {
          path: "e2e/sessions.spec.ts",
          line: headingTest.line,
          title: "shows the session heading",
        },
      ],
    },
  ]);
});

test("a mapped behaviour whose code did not change is not listed", () => {
  const code = report(
    reachCapture({
      codeChanges: [{ path: "src/other.ts", status: "modified" }],
    }),
  ).code!;

  assert.deepEqual(code.behaviours, []);
  assert.deepEqual(code.unmapped, ["src/other.ts"]);
});

test("a behaviour whose test and code both changed stays with its test change and gains the code line", () => {
  const capture = reachCapture({
    testChanges: [
      {
        path: "e2e/sessions.spec.ts",
        status: "modified",
        testId: brokenTest.id,
        previousTestId: brokenTest.id,
        title: brokenTest.title,
        previousTitle: brokenTest.title,
      },
    ],
  });

  const result = report(capture);
  assert.deepEqual(
    result.code!.behaviours.map((behaviour) => behaviour.key),
    ["session-list", "session-heading"],
  );
  assert.deepEqual(result.changeRecords[0]!.codeChanged, [
    "src/links/parse.ts",
  ]);
});

test("a retitled test still counts as its behaviour's test changing", () => {
  const retitled = { ...listTest, id: "e2e/sessions.spec.ts::retitled" };

  const capture = reachCapture({
    head: {
      ref: "HEAD",
      tests: [retitled, brokenTest, headingTest],
      catalogue,
      reach: { "src/sessions/": ["session-list"] },
    },
    testChanges: [
      {
        path: "e2e/sessions.spec.ts",
        status: "modified",
        testId: retitled.id,
        previousTestId: listTest.id,
        title: "lists the sessions",
        previousTitle: listTest.title,
      },
    ],
    codeChanges: [{ path: "src/sessions/list.ts", status: "modified" }],
  });

  const result = report(capture);
  assert.deepEqual(result.code!.behaviours, []);
  assert.deepEqual(result.changeRecords[0]!.codeChanged, [
    "src/sessions/list.ts",
  ]);
});

test("a repository with no reach map reports all production code as reaching no known behaviour", () => {
  const code = report(reachCapture({}, {})).code!;
  assert.deepEqual(code.behaviours, []);
  assert.deepEqual(code.unmapped, [
    "src/links/parse.ts",
    "src/other.ts",
    "src/sessions/list.ts",
    "src/typo/x.ts",
  ]);
  assert.deepEqual(code.unknownKeys, []);
  assert.equal("mapChange" in code, false);
});

const assetChanges: CaptureArtifact["codeChanges"] = [
  { path: "src/other.ts", status: "modified" },
  { path: "src/evidence/collect.ts", status: "modified" },
  { path: ".github/workflows/ci.yml", status: "modified" },
  { path: ".husky/pre-commit", status: "modified" },
  { path: "evidence/pr-12/home.png", status: "modified" },
  { path: "evidence/baselines/home.json", status: "modified" },
  {
    path: "e2e/home.spec.ts-snapshots/home-chromium-darwin.png",
    status: "modified",
  },
  { path: "src/__snapshots__/list.test.ts.snap", status: "modified" },
  { path: "public/fonts/Inter.woff2", status: "modified" },
  { path: "public/logo.PNG", status: "modified" },
];

test("binary and evidence assets do not reach no known behaviour, and stay in report.json", () => {
  const code = report(reachCapture({ codeChanges: assetChanges }, {})).code!;
  assert.deepEqual(code.unmapped, [
    "src/other.ts",
    "src/evidence/collect.ts",
    ".github/workflows/ci.yml",
    ".husky/pre-commit",
  ]);
  assert.deepEqual(code.changes, assetChanges);
  assert.deepEqual(
    code.reach,
    assetChanges.map(({ path }) => ({ path, keys: [] })),
  );
});

test("the record and summary line count only the non-asset files", () => {
  // A map change opens the full record for the non-asset files.
  const capture = reachCapture(
    { codeChanges: assetChanges },
    { head: { "src/sessions/": ["session-list"] }, base: {} },
  );

  const markdown = renderReport(report(capture));
  assert.match(
    markdown,
    /^- BehaviorProof's settings link no accepted behaviour to this file: `.github\/workflows\/ci\.yml`$/m,
  );
  assert.match(
    markdown,
    /How to link app code to its tests.*\n {2}- `src\/other.ts`, `src\/evidence\/collect.ts`, `.husky\/pre-commit`/,
  );
  assert.match(
    markdown,
    /^- \*\*Change counts:\*\* \*\*4 changed files with no known behaviour\*\*$/m,
  );
  assert.match(markdown, /^\*\*.*\*\* · advisory$/m);
  assert.doesNotMatch(markdown, /evidence\/pr-12\/home\.png|-snapshots\//);
});

test("an asset under a reach prefix still reaches its behaviour", () => {
  const code = report(
    reachCapture(
      { codeChanges: [{ path: "public/logo.png", status: "modified" }] },
      {
        head: { "public/": ["session-list"] },
        base: { "public/": ["session-list"] },
      },
    ),
  ).code!;

  assert.deepEqual(
    code.behaviours.map(({ key, paths }) => ({ key, paths })),
    [{ key: "session-list", paths: ["public/logo.png"] }],
  );
  assert.deepEqual(code.unmapped, []);
});

test("a pull request that changes only assets still gets the code-only one-line record", () => {
  const result = report(
    reachCapture(
      {
        codeChanges: [{ path: "evidence/pr-12/home.png", status: "modified" }],
      },
      {},
    ),
  );

  assert.deepEqual(result.code!.unmapped, []);
  assert.match(
    renderReport(result),
    /Production code changed; no E2E proof changed\./,
  );
});

test("a pull request that changes only the reach map still gets a code block naming the change", () => {
  const code = report(reachCapture({ codeChanges: [] })).code!;
  assert.deepEqual(code.changes, []);
  assert.deepEqual(code.behaviours, []);
  assert.ok(code.mapChange);
  assert.equal("code" in report(reachCapture({ codeChanges: [] }, {})), false);
});

test("no reach input changes reviewRequired, hardFailure, or the hard-failure reasons", () => {
  const brokenChange = {
    path: "e2e/sessions.spec.ts",
    status: "modified" as const,
    testId: brokenTest.id,
    previousTestId: brokenTest.id,
    title: brokenTest.title,
    previousTitle: brokenTest.title,
  };

  for (const testChanges of [[], [brokenChange]]) {
    const gates = (capture: CaptureArtifact) => {
      const { reviewRequired, hardFailure, hardFailureReasons } =
        report(capture);

      return { reviewRequired, hardFailure, hardFailureReasons };
    };

    const without = gates(reachCapture({ testChanges, codeChanges: [] }, {}));
    // Every reach input at once: a map, a map change, an unknown key,
    // mapped code, and unmapped code.
    assert.deepEqual(gates(reachCapture({ testChanges })), without);
    assert.deepEqual(gates(reachCapture({ testChanges }, {})), without);
  }
});
