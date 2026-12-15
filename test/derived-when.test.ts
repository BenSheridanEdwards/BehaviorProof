import assert from "node:assert/strict";
import { test } from "vitest";

import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { extractTestFacts } from "../src/extract.js";
import { createBehaviourReport } from "../src/policy.js";
import { proposedCatalogue } from "../src/proposed-catalogue.js";
import { renderReport } from "../src/report.js";
import { renderInventory } from "../src/inventory.js";
import { readScriptTest } from "../src/script-tests.js";
import type {
  BehaviourReport,
  CaptureArtifact,
  CatalogueEntry,
  TestFact,
} from "../src/types.js";

// The record shows a derived Playwright When as the user's actions. Keys,
// IDs, report.json statements and the proposed catalogue keep the
// title-based wording exactly as before, so the IDs below are main's.

const SIGN_IN_PATH = "tests/sign-in.spec.ts";
const SIGN_IN_TITLE = "a user who signs in sees a welcome heading";

const TITLE_STATEMENT =
  'Given the user starts at "/", when a user who signs in sees a welcome heading, then the "Welcome back" heading is visible.';

const ACTION_STATEMENT =
  'Given the user starts at "/", when the user fills the "Email" field and clicks the "Sign in" button, then the "Welcome back" heading is visible.';

function playwright(title: string, body: string): string {
  return `import { test, expect } from "@playwright/test";
test(${JSON.stringify(title)}, async ({ page }) => {
${body}
});`;
}

const SIGN_IN_BODY = `  await page.goto("/");
  await page.getByLabel("Email").fill("ada@example.com");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();`;

const SIGN_IN = playwright(SIGN_IN_TITLE, SIGN_IN_BODY);

function report(capture: CaptureArtifact): BehaviourReport {
  return createBehaviourReport(capture, reviewDeterministically(capture));
}

function added(
  tests: TestFact[],
  prBody = "## Behaviour changes\n\nNone",
  catalogue?: CatalogueEntry[],
): CaptureArtifact {
  return {
    schemaVersion: 1,
    base: { ref: "main", tests: [] },
    head: { ref: "HEAD", tests, ...(catalogue ? { catalogue } : {}) },
    testChanges: tests.map((fact) => ({
      path: fact.path,
      status: "added" as const,
      testId: fact.id,
      title: fact.title,
    })),
    prBody,
    diffs: [],
  };
}

function changed(
  base: TestFact,
  head: TestFact,
  catalogue: CatalogueEntry[],
): CaptureArtifact {
  return {
    schemaVersion: 1,
    base: { ref: "main", tests: [base], catalogue },
    head: { ref: "HEAD", tests: [head], catalogue },
    testChanges: [
      {
        path: head.path,
        status: "modified",
        testId: head.id,
        title: head.title,
        ...(base.id === head.id
          ? {}
          : { previousTestId: base.id, previousTitle: base.title }),
      },
    ],
    prBody: "## Behaviour changes\n\nNone",
    diffs: [],
  };
}

const signIn = () => extractTestFacts(SIGN_IN_PATH, SIGN_IN)[0]!;

function whenShown(title: string, body: string): string {
  const fact = extractTestFacts("tests/case.spec.ts", playwright(title, body));
  const record = renderReport(report(added(fact)));

  return /\*\*when\*\* (.*?), \*\*then\*\*/.exec(record)?.[1] ?? "";
}

test("the record shows a derived Playwright When as the user's actions", () => {
  const built = report(added([signIn()]));
  const record = renderReport(built);

  assert.match(
    record,
    /\*\*when\*\* the user fills the "Email" field and clicks the "Sign in" button, \*\*then\*\*/,
  );
  assert.match(
    record,
    /`tests\/sign-in\.spec\.ts:2` — "a user who signs in sees a welcome heading"/,
  );
  assert.doesNotMatch(record, /\*\*when\*\* a user who signs in/);
});

test("report.json, the key, the ID and the proposed catalogue keep the title wording", () => {
  const capture = added([signIn()]);
  const built = report(capture);
  const behaviour = built.behaviours[0]!;

  assert.equal(behaviour.statement, TITLE_STATEMENT);
  assert.equal(behaviour.when, SIGN_IN_TITLE);
  assert.equal(behaviour.key, "bp-07f49bca");
  assert.equal(behaviour.id, "BP-9DE3F0A8");
  assert.equal(built.changeRecords[0]?.now?.statement, TITLE_STATEMENT);
  assert.equal(proposedCatalogue(built, capture)[0]?.when, SIGN_IN_TITLE);
});

test("the inventory shows the action When for an unaccepted Playwright test", () => {
  const inventory = renderInventory({ ref: "HEAD", tests: [signIn()] });

  assert.match(inventory, /\*\*a user who signs in sees a welcome heading\*\*/);
  assert.ok(inventory.includes(ACTION_STATEMENT));
});

test("accepted wording is shown as accepted, never swapped for actions", () => {
  const capture = added([signIn()]);
  const catalogue = proposedCatalogue(report(capture), capture);
  const accepted = added([signIn()], undefined, catalogue);
  const record = renderReport(report(accepted));

  assert.match(
    record,
    /\*\*when\*\* a user who signs in sees a welcome heading/,
  );
  assert.ok(
    renderInventory({ ref: "HEAD", tests: [signIn()], catalogue }).includes(
      TITLE_STATEMENT,
    ),
  );
});

test("the derived When names three actions and counts the rest", () => {
  assert.equal(
    whenShown(
      "a user saves a full profile",
      `  await page.goto("/profile");
  await page.getByLabel("Name").fill("Ada");
  await page.getByLabel("City").fill("London");
  await page.getByLabel("Newsletter").check();
  await page.getByLabel("Bio").fill("Hello");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved")).toBeVisible();`,
    ),
    'the user fills the "Name" field, fills the "City" field, checks the "Newsletter" field and 2 more steps',
  );
});

test("the derived When keeps the title when an action would read wrongly", () => {
  const outcome = `  await expect(page.getByText("Done")).toBeVisible();`;

  const cases = {
    "no action": `  await page.goto("/");\n${outcome}`,
    conditional: `  await page.goto("/");
  const Banner = page.getByRole("button", { name: "Dismiss" });
  if (await Banner.isVisible()) await page.getByRole("button", { name: "Dismiss" }).click();
${outcome}`,
    "a step title": `  await test.step("sign in", async () => {
    await page.getByRole("button", { name: "Sign in" }).click();
  });
${outcome}`,
    "a locator variable": `  const JoinButton = page.getByRole("button", { name: "Join" });
  await JoinButton.click();
${outcome}`,
    "a CSS selector": `  await page.locator("#join").click();\n${outcome}`,
    "an nth chain": `  await page.getByRole("listitem").nth(2).getByRole("button", { name: "Join" }).click();\n${outcome}`,
    "a test ID": `  await page.getByTestId("join").click();\n${outcome}`,
    "a repeated step": `  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: "Next" }).click();
${outcome}`,
  };

  for (const [name, body] of Object.entries(cases))
    assert.equal(
      whenShown(`the journey with ${name} ends`, body),
      `the journey with ${name} ends`,
      name,
    );
});

test("a declaration that quotes the test title still matches it", () => {
  const built = report(
    added([signIn()], `## Behaviour changes\n\n- ${TITLE_STATEMENT}`),
  );

  assert.equal(built.behaviours.length, 1);
  assert.equal(built.behaviours[0]?.declaredInPr, true);
  assert.equal(built.behaviours[0]?.mapping, "complete");
});

test("a declaration in the action wording keeps main's ID and its own words", () => {
  const built = report(
    added([signIn()], `## Behaviour changes\n\n- ${ACTION_STATEMENT}`),
  );

  const behaviour = built.behaviours[0]!;

  assert.equal(behaviour.declaredInPr, true);
  assert.equal(behaviour.statement, ACTION_STATEMENT);
  assert.equal(behaviour.id, "BP-064B1870");
});

test("an accepted Playwright entry keeps main's ID after a retitle and a step edit", () => {
  const capture = added([signIn()]);
  const catalogue = proposedCatalogue(report(capture), capture);
  const base = signIn();

  const retitled = extractTestFacts(
    SIGN_IN_PATH,
    playwright("a signed-in user is welcomed back", SIGN_IN_BODY),
  )[0]!;

  const edited = extractTestFacts(
    SIGN_IN_PATH,
    playwright(
      SIGN_IN_TITLE,
      SIGN_IN_BODY.replace(
        "  await page.getByRole",
        '  await page.getByLabel("Password").fill("secret");\n  await page.getByRole',
      ),
    ),
  )[0]!;

  const idOf = (artifact: CaptureArtifact) =>
    report(artifact).behaviours.find(
      (behaviour) => behaviour.key === catalogue[0]!.key,
    )?.id;

  assert.equal(idOf(changed(base, retitled, catalogue)), "BP-9DE3F0A8");
  assert.equal(idOf(changed(base, edited, catalogue)), "BP-9DE3F0A8");
  // The next run, with the edit merged.
  assert.equal(idOf(changed(edited, edited, catalogue)), "BP-9DE3F0A8");

  // Was and Now both read the accepted wording, so the record says so.
  const record = renderReport(report(changed(base, edited, catalogue)));
  assert.match(record, /_\(wording unchanged\)_/);
  assert.doesNotMatch(record, /\*\*Now:\*\*/);
});

test("a script test keeps main's key and ID, new and accepted", () => {
  const script = readScriptTest(
    "scripts/saved-basket-e2e.ts",
    `/** A saved basket outlives a closed tab. */
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
assert.ok(saved, 'the account is saved');`,
  ).facts[0]!;

  const capture = added([script]);
  const fresh = report(capture).behaviours[0]!;

  assert.equal(fresh.key, "bp-202a5c50");
  assert.equal(fresh.id, "BP-4476BC70");

  const catalogue = proposedCatalogue(report(capture), capture);
  const accepted = report(added([script], undefined, catalogue)).behaviours[0]!;

  assert.equal(accepted.key, "bp-202a5c50");
  assert.equal(accepted.id, "BP-4476BC70");
});
