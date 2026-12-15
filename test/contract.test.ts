import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "vitest";

import { captureRepository } from "../src/capture.js";
import { compareTestContract } from "../src/contract.js";
import { extractTestFacts, extractTests } from "../src/extract.js";

import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { createBehaviourReport } from "../src/policy.js";
import { renderReport } from "../src/report.js";
import type { CaptureArtifact, Refusal } from "../src/types.js";
import { readScriptTest } from "../src/script-tests.js";
import { readXcuitest } from "../src/xcuitest.js";

import { readPreview } from "./preview.js";

test("moving a step into a helper stays kept and keeps its hash inputs", () => {
  const base = readPreview(`
    await page.getByRole('button', { name: 'SHOW ALL', exact: true }).click();
    await page.getByRole('button', { name: /^chart(?: |$)/i }).click();
  `);

  const head = readPreview("await openPreview(page, 'a');");

  assert.deepEqual(head.steps, base.steps);
  assert.deepEqual(head.interactions, base.interactions);
  assert.deepEqual(head.assertions, base.assertions);
  assert.deepEqual(head.expectations, base.expectations);
  assert.equal(compareTestContract(base, head).verdict, "kept");
  assert.equal(compareTestContract(head, base).verdict, "kept");
});

test("the contract carries the helper for added and removed steps", () => {
  const base = readPreview(
    "await page.getByRole('button', { name: 'Add' }).click();",
  );

  const head = readPreview("await openPreview(page, 'a');");

  for (const [before, after] of [
    [base, head],
    [head, base],
  ] as const) {
    const delta = compareTestContract(before, after);
    assert.equal(delta.verdict, "journey-changed");
    assert.deepEqual(delta.stepHelpers, {
      'clicks the "SHOW ALL" button': "waitForReady",
      "clicks the button matching /^chart(?: |$)/i": "waitForReady",
    });
  }

  assert.equal("stepHelpers" in compareTestContract(base, base), false);
  assert.equal("stepHelpers" in compareTestContract(head, head), false);
});

test("step titles do not inherit helper names from object properties", () => {
  const base = readPreview("");

  const head = readPreview(`
    await openPreview(page, 'a');
    await test.step('toString', async () => {});
    await test.step('constructor', async () => {});
    await test.step('__proto__', async () => {});
  `);

  for (const [before, after] of [
    [base, head],
    [head, base],
  ] as const) {
    assert.deepEqual(compareTestContract(before, after).stepHelpers, {
      'clicks the "SHOW ALL" button': "waitForReady",
      "clicks the button matching /^chart(?: |$)/i": "waitForReady",
    });
  }
});

function fact(title: string, body: string) {
  return extractTestFacts(
    "e2e/session.spec.ts",
    `import { test, expect } from '@playwright/test';\ntest('${title}', async ({ page }) => {\n${body}\n});\n`,
  )[0]!;
}

test("adding only unphrasable assertions widens the contract without breaking P8", () => {
  const title = "#1142 captureText defaults on and keeps overlay text";

  const base = fact(
    title,
    `
    await page.setContent(HTML);
    await page.click('#open');
    const map = await captureStyleMap(page);
    expect(JSON.stringify(map.overlays)).toContain('alice@example.com');
  `,
  );

  const head = fact(
    title,
    `
    await page.setContent(HTML.replace('Payment of 42 GBP sent', 'Payment sent. '.repeat(12)));
    await page.click('#open');
    const map = await captureStyleMap(page);
    expect(JSON.stringify(map.overlays)).toContain('alice@example.com');
    const toast = map.overlays?.find((o) => o.role === 'status');
    expect(toast?.text).toHaveLength(120);
    expect(toast?.text?.endsWith('…')).toBe(true);
  `,
  );

  const delta = compareTestContract(base, head);

  assert.deepEqual(delta.steps, { added: [], removed: [] });
  assert.deepEqual(delta.expectations, { added: [], removed: [] });
  assert.deepEqual(delta.assertions, {
    added: ["toHaveLength", "toBe"],
    removed: [],
  });
  assert.equal(delta.verdict, "widened");
  assert.equal(delta.breaksContract, false);
  assert.match(delta.summary, /The test now proves more under the same title/);

  const removed = compareTestContract(head, base);
  assert.equal(removed.verdict, "changed");
  assert.equal(removed.breaksContract, true);
});

const JOIN = `
  await page.goto('/sessions');
  await page.getByRole('button', { name: 'Join' }).click();
  await expect(page.getByText('Joined')).toBeVisible();
  await expect(page.getByText('Recording')).toBeVisible();
`;

const NOTES_SYNC = (assertion: string) => `
import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
test('a failed sync keeps the draft and never reports it saved', async () => {
  const page = await (await chromium.launch()).newPage();
  await page.goto('/notes');
  await page.getByRole('button', { name: 'Sync' }).click();
  let saved = await page.getByText(/Saved/).count();
${assertion}
  assert.deepEqual(errors, []);
});`;

const KEEPS =
  "  assert.equal(saved, 0, 'a failed sync is never reported as saved');";

const DROPS = "  // assertion removed";

test("a source change with no readable outcome on either side is changed, not kept", () => {
  const base = extractTestFacts(
    "tests/notes-sync.test.ts",
    NOTES_SYNC(KEEPS),
  )[0]!;

  const head = extractTestFacts(
    "tests/notes-sync.test.ts",
    NOTES_SYNC(DROPS),
  )[0]!;

  for (const fact of [base, head]) {
    assert.deepEqual(fact.expectations, []);
    assert.deepEqual(fact.assertions, []);
    assert.deepEqual(fact.unphrasedOutcomes ?? [], []);
  }

  assert.notEqual(base.sourceHash, head.sourceHash);

  const delta = compareTestContract(base, head);

  assert.equal(delta.verdict, "changed");
  assert.equal(delta.outcomesUnreadable, true);
  assert.equal(delta.breaksContract, false);
  assert.match(
    delta.summary,
    /Neither version asserts an outcome capture can read/,
  );

  for (const diff of [delta.expectations, delta.assertions, delta.steps])
    assert.deepEqual(diff, { added: [], removed: [] });
});

test("the unreadable-outcome rule needs both sides empty and a changed body", () => {
  const path = "tests/notes-sync.test.ts";
  const base = extractTestFacts(path, NOTES_SYNC(KEEPS))[0]!;

  const retitled = extractTestFacts(
    path,
    NOTES_SYNC(KEEPS).replace(
      "a failed sync keeps the draft and never reports it saved",
      "a failed sync never reports the draft as saved",
    ),
  )[0]!;

  const renamed = compareTestContract(base, retitled);
  assert.equal(base.sourceHash, retitled.sourceHash);
  assert.equal(renamed.verdict, "retitled");
  assert.equal("outcomesUnreadable" in renamed, false);
  assert.equal("helperChanged" in renamed, false);

  const readable = extractTestFacts(
    path,
    NOTES_SYNC("  assert.equal(await page.getByText(/Saved/).count(), 0);"),
  )[0]!;

  const narrowed = compareTestContract(
    readable,
    extractTestFacts(path, NOTES_SYNC(DROPS))[0]!,
  );

  assert.equal(narrowed.verdict, "narrowed");
  assert.equal(narrowed.breaksContract, true);
  assert.equal("outcomesUnreadable" in narrowed, false);
  assert.equal("helperChanged" in narrowed, false);

  const kept = compareTestContract(
    fact("joins a session", JOIN),
    fact(
      "joins a session",
      `await page.waitForLoadState('networkidle');\n${JOIN}`,
    ),
  );

  assert.equal(kept.verdict, "kept");
  assert.equal("outcomesUnreadable" in kept, false);
  assert.equal("helperChanged" in kept, false);

  const journey = compareTestContract(
    base,
    extractTestFacts(
      path,
      NOTES_SYNC(DROPS).replace("'/notes'", "'/drafts'"),
    )[0]!,
  );

  assert.equal(journey.verdict, "journey-changed");
  assert.equal(journey.breaksContract, false);
  assert.equal("outcomesUnreadable" in journey, false);
  assert.equal("helperChanged" in journey, false);

  const stopped = extractTestFacts(
    path,
    NOTES_SYNC(KEEPS).replace("test('", "test.skip('"),
  )[0]!;

  for (const [before, after, verdict, breaksContract] of [
    [base, stopped, "narrowed", true],
    [stopped, base, "widened", false],
  ] as const) {
    const delta = compareTestContract(before, after);
    assert.equal(delta.verdict, verdict);
    assert.equal(delta.breaksContract, breaksContract);
    assert.equal("outcomesUnreadable" in delta, false);
  }
});

test("a kept verdict says when only a same-file helper changed", () => {
  const path = "tests/catalogue-filter-browser.test.ts";

  const source = `
import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium, type Page } from 'playwright';

async function expectRows(page: Page, ids: string[]) {
  await page.waitForFunction((n) => document.querySelectorAll('[data-row]').length === n, ids.length);
  assert.equal(await page.getByRole('status', { name: 'Row count' }).innerText(), \`\${ids.length} rows\`);
}

async function filterJourney(page: Page) {
  await page.goto('/catalogue');
  await page.getByRole('combobox', { name: 'Kind' }).selectOption('Report');
  await expectRows(page, ['report.daily', 'report.weekly']);
}

test('filters the catalogue by kind', async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await filterJourney(page);
  await browser.close();
});

test('shows the empty catalogue', async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto('/catalogue?kind=none');
  assert.equal(await page.getByRole('status', { name: 'Row count' }).innerText(), '0 rows');
  await browser.close();
});`;

  const base = extractTestFacts(path, source)[0]!;

  const head = extractTestFacts(
    path,
    source.replace("'report.weekly'", "'report.weekly', 'report.monthly'"),
  )[0]!;

  const delta = compareTestContract(base, head);

  assert.equal(delta.verdict, "kept");
  assert.equal("helperChanged" in delta && delta.helperChanged, true);
  assert.equal(
    delta.summary,
    "Captured steps and asserted outcomes are unchanged; only a helper this test calls in its own file changed, in code the capture does not read, so preservation is not proven.",
  );

  const bodyChanged = compareTestContract(
    base,
    extractTestFacts(
      path,
      source.replace(
        "  await filterJourney(page);",
        "  // Check the filtered rows.\n  await filterJourney(page);",
      ),
    )[0]!,
  );

  assert.equal(bodyChanged.verdict, "kept");
  assert.equal("helperChanged" in bodyChanged, false);
});

test("a kept verdict does not name a helper when the test source is capped", () => {
  const padding = "  // Keep the browser open.\n".repeat(80);
  const base = fact("joins a session", `${JOIN}${padding}// before`);
  const head = fact("joins a session", `${JOIN}${padding}// after`);

  assert.equal(base.source, head.source);
  assert.match(base.source!, /\n\/\/ … \d+ more lines$/);
  assert.notEqual(base.sourceHash, head.sourceHash);

  const delta = compareTestContract(base, head);
  assert.equal(delta.verdict, "kept");
  assert.equal("helperChanged" in delta, false);
  assert.doesNotMatch(delta.summary, /only a helper/);
});

test("a retitled test with an identical body keeps its proof", () => {
  const delta = compareTestContract(
    fact("joins a session", JOIN),
    fact("joins an available session", JOIN),
  );

  assert.equal(delta.verdict, "retitled");
  assert.equal(delta.titleChanged, true);
  assert.equal(delta.breaksContract, false);
  assert.match(
    delta.summary,
    /"joins a session" is now "joins an available session"/,
  );
});

test("loop data changes under an unphrased call change the contract", () => {
  for (const locator of [
    "page.getByRole('dialog', { name: label })",
    "page.getByText(label)",
  ]) {
    const source = `
      import { test, expect } from '@playwright/test';
      const shown = true;
      for (const label of ['Cookies', 'Tracking']) {
        test(\`visitor dismisses the \${label} banner\`, async ({ page }) => {
          await page.goto('/');
          await expect(${locator}).toBeVisible({ visible: shown });
        });
      }
    `;

    const base = extractTests("e2e/banner.spec.ts", source);

    const head = extractTests(
      "e2e/banner.spec.ts",
      source.replace("'Cookies'", "'Privacy'"),
    );

    assert.equal(base.facts.length, 2);
    assert.equal(head.facts.length, 2);
    assert.deepEqual(base.unparsed, []);
    assert.deepEqual(head.unparsed, []);
    const delta = compareTestContract(base.facts[0]!, head.facts[0]!);
    assert.equal(delta.verdict, "changed", locator);
    assert.equal(delta.breaksContract, false);
    assert.notEqual(base.facts[0]!.sourceHash, head.facts[0]!.sourceHash);
    assert.equal(base.facts[1]!.sourceHash, head.facts[1]!.sourceHash);
    assert.equal(
      compareTestContract(base.facts[1]!, head.facts[1]!).verdict,
      "kept",
    );
  }
});

test("capture keeps a test whose unphrased call has a long target, and its loss narrows the contract", () => {
  const cwd = mkdtempSync(path.join(tmpdir(), "behaviorproof-long-call-"));

  const git = (...args: string[]) =>
    execFileSync("git", ["-C", cwd, ...args], { stdio: "ignore" });

  try {
    git("init", "-b", "main");
    // Previously this call's phrase was 4,092 characters, within the cap.
    const unread = `expect(page.getByText('${"x".repeat(4_070)}')).toBeVisible({ visible: shown })`;
    const sibling = "await expect(page.getByRole('alert')).toBeVisible();";

    const source = `
      import { test, expect } from '@playwright/test';
      test('shows the banner only when asked', async ({ page }) => {
        await page.goto('/');
        await ${unread};
        ${sibling}
      });
    `;

    const commit = (text: string, message: string) => {
      writeFileSync(path.join(cwd, "banner.spec.ts"), text);
      git("add", ".");
      git(
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.com",
        "-c",
        "commit.gpgsign=false",
        "-c",
        "core.hooksPath=/dev/null",
        "commit",
        "-m",
        message,
      );
    };

    commit(source, "base");
    commit(source.replace(sibling, ""), "head");

    const capture = captureRepository({
      cwd,
      baseRef: "HEAD~1",
      headRef: "HEAD",
      prBody: "## Behaviour changes\n\nNone",
    });

    assert.equal(capture.base.tests.length, 1);
    assert.equal(capture.head.tests.length, 1);
    assert.equal(capture.overCaps, undefined);
    assert.equal(capture.testChanges[0]?.status, "modified");
    const base = capture.base.tests[0]!;
    const head = capture.head.tests[0]!;
    assert.equal(head.unphrasedOutcomes?.length, 1);
    const delta = compareTestContract(base, head);
    assert.equal(delta.verdict, "narrowed");
    assert.equal(delta.breaksContract, true);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("a change outside the captured vocabulary is reported as kept, not proven", () => {
  const delta = compareTestContract(
    fact("joins a session", JOIN),
    fact(
      "joins a session",
      `await page.waitForLoadState('networkidle');\n${JOIN}`,
    ),
  );

  assert.equal(delta.verdict, "kept");
  assert.equal(delta.breaksContract, false);
  assert.deepEqual(delta.expectations, { added: [], removed: [] });
  assert.match(delta.summary, /preservation is not proven/);
});

test("a changed journey with the same outcomes is not a contract breach", () => {
  const delta = compareTestContract(
    fact("joins a session", JOIN),
    fact(
      "joins a session",
      JOIN.replace(
        "await page.goto('/sessions');",
        "await page.goto('/sessions');\n  await page.getByLabel('Name').fill('Ada');",
      ),
    ),
  );

  assert.equal(delta.verdict, "journey-changed");
  assert.deepEqual(delta.steps.added, ['fills the "Name" field']);
  assert.equal(delta.breaksContract, false);
});

const PAY = `
  await page.goto('/checkout');
  await page.getByLabel('Card').fill('4242');
  await page.getByRole('button', { name: 'Pay' }).click();
  await expect(page.getByText('Paid')).toBeVisible();
`;

const REORDERED_PAY = PAY.replace(
  "  await page.getByLabel('Card').fill('4242');\n  await page.getByRole('button', { name: 'Pay' }).click();",
  "  await page.getByRole('button', { name: 'Pay' }).click();\n  await page.getByLabel('Card').fill('4242');",
);

const ADD_TO_CART =
  "  await page.getByRole('button', { name: 'Add to cart' }).click();\n";

const CART = `
  await page.goto('/shop');
${ADD_TO_CART}  await expect(page.getByText('In cart')).toBeVisible();
`;

const REPEATED_CART = CART.replace(ADD_TO_CART, ADD_TO_CART.repeat(2));

test("the same steps written in a different order change the journey", () => {
  const delta = compareTestContract(
    fact("pays by card", PAY),
    fact("pays by card", REORDERED_PAY),
  );

  assert.equal(delta.verdict, "journey-changed");
  assert.deepEqual(delta.steps, { added: [], removed: [] });
  assert.equal(delta.breaksContract, false);
  assert.equal(
    delta.summary,
    "The journey changed (same steps written in a different order) but the asserted outcomes are the same.",
  );
});

test("an added repeat changes the written count without replacing the step", () => {
  const delta = compareTestContract(
    fact("adds an item to the cart", CART),
    fact("adds an item to the cart", REPEATED_CART),
  );

  assert.equal(delta.verdict, "journey-changed");
  assert.deepEqual(delta.steps, { added: [], removed: [] });
  assert.deepEqual(delta.stepCountChanges, [
    { step: 'clicks the "Add to cart" button', before: 1, after: 2 },
  ]);
  assert.equal(delta.breaksContract, false);
  assert.equal(
    delta.summary,
    'The journey changed (clicks the "Add to cart" button: written 1 time, now 2) but the asserted outcomes are the same.',
  );
});

test("a removed repeat changes the written count without replacing the step", () => {
  const delta = compareTestContract(
    fact("adds an item to the cart", REPEATED_CART),
    fact("adds an item to the cart", CART),
  );

  assert.equal(delta.verdict, "journey-changed");
  assert.deepEqual(delta.steps, { added: [], removed: [] });
  assert.deepEqual(delta.stepCountChanges, [
    { step: 'clicks the "Add to cart" button', before: 2, after: 1 },
  ]);
  assert.equal(delta.breaksContract, false);
  assert.equal(
    delta.summary,
    'The journey changed (clicks the "Add to cart" button: written 2 times, now 1) but the asserted outcomes are the same.',
  );
});

test("an identical sequence with repeated steps stays kept", () => {
  const delta = compareTestContract(
    fact("adds an item to the cart", REPEATED_CART),
    fact("adds an item to the cart", REPEATED_CART),
  );

  assert.equal(delta.verdict, "kept");
  assert.deepEqual(delta.steps, { added: [], removed: [] });
});

test("moving a repeated step changes the journey even when its count is unchanged", () => {
  const delta = compareTestContract(
    fact(
      "pays by card",
      PAY.replace("  await expect", ADD_TO_CART.repeat(2) + "  await expect"),
    ),
    fact(
      "pays by card",
      ADD_TO_CART +
        PAY.replace("  await expect", ADD_TO_CART + "  await expect"),
    ),
  );

  assert.equal(delta.verdict, "journey-changed");
  assert.deepEqual(delta.steps, { added: [], removed: [] });
  assert.match(delta.summary, /same steps written in a different order/);
});

for (const [outcomes, verdict] of [
  [
    REORDERED_PAY + "await expect(page.getByText('Receipt')).toBeVisible();",
    "widened",
  ],
  [
    REORDERED_PAY.replace(
      "await expect(page.getByText('Paid')).toBeVisible();",
      "",
    ),
    "narrowed",
  ],
  [
    REORDERED_PAY.replace("getByText('Paid')", "getByText('Refused')"),
    "changed",
  ],
] as const) {
  test(`reordering steps with changed outcomes keeps the ${verdict} verdict`, () => {
    const delta = compareTestContract(
      fact("pays by card", PAY),
      fact("pays by card", outcomes),
    );

    assert.equal(delta.verdict, verdict);
    assert.equal(delta.breaksContract, verdict !== "widened");
  });
}

test("removing an asserted outcome under the same title narrows the contract and breaks P8", () => {
  const delta = compareTestContract(
    fact("joins a session", JOIN),
    fact(
      "joins a session",
      JOIN.replace(
        "  await expect(page.getByText('Recording')).toBeVisible();\n",
        "",
      ),
    ),
  );

  assert.equal(delta.verdict, "narrowed");
  assert.deepEqual(delta.expectations.removed, [
    'the "Recording" text is visible',
  ]);
  assert.equal(delta.breaksContract, true);
  assert.match(delta.summary, /proves less under the same title/);
});

test("adding an asserted outcome widens the contract without breaking it", () => {
  const delta = compareTestContract(
    fact("joins a session", JOIN),
    fact(
      "joins a session",
      `${JOIN}\n  await expect(page).toHaveURL('/sessions/live');`,
    ),
  );

  assert.equal(delta.verdict, "widened");
  assert.deepEqual(delta.expectations.added, [
    'the page URL becomes "/sessions/live"',
  ]);
  assert.equal(delta.breaksContract, false);
});

test("swapping asserted outcomes under the same title changes the contract", () => {
  const delta = compareTestContract(
    fact("joins a session", JOIN),
    fact(
      "joins a session",
      JOIN.replace("getByText('Recording')", "getByText('Muted')"),
    ),
  );

  assert.equal(delta.verdict, "changed");
  assert.deepEqual(delta.expectations, {
    added: ['the "Muted" text is visible'],
    removed: ['the "Recording" text is visible'],
  });
  assert.equal(delta.breaksContract, true);
});

test("a retitled test whose outcomes also changed is not a P8 breach but is still a change", () => {
  const delta = compareTestContract(
    fact("joins a session", JOIN),
    fact(
      "joins a muted session",
      JOIN.replace("getByText('Recording')", "getByText('Muted')"),
    ),
  );

  assert.equal(delta.verdict, "changed");
  assert.equal(delta.titleChanged, true);
  assert.equal(delta.breaksContract, false);
  assert.match(delta.summary, /under a new title/);
});

test("a change to an undescribable matcher is still reported as a change", () => {
  const delta = compareTestContract(
    fact(
      "keeps the join state",
      "await page.getByRole('button').click();\nawait expect(state).toEqual({ joined: true });",
    ),
    fact(
      "keeps the join state",
      "await page.getByRole('button').click();\nawait expect(state).toMatchObject({ joined: true });",
    ),
  );

  assert.equal(delta.verdict, "changed");
  assert.deepEqual(delta.assertions, {
    added: ["toMatchObject"],
    removed: ["toEqual"],
  });
  assert.match(delta.summary, /none of them can be described in plain English/);
  assert.match(delta.summary, /\(−toEqual, \+toMatchObject\)/);
});

test("a swapped matcher beside the same matcher still breaks P8", () => {
  const base = fact(
    "keeps both values",
    "expect(a).toEqual(x); expect(b).toEqual(y);",
  );

  const head = fact(
    "keeps both values",
    "expect(a).toEqual(x); expect(b).toMatchObject(y);",
  );

  const delta = compareTestContract(base, head);

  assert.deepEqual(delta.assertions, {
    added: ["toMatchObject"],
    removed: [],
  });
  assert.equal(delta.verdict, "changed");
  assert.equal(delta.breaksContract, true);
  assert.doesNotMatch(delta.summary, /proves more/);
});

test("a test.step title and the identical action inside it are never one repeat", () => {
  const PAY = "await page.getByRole('button', { name: 'Pay' }).click();";

  const STEP = (body: string) =>
    `await test.step('clicks the "Pay" button', async () => {\n${body}\n});`;

  const OUTCOME = "await expect(page.getByText('Paid')).toBeVisible();";
  const wrapped = fact("pays for the order", `${STEP(PAY)}\n${OUTCOME}`);
  const unwrapped = fact("pays for the order", `${PAY}\n${OUTCOME}`);

  assert.equal(wrapped.stepCounts, undefined);
  assert.equal(compareTestContract(wrapped, unwrapped).verdict, "kept");
  assert.equal(compareTestContract(unwrapped, wrapped).verdict, "kept");

  // Two written clicks still count as two, wrapped or not.
  const twice = fact(
    "pays for the order",
    `${STEP(`${PAY}\n${PAY}`)}\n${OUTCOME}`,
  );

  assert.deepEqual(twice.stepCounts, [2]);
  const once = compareTestContract(twice, unwrapped);
  assert.equal(once.verdict, "journey-changed");
  assert.match(once.summary, /written 2 times, now 1/);
});

test("deleting an action that a step title elsewhere repeats is still a removed repeat", () => {
  const PAY = "await page.getByRole('button', { name: 'Pay' }).click();";
  const CARD = `await test.step('clicks the "Pay" button', async () => {\nawait page.getByLabel('Card').fill('4242');\n});`;
  const OUTCOME = "await expect(page.getByText('Paid')).toBeVisible();";
  const before = fact("pays for the order", `${CARD}\n${PAY}\n${OUTCOME}`);
  const after = fact("pays for the order", `${CARD}\n${OUTCOME}`);

  // The title wraps a fill, not the click, so it is a written step of its own.
  const delta = compareTestContract(before, after);
  assert.equal(delta.verdict, "journey-changed");
  assert.match(
    delta.summary,
    /clicks the "Pay" button: written 2 times, now 1/,
  );
});

test("a change to a state assertion whose option it cannot read still breaks the contract", () => {
  const ALERT = `
    await page.getByRole('button').click();
    await expect(page.getByRole('alert')).toBeVisible();
  `;

  const base = fact(
    "shows the banner only when asked",
    `${ALERT}\nawait expect(page.getByRole('dialog')).toBeVisible({ visible: shown });`,
  );

  const heads = [
    ["deleted", ALERT, "narrowed"],
    [
      "retargeted",
      `${ALERT}\nawait expect(page.getByRole('alert')).toBeVisible({ visible: shown });`,
      "changed",
    ],
    [
      "negated",
      `${ALERT}\nawait expect(page.getByRole('dialog')).not.toBeVisible({ visible: shown });`,
      "changed",
    ],
  ];

  for (const [edit, body, verdict] of heads) {
    const delta = compareTestContract(
      base,
      fact("shows the banner only when asked", body!),
    );

    assert.equal(delta.verdict, verdict, `${edit} reads as ${delta.verdict}`);
    assert.equal(delta.breaksContract, true, `${edit} keeps the contract`);
  }
});

test("a false state option changes the proof, never tidies it", () => {
  const CLICK = "await page.getByRole('button', { name: 'Dismiss' }).click();";

  const base = fact(
    "dismisses the cookie banner for good",
    `${CLICK}
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByRole('checkbox')).toBeChecked();`,
  );

  const head = fact(
    "dismisses the cookie banner for good",
    `${CLICK}
    await expect(page.getByRole('dialog')).toBeVisible({ visible: false });
    await expect(page.getByRole('checkbox')).toBeChecked({ checked: false });`,
  );

  const delta = compareTestContract(base, head);

  assert.equal(delta.verdict, "changed");
  assert.deepEqual(delta.expectations, {
    added: ["the dialog is not visible", "the checkbox is not checked"],
    removed: ["the dialog is visible", "the checkbox is checked"],
  });
});

test("a phrased replacement cannot widen past a lost unphrased state call", () => {
  const ALERT = `
    await page.getByRole('button').click();
    await expect(page.getByRole('alert')).toBeVisible();
  `;

  const base = fact(
    "shows the banner only when asked",
    `${ALERT}\nawait expect(page.getByRole('dialog')).toBeVisible({ visible: shown });`,
  );

  const replacements = [
    "await expect(page.getByRole('dialog')).not.toBeVisible();",
    "await expect(page.getByRole('banner')).toBeVisible();",
    "await expect(page.getByRole('dialog')).toBeVisible({ visible: false });",
  ];

  for (const replacement of replacements) {
    const delta = compareTestContract(
      base,
      fact("shows the banner only when asked", `${ALERT}\n${replacement}`),
    );

    assert.equal(delta.verdict, "changed", replacement);
    assert.equal(delta.breaksContract, true, replacement);
  }
});

test("a swapped or dropped matcher name beside an added outcome still widens a suite with no state options", () => {
  const STATUS = `
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('heading')).toBeVisible();
  `;

  const edits = [
    [
      `${STATUS}\nawait expect(page.getByRole('status')).toContainText('Saved');`,
      `${STATUS}\nawait expect(page.getByRole('status')).toHaveText('Saved');\nawait expect(page.getByRole('alert')).toBeHidden();`,
    ],
    [
      `${STATUS}\nawait expect(page).toHaveNoA11yViolations();`,
      `${STATUS}\nawait expect(page.getByRole('alert')).toBeHidden();`,
    ],
  ];

  for (const [before, after] of edits) {
    const delta = compareTestContract(
      fact("saves a draft", before!),
      fact("saves a draft", after!),
    );

    assert.equal(delta.verdict, "widened");
    assert.equal(delta.breaksContract, false);
  }
});

test("a removed matcher beside an unphrased state call cannot widen", () => {
  const UNREAD =
    "await expect(page.getByRole('dialog')).toBeVisible({ visible: isDesktop });";

  const delta = compareTestContract(
    fact(
      "shows the menu on a desktop",
      `${UNREAD}\nawait expect(page).toHaveScreenshot();`,
    ),
    fact(
      "shows the menu on a desktop",
      `${UNREAD}\nawait expect(page.getByRole('dialog')).toBeVisible();`,
    ),
  );

  assert.equal(delta.verdict, "changed");
  assert.equal(delta.breaksContract, true);
  assert.match(delta.summary, /−toHaveScreenshot/);
  assert.doesNotMatch(delta.summary, /proves more/);
});

test("an added matcher beside an unphrased state call cannot widen", () => {
  const UNREAD =
    "await expect(page.getByRole('dialog')).toBeVisible({ visible: isDesktop });";

  const delta = compareTestContract(
    fact("shows the menu on a desktop", UNREAD),
    fact(
      "shows the menu on a desktop",
      `${UNREAD}\nawait expect(page.getByRole('dialog')).toBeVisible();\nawait expect(page).toHaveScreenshot();`,
    ),
  );

  assert.equal(delta.verdict, "changed");
  assert.equal(delta.breaksContract, true);
});

test("a checkbox that becomes partly checked changes the contract", () => {
  const delta = compareTestContract(
    fact(
      "selects some rows from the list",
      "await expect(page.getByRole('checkbox')).toBeChecked();",
    ),
    fact(
      "selects some rows from the list",
      "await expect(page.getByRole('checkbox')).toBeChecked({ indeterminate: true });",
    ),
  );

  assert.equal(delta.verdict, "changed");
  assert.equal(delta.breaksContract, true);
});

test("deleting a toBeChecked whose indeterminate option it cannot read breaks the contract", () => {
  const ROWS = `
    await page.getByRole('checkbox', { name: 'Row 1' }).click();
    await expect(page.getByRole('row', { name: 'Row 1' })).toBeVisible();
  `;

  const delta = compareTestContract(
    fact(
      "selects some rows from the list",
      `${ROWS}\nawait expect(page.getByRole('checkbox')).toBeChecked({ indeterminate: mixed });`,
    ),
    fact("selects some rows from the list", ROWS),
  );

  assert.equal(delta.verdict, "narrowed");
  assert.equal(delta.breaksContract, true);
});

test("a test that stops running proves less and breaks its contract", () => {
  const before = fact("joins a session", JOIN);

  const after = {
    ...fact("joins a session", JOIN),
    skipped: "marked test.skip",
  };

  const delta = compareTestContract(before, after);

  assert.equal(delta.verdict, "narrowed");
  assert.equal(delta.running, "stopped");
  assert.equal(delta.breaksContract, true);
  assert.match(
    delta.summary,
    /no longer runs \(marked test\.skip\), so it proves nothing under the same title/,
  );
});

test("a test that runs again proves more and breaks nothing", () => {
  const before = {
    ...fact("joins a session", JOIN),
    skipped: "marked test.fixme",
  };

  const after = fact("joins a session", JOIN);

  const delta = compareTestContract(before, after);

  assert.equal(delta.verdict, "widened");
  assert.equal(delta.running, "started");
  assert.equal(delta.breaksContract, false);
  assert.match(
    delta.summary,
    /runs again under the same title; it was marked test\.fixme/,
  );
});

test("a test whose skip state becomes unknown may no longer run, and one that loses it now runs", () => {
  const unknown = "in a suite that calls test.skip() only on some code paths";
  const running = fact("joins a session", JOIN);
  const mayNotRun = { ...fact("joins a session", JOIN), skipUnknown: unknown };

  const stopped = compareTestContract(running, mayNotRun);

  assert.equal(stopped.verdict, "narrowed");
  assert.equal(stopped.running, "stopped");
  assert.equal(
    stopped.summary,
    `The test may no longer run (${unknown}), so it does not count as proof under the same title.`,
  );

  const started = compareTestContract(mayNotRun, running);

  assert.equal(started.verdict, "widened");
  assert.equal(started.running, "started");
  assert.equal(
    started.summary,
    `The test now runs under the same title; it was ${unknown}.`,
  );
});

test("interleaving with the same first-occurrence order and counts stays kept", () => {
  const delta = compareTestContract(
    fact("adds an item to the cart", ADD_TO_CART + CART),
    fact(
      "adds an item to the cart",
      ADD_TO_CART.repeat(2) + CART.replace(ADD_TO_CART, ""),
    ),
  );

  assert.equal(delta.verdict, "kept");
  assert.deepEqual(delta.steps, { added: [], removed: [] });
});

test("a literal test.step title cannot collide with a written count", () => {
  const click = "await page.getByRole('button', { name: 'Pay' }).click();";
  const outcome = "await expect(page.getByText('Paid')).toBeVisible();";

  const delta = compareTestContract(
    fact(
      "pays by card",
      `await test.step('Pay', async () => { ${click} });
`.repeat(2) + outcome,
    ),
    fact(
      "pays by card",
      `await test.step('Pay (2 times)', async () => { ${click} }); ${click} ${outcome}`,
    ),
  );

  assert.equal(delta.verdict, "journey-changed");
  assert.deepEqual(delta.steps, { added: ["Pay (2 times)"], removed: ["Pay"] });
});

test("written counts do not assume how many times a loop runs", () => {
  const click = "await page.getByRole('button', { name: 'Pay' }).click();";

  const delta = compareTestContract(
    fact("pays by card", click.repeat(2)),
    fact("pays by card", `for (let i = 0; i < 2; i++) { ${click} }`),
  );

  assert.equal(delta.verdict, "journey-changed");
  assert.match(
    delta.summary,
    /clicks the "Pay" button: written 2 times, now 1/,
  );
});

function ordersFact(assertions: string, skipped = false) {
  return extractTestFacts(
    "e2e/orders.spec.ts",
    `${skipped ? "test.skip" : "test"}('shows the saved orders', async ({ page }) => {
    await page.getByRole('button', { name: 'Save' }).click();
    ${assertions}
  });`,
  )[0]!;
}

test("removing one repeated assertion narrows proof and stays undeclared in the record", () => {
  for (const assertion of [
    "expect(await api.get(1)).toEqual(a);",
    "expect(row.getByRole('button')).toHaveClass('primary');",
    "expect(page.getByRole('row').nth(0)).toBeVisible();",
  ]) {
    const base = ordersFact(assertion + assertion);
    const head = ordersFact(assertion);
    const delta = compareTestContract(base, head);
    assert.equal(delta.verdict, "narrowed");
    assert.equal(delta.breaksContract, true);
    assert.equal(compareTestContract(base, base).verdict, "kept");

    const capture: CaptureArtifact = {
      schemaVersion: 1,
      base: { ref: "main", tests: [base] },
      head: { ref: "HEAD", tests: [head] },
      testChanges: [
        {
          path: head.path,
          title: head.title,
          testId: head.id,
          status: "modified",
        },
      ],
      diffs: [],
      prBody: "## Behaviour changes\n\nNone",
    };

    const report = createBehaviourReport(
      capture,
      reviewDeterministically(capture),
    );

    assert.ok(
      report.hardFailureReasons.some((reason) =>
        reason.includes("no explicit matching intent"),
      ),
    );
    const markdown = renderReport(report);
    assert.match(markdown, /undeclared/);
    assert.match(markdown, /from 2 to 1/);
    assert.doesNotMatch(markdown, /\*\*tidied\*\*/);
  }
});

test("a lost repeat beside more calls of another assertion changes the contract", () => {
  for (const [base, head] of [
    [equalOrder.repeat(2) + orderValue, equalOrder + orderValue.repeat(2)],
    [
      visibleRow.repeat(2) +
        'expect(page.getByRole("row")).toHaveText("Paid");',
      visibleRow +
        'expect(page.getByRole("row")).toHaveText("Paid");'.repeat(2),
    ],
  ]) {
    const delta = compareTestContract(ordersFact(base!), ordersFact(head!));

    assert.equal(delta.verdict, "changed");
    assert.equal(delta.breaksContract, true);

    // The record shows the gain beside the loss, so it reads as a change.
    assert.deepEqual(
      delta.assertionCountChanges?.map(({ before, after }) => [before, after]),
      [
        [2, 1],
        [1, 2],
      ],
    );

    const record = ordersChangeRecord(ordersFact(base!), ordersFact(head!));

    assert.match(record, /went from 2 to 1/);
    assert.match(record, /went from 1 to 2/);
  }
});

test("a loss behind six gains still shows in the record", () => {
  const checks = [
    'expect(page.getByRole("heading")).toHaveText("Orders");',
    'expect(page.getByRole("status")).toContainText("Saved");',
    'expect(page.getByRole("textbox")).toHaveValue("42");',
    'expect(page.getByRole("listitem")).toHaveCount(3);',
    'expect(page.getByRole("link")).toHaveAttribute("href", "/orders");',
    'expect(page.getByRole("button")).toBeEnabled();',
  ];

  // Six matchers gain a call, then the row check, last in base order, loses one.
  const fact = (copies: number) =>
    ordersFact(
      checks.map((check) => check.repeat(copies)).join("") +
        visibleRow.repeat(3 - copies),
    );

  const base = fact(1);
  const head = fact(2);

  assert.equal(compareTestContract(base, head).verdict, "changed");
  assert.match(
    ordersChangeRecord(base, head),
    /visibility checks went from 2 to 1/,
  );
});

type ScriptFact = ReturnType<typeof ordersScript>;

function ordersScript(assertions: string, path = "e2e/orders.ts") {
  return readScriptTest(
    path,
    `import assert from "node:assert/strict";
    const response = await fetch("https://example.test/orders");
    ${assertions}`,
  ).facts[0]!;
}

function ordersReport(
  base: ReturnType<typeof ordersFact>,
  head: typeof base,
  scriptCodeChanged?: true,
  evidence: Partial<
    Pick<CaptureArtifact, "base" | "head" | "overCaps" | "refused">
  > = {},
) {
  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [base] },
    head: { ref: "HEAD", tests: [head] },
    testChanges: [
      {
        path: head.path,
        title: head.title,
        testId: head.id,
        ...(scriptCodeChanged ? { scriptCodeChanged } : {}),
        ...(base.path === head.path
          ? { status: "modified" as const }
          : {
              status: "renamed" as const,
              previousPath: base.path,
              previousTestId: base.id,
            }),
      },
    ],
    diffs: [],
    prBody: "## Behaviour changes\n\nNone",
    ...evidence,
  };

  return createBehaviourReport(capture, reviewDeterministically(capture));
}

function ordersChangeRecord(
  base: ReturnType<typeof ordersFact>,
  head: typeof base,
  scriptCodeChanged?: true,
) {
  return renderReport(ordersReport(base, head, scriptCodeChanged));
}

const equalOrder = "expect(await api.get(1)).toEqual(a);";
const orderValue = "expect(await api.get(2)).toBe(b);";
const visibleRow = "expect(page.getByRole('row').nth(0)).toBeVisible();";
const visibleAlert = "expect(page.getByRole('alert')).toBeVisible();";
const savedStatus = "expect(page.getByRole('status')).toContainText('Saved');";

const ordersHeading =
  "expect(page.getByRole('heading')).toContainText('Orders');";

const successCheck = "assert.ok(response.ok);";
const redirectCheck = "assert.ok(response.redirected);";
const sharedSuccess = 'assert.ok(response.ok, "HTTP ready");';
const sharedRedirect = 'assert.ok(response.redirected, "HTTP ready");';
const headerCheck = 'assert.ok(response.headers.has("content-type"), "typed");';
const visibleWait = 'await page.getByRole("alert").waitFor({state:"visible"});';

function exportedOrder(copies: number, call: string) {
  return readScriptTest(
    "e2e/orders.ts",
    `import assert from "node:assert/strict";
    export async function run() {
      const response = await fetch("https://example.test/orders");
      ${successCheck.repeat(copies)}
    }
    ${call}`,
  ).facts[0]!;
}

test.each([
  [
    "adding one repeated matcher",
    ordersFact(visibleRow),
    ordersFact(visibleRow.repeat(2)),
    "kept",
    false,
  ],
  [
    "adding a duplicate matcher to a skipped test",
    ordersFact(equalOrder, true),
    ordersFact(equalOrder.repeat(2), true),
    "kept",
    false,
  ],
  [
    "a lost script condition with a shared outcome label",
    ordersScript(sharedSuccess + sharedRedirect),
    ordersScript(sharedRedirect.repeat(2) + headerCheck),
    "changed",
    true,
  ],
  [
    "removing the only caller of an exported script function",
    exportedOrder(1, "await run();"),
    exportedOrder(2, ""),
    "changed",
    true,
  ],
  [
    "a distinct 101st script check",
    ordersScript(successCheck.repeat(100)),
    ordersScript(successCheck.repeat(100) + headerCheck),
    "widened",
    false,
  ],
  [
    "relabelling one of two identical script conditions",
    ordersScript(sharedSuccess.repeat(2)),
    ordersScript(
      sharedSuccess + 'assert.ok(response.ok, "request succeeded");',
    ),
    "widened",
    false,
  ],
] as const)(
  "keeps main’s verdict for %s",
  (_name, base, head, verdict, breaksContract) => {
    const delta = compareTestContract(base, head);

    assert.equal(delta.verdict, verdict);
    assert.equal(delta.breaksContract, breaksContract);
    assert.equal(delta.assertionCountChanges, undefined);
    assert.doesNotMatch(ordersChangeRecord(base, head), /went from \d+ to \d+/);
  },
);

// #606 rows 3 and 4: script checks compare as a multiset keyed by name and
// condition. A count-only change widens or narrows with a count line, and a
// literal check is never counted.
test.each([
  [
    "removing one duplicate script check",
    ordersScript(successCheck.repeat(2)),
    ordersScript(successCheck),
    "narrowed",
    true,
    [/Captured `assert\.ok\(response\.ok\)` checks went from 2 to 1\./],
  ],
  [
    "adding one duplicate script check",
    ordersScript(successCheck),
    ordersScript(successCheck.repeat(2)),
    "widened",
    false,
    [/Captured `assert\.ok\(response\.ok\)` checks went from 1 to 2\./],
  ],
  [
    "a gain and loss across script conditions",
    ordersScript(successCheck.repeat(2) + redirectCheck),
    ordersScript(successCheck + redirectCheck.repeat(3)),
    "changed",
    true,
    [
      /`assert\.ok\(response\.ok\)` checks went from 2 to 1\./,
      /`assert\.ok\(response\.redirected\)` checks went from 1 to 3\./,
    ],
  ],
  [
    "a moved script with a duplicate check removed",
    ordersScript(successCheck.repeat(2)),
    { ...ordersScript(successCheck, "e2e/saved-orders.ts"), title: "orders" },
    "narrowed",
    true,
    [/`assert\.ok\(response\.ok\)` checks went from 2 to 1\./],
  ],
  [
    "opposing matcher and script condition counts",
    ordersScript(successCheck.repeat(2) + visibleWait),
    ordersScript(successCheck + visibleWait.repeat(2)),
    "changed",
    true,
    [
      /`assert\.ok\(response\.ok\)` checks went from 2 to 1\./,
      /Captured visibility checks went from 1 to 2\./,
    ],
  ],
  [
    "a repeated literal script check with its own label",
    ordersScript(sharedSuccess + 'assert.ok(true, "setup ready");'.repeat(2)),
    ordersScript(sharedSuccess + 'assert.ok(true, "setup ready");'),
    "kept",
    false,
    [],
  ],
  [
    "a repeated literal script check with a shared label",
    ordersScript(sharedSuccess + 'assert.ok(true, "HTTP ready");'.repeat(2)),
    ordersScript(sharedSuccess + 'assert.ok(true, "HTTP ready");'),
    "kept",
    false,
    [],
  ],
  [
    "a repeated literal beside a real duplicate",
    ordersScript(successCheck.repeat(2) + "assert(1);".repeat(3)),
    ordersScript(successCheck + "assert(1);"),
    "narrowed",
    true,
    [/`assert\.ok\(response\.ok\)` checks went from 2 to 1\./],
  ],
] as const)(
  "compares script check counts for %s",
  (_name, base, head, verdict, breaksContract, lines) => {
    const delta = compareTestContract(base, head);
    const markdown = ordersChangeRecord(base, head);

    assert.equal(delta.verdict, verdict);
    assert.equal(delta.breaksContract, breaksContract);
    assert.equal(
      delta.assertionCountChanges?.length,
      lines.length || undefined,
    );
    assert.doesNotMatch(markdown, /script checks changed/);

    for (const line of lines) assert.match(markdown, line);

    if (!lines.length) assert.doesNotMatch(markdown, /went from/);
  },
);

test.each([
  [
    "a skipped script",
    (fact: ScriptFact) => ({ ...fact, skipped: "marked test.skip" }),
  ],
  [
    "a check list past the cap",
    (fact: ScriptFact) => ({
      ...fact,
      outcomeChecks: [
        ...(fact.outcomeChecks ?? []),
        { name: "…", condition: "sha256 123456789abc" },
      ],
    }),
  ],
] as const)(
  "an ineligible script check count keeps main’s verdict for %s",
  (_name, adjust) => {
    const base = adjust(ordersScript(successCheck.repeat(2)));
    const head = adjust(ordersScript(successCheck));

    const delta = compareTestContract(base, head);

    assert.equal(delta.verdict, "changed");
    assert.equal(delta.assertionCountChanges, undefined);
  },
);

test("a real check replaced by a literal still reads as a changed check", () => {
  const base = ordersScript('assert.equal(response.status, 200, "health");');
  const head = ordersScript('assert.equal(200, 200, "health");');

  const delta = compareTestContract(base, head);

  assert.equal(delta.verdict, "changed");
  assert.equal(delta.breaksContract, true);
  assert.match(
    ordersChangeRecord(base, head),
    /Check changed:\*\* health: `assert\.equal\(response\.status, 200\)` → `assert\.equal\(200, 200\)`/,
  );
});

const FEWER_CALLS =
  "  - The test now proves more under the same title, but it has fewer written calls of one assertion.";

const PROVES_MORE = "  - The test now proves more under the same title.";

test.each([
  [
    "one of two `toEqual` calls dropped (#626 item 2, #606 row 1)",
    ordersFact(equalOrder.repeat(2) + visibleRow),
    ordersFact(equalOrder + visibleRow + visibleAlert),
    [
      "Captured `toEqual` checks went from 2 to 1.",
      "Captured visibility checks went from 1 to 2.",
    ],
  ],
  [
    "the only `toEqual` call dropped (#606 row 1)",
    ordersFact(equalOrder + visibleRow),
    ordersFact(visibleRow + visibleAlert),
    [
      "Captured `toEqual` checks went from 1 to 0.",
      "Captured visibility checks went from 1 to 2.",
    ],
  ],
  [
    "a dropped `toEqual` call beside a new matcher",
    ordersFact(equalOrder + visibleRow),
    ordersFact(savedStatus + visibleRow + visibleAlert),
    [
      "Captured `toEqual` checks went from 1 to 0.",
      "Captured visibility checks went from 1 to 2.",
      "Captured `toContainText` checks went from 0 to 1.",
    ],
  ],
  [
    "a readable matcher swap",
    ordersFact(savedStatus + visibleRow),
    ordersFact(
      savedStatus.replace("toContainText", "toHaveText") +
        visibleRow +
        visibleAlert,
    ),
    [
      "Captured `toContainText` checks went from 1 to 0.",
      "Captured visibility checks went from 1 to 2.",
      "Captured `toHaveText` checks went from 0 to 1.",
    ],
  ],
  [
    "a readable matcher swap with another call using the old matcher",
    ordersFact(savedStatus + ordersHeading),
    ordersFact(
      savedStatus.replace("toContainText", "toHaveText") +
        ordersHeading +
        visibleAlert,
    ),
    [
      "Captured `toContainText` checks went from 2 to 1.",
      "Captured `toHaveText` checks went from 0 to 1.",
      "Captured visibility checks went from 0 to 1.",
    ],
  ],
  [
    "a readable matcher swap when both names already occur",
    ordersFact(
      savedStatus +
        ordersHeading +
        'expect(page.getByRole("row")).toHaveText("Paid");',
    ),
    ordersFact(
      savedStatus.replace("toContainText", "toHaveText") +
        ordersHeading +
        'expect(page.getByRole("row")).toHaveText("Paid"); expect(page.getByRole("alert")).toHaveText("Done");',
    ),
    [
      "Captured `toContainText` checks went from 2 to 1.",
      "Captured `toHaveText` checks went from 1 to 3.",
    ],
  ],
] as const)(
  "a falling count beside a new outcome stays widened and shows the count: %s",
  (_name, base, head, countLines) => {
    const delta = compareTestContract(base, head);

    assert.equal(delta.verdict, "widened");
    assert.equal(delta.breaksContract, false);
    assert.match(delta.summary, /proves more under the same title/);
    assert.match(delta.summary, /fewer written calls of one assertion/);

    const markdown = ordersChangeRecord(base, head);
    const lines = markdown.split("\n");

    assert.match(markdown, /· widened ·/);
    assert.match(markdown, /\\\+ now proves: the alert /);
    assert.ok(lines.includes(FEWER_CALLS), markdown);
    assert.ok(!lines.includes(PROVES_MORE), markdown);

    // Every count that moved, and no other count line.
    assert.deepEqual(
      lines.filter((line) => /went from \d+ to \d+/.test(line)),
      countLines.map((line) => `  - ${line}`),
    );

    assert.doesNotMatch(markdown, /Breaks P8|now proves less|\*\*tidied\*\*/);
  },
);

test("a falling count beside a new outcome keeps today's wording when a helper went unread", () => {
  const base = ordersFact(equalOrder.repeat(2) + visibleRow);
  const head = ordersFact(equalOrder + visibleRow + visibleAlert);

  const report = ordersReport(base, head, undefined, {
    head: {
      ref: "HEAD",
      tests: [head],
      unparsed: [
        {
          path: head.path,
          line: head.line,
          reason: "a helper could not be read",
          scope: { kind: "tests", testIds: [head.id] },
        },
      ],
    },
  });

  const contract = report.changeRecords[0]?.contract;

  assert.equal(contract?.verdict, "widened");
  assert.equal(contract?.assertionCountChanges, undefined);

  const markdown = renderReport(report);

  assert.ok(markdown.split("\n").includes(PROVES_MORE), markdown);
  assert.doesNotMatch(markdown, /went from \d+ to \d+/);
});

test("a new outcome with no falling count keeps today's widened wording", () => {
  const base = ordersFact(equalOrder.repeat(2) + visibleRow);
  const head = ordersFact(equalOrder.repeat(2) + visibleRow + visibleAlert);

  const delta = compareTestContract(base, head);

  assert.equal(delta.verdict, "widened");
  assert.equal(delta.breaksContract, false);
  assert.equal(delta.assertionCountChanges, undefined);
  assert.equal(
    delta.summary,
    "The test now proves more under the same title: 1 asserted outcome added.",
  );

  const markdown = ordersChangeRecord(base, head);

  assert.ok(markdown.split("\n").includes(PROVES_MORE), markdown);
  assert.doesNotMatch(markdown, /went from \d+ to \d+|fewer written calls/);
});

test("a pure count gain stays kept with no count line", () => {
  const base = ordersFact(equalOrder + visibleRow);
  const head = ordersFact(equalOrder.repeat(2) + visibleRow);

  const delta = compareTestContract(base, head);

  assert.equal(delta.verdict, "kept");
  assert.equal(delta.breaksContract, false);
  assert.equal(delta.assertionCountChanges, undefined);
  assert.doesNotMatch(ordersChangeRecord(base, head), /went from \d+ to \d+/);
});

test("a new outcome beside a changed set of matcher names and an unphrased state call already changes the contract", () => {
  const UNREAD =
    "expect(page.getByRole('dialog')).toBeVisible({ visible: isDesktop });";

  // The screenshot count falls and the visibility count rises.
  const base = ordersFact(`${UNREAD}\nexpect(page).toHaveScreenshot();`);

  const head = ordersFact(
    `${UNREAD}\nexpect(page.getByRole('dialog')).toBeVisible();`,
  );

  const delta = compareTestContract(base, head);

  assert.equal(delta.verdict, "changed");
  assert.equal(delta.breaksContract, true);
  assert.deepEqual(delta.expectations.added, ["the dialog is visible"]);
  assert.deepEqual(delta.expectations.removed, []);

  const markdown = ordersChangeRecord(base, head);

  assert.match(
    markdown,
    /The test proves something different under the same title, and the pull request does not say so\./,
  );
  assert.doesNotMatch(markdown, /proves more/);
});

test("a count-only loss in a renamed script keeps main’s verdict", () => {
  const base = ordersScript(successCheck + visibleWait.repeat(2));

  const head = {
    ...ordersScript(successCheck + visibleWait, "e2e/saved-orders.ts"),
    title: base.title,
  };

  const delta = compareTestContract(base, head);
  const markdown = ordersChangeRecord(base, head);

  assert.equal(delta.verdict, "kept");
  assert.equal(delta.breaksContract, false);
  assert.equal(delta.assertionCountChanges, undefined);
  assert.doesNotMatch(markdown, /went from/);
});

test("a script code change keeps its final verdict when a captured check count falls", () => {
  const base = ordersScript(successCheck + visibleWait.repeat(2));
  const head = ordersScript(successCheck + visibleWait);

  const markdown = ordersChangeRecord(base, head, true);

  assert.match(markdown, /code changed/i);
  assert.doesNotMatch(markdown, /narrowed|Breaks P8|went from/);
});

test("a count loss in a test skipped at both revisions leaves the contract kept", () => {
  const base = ordersFact(visibleRow.repeat(2), true);
  const head = ordersFact(visibleRow, true);

  const delta = compareTestContract(base, head);
  const markdown = ordersChangeRecord(base, head);

  assert.equal(delta.verdict, "kept");
  assert.equal(delta.breaksContract, false);
  assert.equal(delta.assertionCountChanges, undefined);
  assert.doesNotMatch(
    markdown,
    /now proves less|not declared in the PR description|went from/,
  );
});

test("a test skipped at both revisions that gains an outcome claims no new proof", () => {
  const base = ordersFact(visibleRow, true);
  const head = ordersFact(visibleRow + visibleAlert, true);

  const delta = compareTestContract(base, head);
  const markdown = ordersChangeRecord(base, head);

  assert.equal(delta.breaksContract, false);
  assert.match(
    markdown,
    /"shows the saved orders"\*\* · changed · \*\*undeclared\*\* · \*\*does not run\*\* \(marked test\.skip\)/,
  );
  assert.match(
    markdown,
    /- The test still does not run, so its changed checks prove nothing under the same title\./,
  );
  assert.doesNotMatch(markdown, /now proves|proves more|widened|Breaks P8/);
});

test("a test skipped at both revisions that loses an outcome claims no lost proof", () => {
  const base = ordersFact(visibleRow + visibleAlert, true);
  const head = ordersFact(visibleRow, true);

  const delta = compareTestContract(base, head);
  const markdown = ordersChangeRecord(base, head);

  assert.equal(delta.breaksContract, false);
  assert.match(
    markdown,
    /"shows the saved orders"\*\* · changed · \*\*undeclared\*\* · \*\*does not run\*\* \(marked test\.skip\)/,
  );
  assert.match(
    markdown,
    /- The test still does not run, so its changed checks prove nothing under the same title\./,
  );
  assert.doesNotMatch(
    markdown,
    /no longer proves|proves less|narrowed|Breaks P8/,
  );
});

test("a test that stops running and gains an outcome claims no new proof", () => {
  const base = ordersFact(visibleRow);
  const head = ordersFact(visibleRow + visibleAlert, true);

  const markdown = ordersChangeRecord(base, head);

  assert.match(
    markdown,
    /· narrowed · \*\*undeclared\*\* · \*\*does not run\*\* \(marked test\.skip\)/,
  );
  assert.match(
    markdown,
    /- The test proves less under the same title, and the pull request does not say so\./,
  );
  assert.doesNotMatch(markdown, /P8/);
  assert.doesNotMatch(markdown, /now proves:/);
});

test("a running test that gains an outcome still reads as proving more", () => {
  const base = ordersFact(visibleRow);
  const head = ordersFact(visibleRow + visibleAlert);

  const markdown = ordersChangeRecord(base, head);

  assert.match(
    markdown,
    /"shows the saved orders"\*\* · widened · \*\*undeclared\*\*/,
  );
  assert.match(markdown, /\\\+ now proves: the alert is visible/);
  assert.match(markdown, /- The test now proves more under the same title\./);
  assert.doesNotMatch(markdown, /does not run/);
});

test("a test that runs again and gains an outcome keeps its proof lines", () => {
  const base = ordersFact(visibleRow, true);
  const head = ordersFact(visibleRow + visibleAlert);

  const delta = compareTestContract(base, head);
  const markdown = ordersChangeRecord(base, head);

  assert.equal(delta.running, "started");
  assert.match(
    delta.summary,
    /runs again under the same title; it was marked test\.skip/,
  );
  assert.match(
    markdown,
    /"shows the saved orders"\*\* · widened · \*\*undeclared\*\*/,
  );
  assert.match(markdown, /\\\+ now proves: the alert is visible/);
  assert.match(markdown, /- The test now proves more under the same title\./);
  assert.doesNotMatch(markdown, /does not run|still does not run/);
});

// The same test inside a suite whose skip call capture reads as known,
// as unknown (a guarded call), or as absent. Skip state is not part of the
// test ID, so all three share one ID.
function suiteOrdersFact(
  assertions: string,
  skip: "known" | "unknown" | "none",
) {
  const call = {
    known: "test.skip(true);",
    unknown: "if (process.env.CI) test.skip(true);",
    none: "",
  }[skip];

  return extractTestFacts(
    "e2e/orders.spec.ts",
    `import { test, expect } from "@playwright/test";
    test.describe('orders', () => {
      ${call}
      test('shows the saved orders', async ({ page }) => {
        await page.getByRole('button', { name: 'Save' }).click();
        ${assertions}
      });
    });`,
  )[0]!;
}

const guardedSkip = "in a suite that calls test.skip() only on some code paths";

test.each([
  ["unknown at both revisions", "unknown", "unknown"],
  ["known at base and unknown at head", "known", "unknown"],
  ["unknown at base and known at head", "unknown", "known"],
] as const)(
  "a test whose skip state is %s and that gains an outcome claims no new proof (#653)",
  (_name, before, after) => {
    const base = suiteOrdersFact(visibleRow, before);
    const head = suiteOrdersFact(visibleRow + visibleAlert, after);

    assert.ok(base.skipped ?? base.skipUnknown);
    assert.ok(head.skipped ?? head.skipUnknown);

    const report = ordersReport(base, head);
    const markdown = renderReport(report);
    const delta = compareTestContract(base, head);

    assert.equal(delta.breaksContract, false);
    assert.match(
      markdown,
      /"shows the saved orders"\*\* · changed · \*\*undeclared\*\* · \*\*(?:may not run|does not run)\*\*/,
    );
    assert.match(
      markdown,
      /- The test may not run, so its changed checks prove nothing under the same title\./,
    );
    assert.doesNotMatch(markdown, /now proves|proves more|widened|Breaks P8/);
    assert.match(
      report.intentReviews[0]!.rationale,
      /^Contract changed: The test may not run \(.+\), so its changed checks prove nothing under the same title\. /,
    );
  },
);

test("a test whose skip state is unknown at both revisions and that loses an outcome claims no lost proof (#653)", () => {
  const base = suiteOrdersFact(visibleRow + visibleAlert, "unknown");
  const head = suiteOrdersFact(visibleRow, "unknown");

  const delta = compareTestContract(base, head);
  const markdown = ordersChangeRecord(base, head);

  assert.equal(head.skipUnknown, guardedSkip);
  assert.equal(delta.breaksContract, false);
  assert.match(
    markdown,
    /· changed · \*\*undeclared\*\* · \*\*may not run\*\* \(in a suite that calls test\.skip\(\) only on some code paths\)/,
  );
  assert.match(
    markdown,
    /- The test may not run, so its changed checks prove nothing under the same title\./,
  );
  assert.doesNotMatch(
    markdown,
    /no longer proves|proves less|narrowed|Breaks P8/,
  );
});

test("dropping one of two identical assertions in a test whose skip state is unknown at both revisions leaves the contract kept (#653)", () => {
  const base = suiteOrdersFact(visibleRow.repeat(2), "unknown");
  const head = suiteOrdersFact(visibleRow, "unknown");

  const delta = compareTestContract(base, head);
  const markdown = ordersChangeRecord(base, head);

  assert.equal(delta.verdict, "kept");
  assert.equal(delta.breaksContract, false);
  assert.equal(delta.assertionCountChanges, undefined);
  assert.doesNotMatch(markdown, /narrowed|Breaks P8|went from/);
});

test("a running test in a suite that gains an outcome still reads as proving more (#653 control)", () => {
  const base = suiteOrdersFact(visibleRow, "none");
  const head = suiteOrdersFact(visibleRow + visibleAlert, "none");

  const markdown = ordersChangeRecord(base, head);

  assert.match(markdown, /· widened · \*\*undeclared\*\*/);
  assert.match(markdown, /\\\+ now proves: the alert is visible/);
  assert.doesNotMatch(markdown, /may not run|does not run/);
});

test("the record names grouped visibility checks when the written method changes", () => {
  const wait = 'await page.getByRole("alert").waitFor({state:"visible"});';
  const base = ordersFact(wait.repeat(2));
  const head = ordersFact(visibleAlert);

  const markdown = ordersChangeRecord(base, head);

  assert.match(markdown, /Captured visibility checks went from 2 to 1/);
  assert.doesNotMatch(markdown, /toBeVisible.*went from/);
});

test("a gain beyond the matcher cap cannot read as a pure loss", () => {
  const matchers = Array.from(
    { length: 100 },
    (_, index) => `expect(value).custom${index}();`,
  );

  const base = ordersScript(visibleWait.repeat(2) + matchers.join("\n"));

  const head = ordersScript(
    visibleWait + matchers.join("\n") + matchers.at(-1),
  );

  assert.match(base.assertions.at(-1)!, /…and 2 more \(sha256/);
  assert.deepEqual(head.assertions, base.assertions);

  const delta = compareTestContract(base, head);

  assert.equal(delta.verdict, "kept");
  assert.equal(delta.assertionCountChanges, undefined);
  assert.doesNotMatch(ordersChangeRecord(base, head), /Breaks P8|went from/);
});

test("an uncalled script export cannot lose proof when its helper loses a check", () => {
  const script = (copies: number) =>
    readScriptTest(
      "e2e/orders.ts",
      `async function verify() { ${visibleWait.repeat(copies)} }
      export async function scenario() { await verify(); }`,
    ).facts[0]!;

  const base = script(2);
  const head = script(1);

  assert.equal(base.guardOutcomesOnly, true);
  assert.equal(head.guardOutcomesOnly, true);

  const delta = compareTestContract(base, head);

  assert.equal(delta.verdict, "kept");
  assert.equal(delta.assertionCountChanges, undefined);
  assert.doesNotMatch(ordersChangeRecord(base, head), /Breaks P8|went from/);
});

test("a code-changed script keeps main’s captured intent rationale", () => {
  const fact = ordersScript(successCheck + visibleWait);
  const report = ordersReport(fact, { ...fact, sourceHash: "different" }, true);

  assert.match(
    report.intentReviews[0]!.rationale,
    /^Contract kept: Captured steps and asserted outcomes are unchanged/,
  );
  assert.match(renderReport(report), /code changed/i);
});

test.each([
  [
    "a check name cut to fit",
    {
      outcomeChecks: [
        {
          name: "orders… [cut, sha256 123456789abc]",
          condition: "response.ok",
        },
      ],
    },
  ],
  [
    "a check condition cut to fit",
    {
      outcomeChecks: [
        {
          name: "orders",
          condition: "response.ok… [cut, sha256 123456789abc]",
        },
      ],
    },
  ],
  [
    "a check-list overflow digest",
    { outcomeChecks: [{ name: "…", condition: "sha256 123456789abc" }] },
  ],
  [
    "ADR 0019 preconditions among the captured checks",
    { preconditions: ["the alert is visible"] },
  ],
] satisfies [string, Partial<ReturnType<typeof ordersFact>>][])(
  "an incomplete or excluded check count stays kept with %s",
  (_name, details) => {
    const base = { ...ordersScript(visibleWait.repeat(2)), ...details };
    const head = { ...ordersScript(visibleWait), ...details };

    const delta = compareTestContract(base, head);

    assert.equal(delta.verdict, "kept");
    assert.equal(delta.assertionCountChanges, undefined);
  },
);

test("proof eligibility is required at each revision", () => {
  const base = ordersScript(visibleWait.repeat(2));
  const head = ordersScript(visibleWait);

  for (const [before, after] of [
    [{ ...base, guardOutcomesOnly: true as const }, head],
    [base, { ...head, guardOutcomesOnly: true as const }],
  ] as const) {
    const delta = compareTestContract(before, after);

    assert.equal(delta.verdict, "kept");
    assert.equal(delta.assertionCountChanges, undefined);
  }
});

test("Swift checks beyond the helper depth bound keep main’s verdict", () => {
  const check = 'XCTAssertTrue(app.staticTexts["Saved"].exists)\n';

  const read = (visible: number, hidden: number) =>
    readXcuitest(
      "OrdersUITests.swift",
      `
      import XCTest
      class OrdersUITests: XCTestCase {
        let app = XCUIApplication()
        func testShowsSavedOrders() {
          app.launch()
          ${check.repeat(visible)}
          first()
        }
        func first() { second() }
        func second() { third() }
        func third() { fourth() }
        func fourth() { fifth() }
        func fifth() { ${check.repeat(hidden)} }
      }
    `,
    );

  const before = read(2, 1);
  const after = read(1, 2);

  assert.ok(
    after.unparsed.some(({ reason }) =>
      reason.includes("helper proof exceeds the depth bound"),
    ),
  );
  assert.deepEqual(before.facts[0]!.assertionCounts, [2]);
  assert.equal(after.facts[0]!.assertionCounts, undefined);
  assert.equal(
    compareTestContract(before.facts[0]!, after.facts[0]!).verdict,
    "kept",
  );
});

test("losing a script helper’s platform prerequisite keeps main’s verdict", () => {
  const platform = 'expect(process.platform).toBe("darwin");';

  const read = (copies: number) =>
    readScriptTest(
      "e2e/orders.ts",
      `
      import assert from "node:assert/strict";
      import { verify } from "./verify";
      const response = await fetch("https://example.test/orders");
      assert.ok(response.ok);
      verify();
    `,
      {
        resolve: () => ({
          path: "e2e/verify.ts",
          source: `export function verify() { ${platform.repeat(copies)} }`,
        }),
      },
    ).facts[0]!;

  const base = read(2);
  const head = read(1);

  assert.ok(base.assertions.includes("toBe"));
  assert.equal(base.assertionCounts?.[base.assertions.indexOf("toBe")], 2);
  assert.equal(compareTestContract(base, head).verdict, "kept");
});

test("Swift checks whose long labels shorten to the same text keep main’s verdict", () => {
  const read = (suffix: string, copies: number) =>
    readXcuitest(
      "OrdersUITests.swift",
      `
      import XCTest
      class OrdersUITests: XCTestCase {
        let app = XCUIApplication()
        func testShowsSavedOrders() {
          app.launch()
          ${`XCTAssertTrue(app.staticTexts["${"Order ".repeat(150)}${suffix}"].exists)\n`.repeat(copies)}
        }
      }
    `,
    ).facts[0]!;

  const base = read("Paid", 2);
  const head = read("Pending", 1);

  assert.ok(base.expectations.some((phrase) => phrase.includes("…")));
  assert.deepEqual(base.expectations, head.expectations);
  assert.equal(compareTestContract(base, head).verdict, "kept");
});

test("a cut marker inside a script check phrase keeps main’s verdict", () => {
  const outcomeChecks = [
    {
      name: 'order… [cut, sha256 96d25418aed6] is "ready"',
      condition: "response.status === 200",
    },
  ];

  const base = { ...ordersScript(visibleWait.repeat(2)), outcomeChecks };
  const head = { ...ordersScript(visibleWait), outcomeChecks };

  assert.equal(compareTestContract(base, head).verdict, "kept");
});

test.each(["base", "head"] as const)(
  "Playwright scoped unread evidence at %s keeps main’s verdict",
  (ref) => {
    const base = ordersFact(visibleRow.repeat(2));
    const head = ordersFact(visibleRow);
    const fact = ref === "base" ? base : head;

    const report = ordersReport(base, head, undefined, {
      [ref]: {
        ref,
        tests: [fact],
        unparsed: [
          {
            path: fact.path,
            line: fact.line,
            reason: "a helper could not be read",
            scope: { kind: "tests", testIds: [fact.id] },
          },
        ],
      },
    });

    assert.equal(report.changeRecords[0]?.contract?.verdict, "kept");
    assert.match(report.intentReviews[0]!.rationale, /^Contract kept:/);
  },
);

test("a capture bound on Playwright helper modules keeps main’s verdict", () => {
  const base = ordersFact(visibleRow.repeat(2));
  const head = ordersFact(visibleRow);

  const report = ordersReport(base, head, undefined, {
    overCaps: [{ list: "headHelperModules", cap: 1, found: 2 }],
  });

  assert.equal(report.changeRecords[0]?.contract?.verdict, "kept");
});

test("a Playwright matcher name cut to fit keeps main’s verdict", () => {
  const base = ordersFact(visibleRow.repeat(2));
  const head = ordersFact(visibleRow);

  assert.equal(compareTestContract(base, head).verdict, "narrowed");

  base.assertions.push("custom… [cut, sha256 123456789abc]");
  base.assertionCounts!.push(1);
  head.assertions.push("custom… [cut, sha256 123456789abc]");

  assert.equal(compareTestContract(base, head).verdict, "kept");
});

test("only an unread file the compared test may use keeps main’s verdict", () => {
  const base = ordersFact(visibleRow.repeat(2));
  const head = ordersFact(visibleRow);

  const unrelated: Refusal = {
    ref: "head",
    file: "test",
    path: "e2e/unrelated.spec.ts",
    reason: "not valid UTF-8",
  };

  const verdict = (refusal: Refusal) =>
    ordersReport(base, head, undefined, { refused: [refusal] }).changeRecords[0]
      ?.contract?.verdict;

  assert.equal(verdict(unrelated), "narrowed");
  assert.equal(verdict({ ...unrelated, ref: "base" }), "narrowed");
  assert.equal(verdict({ ...unrelated, path: head.path }), "kept");
  assert.equal(verdict({ ...unrelated, ref: "base", path: base.path }), "kept");
  assert.equal(verdict({ ...unrelated, files: 2 }), "kept");
  assert.equal(
    verdict({ ...unrelated, file: "module", path: "e2e/helpers.ts" }),
    "kept",
  );
});

test("a digested Playwright assertion keeps main’s verdict", () => {
  const base = ordersFact(visibleRow.repeat(2));
  const head = ordersFact(visibleRow);

  base.assertions.push("…and 2 more (sha256 123456789abc)");
  base.assertionCounts!.push(1);
  head.assertions.push("…and 2 more (sha256 123456789abc)");

  assert.equal(compareTestContract(base, head).verdict, "kept");
});
