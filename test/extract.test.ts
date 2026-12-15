import assert from "node:assert/strict";
import { describe, test } from "vitest";

import { englishFromFact } from "../src/deterministic-reviewer.js";
import {
  extractTestFacts,
  extractTests,
  moduleSpecifiers,
} from "../src/extract.js";
import { previewSupport, readPreview } from "./preview.js";

test("browser filtering is opt-in and leaves retained facts unchanged", () => {
  const source = `import { chromium } from 'playwright';
test('names the team members', () => { assert.deepEqual(['ada'], ['ada']); });
test('opens a blank browser page', async () => { await chromium.launch(); });`;

  const original = extractTests("tests/teams.test.ts", source);
  assert.deepEqual(
    original.facts.map((fact) => fact.title),
    ["names the team members", "opens a blank browser page"],
  );

  const filtered = extractTests("tests/teams.test.ts", source, {
    browserImports: ["playwright"],
  });

  assert.deepEqual(filtered.facts, original.facts.slice(1));
});

test("configured and relative test runners keep tests without browser actions", () => {
  for (const declaration of [
    "import { test } from '@playwright/test';",
    "import test from '@playwright/test';",
    "const { test } = require('@playwright/test');",
    "import { test } from '../fixtures';",
    "const { test } = require('../fixtures');",
  ]) {
    const source = `${declaration}
test('health endpoint answers', async ({ request }) => { expect((await request.get('/health')).ok()).toBe(true); });`;

    assert.deepEqual(
      extractTests("tests/health.test.ts", source, {
        browserImports: ["@playwright/test", "playwright"],
      }),
      extractTests("tests/health.test.ts", source),
      declaration,
    );
  }
});

test("global tests keep browser value uses and exclude type-only uses", () => {
  for (const [declaration, body, retained] of [
    [
      "import browser from 'playwright';",
      "await browser.chromium.launch();",
      true,
    ],
    [
      "import * as browser from 'playwright';",
      "await browser.chromium.launch();",
      true,
    ],
    [
      "import { chromium as engine } from 'playwright';",
      "await engine.launch();",
      true,
    ],
    [
      "const { chromium: engine } = require('playwright');",
      "await engine.launch();",
      true,
    ],
    [
      "import { chromium } from 'playwright';",
      "let unused: typeof chromium;",
      false,
    ],
    [
      "import type { Browser } from 'playwright';",
      "let unused: Browser;",
      false,
    ],
    [
      "import { type Browser } from 'playwright';",
      "let unused: Browser;",
      false,
    ],
    ["", "await page.goto('/teams');", true],
    ["", "await page.getByRole('heading').waitFor();", true],
    ["", "await page.locator('h1');", true],
    ["", "await page.$('h1');", true],
    ["", "await page.$$('h1');", true],
  ] as const) {
    const source = `${declaration}
it('reads the team page', async () => { ${body} });
it('names the team members', () => { assert.deepEqual(['ada'], ['ada']); });`;

    const { facts } = extractTests("tests/teams.test.ts", source, {
      browserImports: ["playwright"],
    });

    assert.deepEqual(
      facts.map((fact) => fact.title),
      retained ? ["reads the team page"] : [],
      source,
    );
  }
});

test("helper browser bindings come from their own file and relative imports keep their meaning", () => {
  const source = `import { chromium as engine } from 'playwright';
import { openPage } from './support/browser';
test('opens a blank browser page', async () => { await openPage(); });`;

  for (const [declaration, retained] of [
    ["import { chromium as engine } from 'playwright';", true],
    ["import { chromium as engine } from './fixtures';", false],
    ["const engine = { launch: async () => undefined };", false],
  ] as const) {
    const { facts } = extractTests("tests/teams.test.ts", source, {
      browserImports: ["playwright", "./fixtures"],
      resolve: (specifier) =>
        specifier === "./support/browser"
          ? {
              path: "tests/support/browser.ts",
              source: `${declaration}\nexport async function openPage() { return engine.launch(); }`,
            }
          : undefined,
    });

    assert.deepEqual(
      facts.map((fact) => fact.title),
      retained ? ["opens a blank browser page"] : [],
      declaration,
    );
  }
});

test("browser filtering preserves unread test entries", () => {
  const source = `import { chromium } from 'playwright';
test(titleFromEnvironment, () => {});
test('runs the supplied check', suppliedBody);
test('names the team members', () => { assert.deepEqual(['ada'], ['ada']); });`;

  const filtered = extractTests("tests/teams.test.ts", source, {
    browserImports: ["playwright"],
  });

  assert.deepEqual(filtered.facts, []);
  assert.deepEqual(
    filtered.unparsed,
    extractTests("tests/teams.test.ts", source).unparsed,
  );
  assert.equal(filtered.unparsed.length, 2);
});

test("names the innermost helper a step came from", () => {
  const fact = readPreview(
    `await openPreview(page, 'a'); await page.locator('[data-id="a"]').click();`,
  );

  assert.deepEqual(fact.steps, [
    'opens "/catalogue"',
    'clicks the "SHOW ALL" button',
    "clicks the button matching /^chart(?: |$)/i",
    'clicks the element at `[data-id="a"]`',
  ]);
  assert.deepEqual(fact.stepHelpers, {
    'clicks the "SHOW ALL" button': "waitForReady",
    "clicks the button matching /^chart(?: |$)/i": "waitForReady",
  });
});

test("a test that calls no helper has no stepHelpers", () => {
  const fact = readPreview(
    "await page.getByRole('button', { name: 'Add' }).click();",
  );

  assert.equal("stepHelpers" in fact, false);
});

test("helper names follow the first action with each phrase, ignoring titles", () => {
  const fact = readPreview(`
    await page.getByRole('button', { name: 'SHOW ALL' }).click();
    await test.step('clicks the button matching /^chart(?: |$)/i', async () => {
      await openPreview(page, 'a');
    });
    await page.getByRole('button', { name: /^chart(?: |$)/i }).click();
  `);

  assert.deepEqual(fact.stepHelpers, {
    "clicks the button matching /^chart(?: |$)/i": "waitForReady",
  });
});

test("renaming an imported inner helper keeps the source hash", () => {
  const body = "await openPreview(page, 'a');";
  const before = readPreview(body);

  const after = readPreview(
    body,
    previewSupport.replaceAll("waitForReady", "requirePreviewReady"),
  );

  assert.equal(before.sourceHash, after.sourceHash);
  assert.deepEqual(before.steps, after.steps);
  assert.deepEqual(after.stepHelpers, {
    'clicks the "SHOW ALL" button': "requirePreviewReady",
    "clicks the button matching /^chart(?: |$)/i": "requirePreviewReady",
  });
});

test("regex role names describe asserted and waited-for targets", () => {
  const [fact] = extractTestFacts(
    "tests/save.spec.ts",
    `import { test, expect } from '@playwright/test';
     test('shows the save action', async ({ page }) => {
       await expect(page.getByRole('button', { name: /^Save/i })).toBeVisible();
       await page.getByRole('button', { name: /^Save/i }).waitFor();
     });`,
  );

  assert.deepEqual(fact?.expectations, [
    "the button matching /^Save/i is visible",
  ]);
});

test("extracts user interactions, observable assertions, and semantic locators", () => {
  const source = `
    import { test, expect } from '@playwright/test';
    test('shows an error when the session has expired', async ({ page }) => {
      await page.getByRole('button', { name: 'Join' }).click();
      await expect(page.getByText('Session expired')).toBeVisible();
    });
  `;

  const [fact] = extractTestFacts("tests/session.spec.ts", source);

  assert.equal(fact?.title, "shows an error when the session has expired");
  assert.deepEqual(fact?.interactions, ["click"]);
  assert.deepEqual(fact?.assertions, ["toBeVisible"]);
  assert.deepEqual(fact?.semanticLocators, ["getByRole", "getByText"]);
  assert.equal(fact?.orientation.score, 100);
  assert.deepEqual(fact?.orientation.deductions, []);
});

test("deducts orientation points for implementation-coupled evidence", () => {
  const source = `
    test('submits the form', async ({ page }) => {
      await page.locator('.join-button').click();
      await expect(requestSpy).toHaveBeenCalled();
    });
  `;

  const [fact] = extractTestFacts("tests/session.spec.ts", source);

  assert.equal(fact?.orientation.score, 65);
  assert.deepEqual(fact?.orientation.deductions, [
    {
      points: 20,
      reason:
        "asserts implementation state instead of an observable product outcome",
      principle: "P4",
    },
    {
      points: 15,
      reason: "uses structural selectors without a semantic locator",
      principle: "P5",
    },
  ]);
});

test("counts negated, soft, poll, and toPass assertions as observable evidence", () => {
  // One kind of assertion per test, so a kind that is not counted leaves its
  // test with no assertion instead of hiding behind another's matcher.
  const source = `
    import { test, expect } from '@playwright/test';
    test('closes the dialog', async ({ page }) => {
      await page.getByRole('button', { name: 'Close' }).click();
      await expect(page.getByRole('dialog')).not.toBeVisible();
    });
    test('shows the saved notice', async ({ page }) => {
      await page.getByRole('button', { name: 'Save' }).click();
      await expect.soft(page.getByText('Saved')).toBeVisible();
    });
    test('empties the status list', async ({ page }) => {
      await page.getByRole('button', { name: 'Clear' }).click();
      await expect.poll(() => page.getByRole('status').count()).toBe(0);
    });
    test('shows the synced notice', async ({ page }) => {
      await page.getByRole('button', { name: 'Sync' }).click();
      await expect(async () => {
        await expect(page.getByText('Synced')).toBeVisible();
      }).toPass();
    });
  `;

  const facts = extractTestFacts("tests/dialog.spec.ts", source);

  assert.deepEqual(
    facts.map((fact) => [fact.title, fact.assertions, fact.orientation]),
    [
      ["closes the dialog", ["toBeVisible"], { score: 100, deductions: [] }],
      [
        "shows the saved notice",
        ["toBeVisible"],
        { score: 100, deductions: [] },
      ],
      ["empties the status list", ["toBe"], { score: 100, deductions: [] }],
      [
        "shows the synced notice",
        ["toPass", "toBeVisible"],
        { score: 100, deductions: [] },
      ],
    ],
  );
});

test("treats a generic assertion on internal state as implementation-coupled", () => {
  const source = `
    test('updates the join state', async ({ page }) => {
      await page.getByRole('button', { name: 'Join' }).click();
      await expect(internalState).toEqual({ joined: true });
    });
  `;

  const [fact] = extractTestFacts("tests/session.spec.ts", source);

  assert.equal(fact?.orientation.score, 80);
  assert.deepEqual(fact?.orientation.deductions, [
    {
      points: 20,
      reason:
        "asserts implementation state instead of an observable product outcome",
      principle: "P4",
    },
  ]);
});

test("derives plain-English steps and expectations from what the test does", () => {
  const source = `
    import { test, expect } from '@playwright/test';
    test('refuses an expired session with a visible reason', async ({ page }) => {
      await page.goto('/sessions');
      await page.getByLabel('Email').fill('user@example.com');
      await page.getByRole('button', { name: 'Join' }).click();
      await expect(page.getByText('Session expired')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Join' })).toBeDisabled();
      await expect(page).toHaveURL('/sessions/expired');
    });
  `;

  const { facts } = extractTests("e2e/session.spec.ts", source);

  assert.deepEqual(facts[0]?.steps, [
    'opens "/sessions"',
    'fills the "Email" field',
    'clicks the "Join" button',
  ]);
  assert.deepEqual(facts[0]?.expectations, [
    'the "Session expired" text is visible',
    'the "Join" button is disabled',
    'the page URL becomes "/sessions/expired"',
  ]);
  assert.equal(facts[0]?.readability.score, 100);
});

test("describes negated expectations truthfully", () => {
  const source = `
    import { test, expect } from '@playwright/test';
    test('keeps the dialog closed after cancelling', async ({ page }) => {
      await page.getByRole('button', { name: 'Cancel' }).click();
      await expect(page.getByRole('dialog')).not.toBeVisible();
    });
  `;

  const { facts } = extractTests("e2e/dialog.spec.ts", source);

  assert.deepEqual(facts[0]?.expectations, ["the dialog is not visible"]);
});

test("reads a false state option as a negated outcome, as .not does", () => {
  const source = `
    import { test, expect } from '@playwright/test';
    test('dismisses the cookie banner for good', async ({ page }) => {
      await page.getByRole('button', { name: 'Dismiss' }).click();
      await expect(page.getByRole('dialog')).toBeVisible({ visible: false });
      await expect(page.getByRole('checkbox')).toBeChecked({ checked: false, timeout: 500 });
      await expect(page.getByRole('button')).toBeEnabled({ enabled: false });
      await expect(page.getByRole('textbox')).toBeEditable({ editable: false });
      await expect(page.getByRole('banner')).toBeAttached({ attached: false });
      await expect(page.getByRole('link')).not.toBeVisible({ visible: false });
      await expect(page.getByRole('switch')).toBeChecked({ checked: true });
      await expect(page.getByRole('alert')).toBeVisible({ timeout: 500 });
      await expect(page.getByRole('status')).toBeVisible({ ...options, visible: false });
      await expect(page.getByRole('row')).toBeVisible({ checked: false });
    });
  `;

  const { facts } = extractTests("e2e/banner.spec.ts", source);

  assert.deepEqual(facts[0]?.expectations, [
    "the dialog is not visible",
    "the checkbox is not checked",
    "the button is not enabled",
    "the textbox is not editable",
    "the banner is not present",
    "the link is visible",
    "the switch is checked",
    "the alert is visible",
    "the status is not visible",
    "the row is visible",
  ]);
});

test("reads toBeChecked with indeterminate: true as partly checked, never as checked", () => {
  const source = `
    import { test, expect } from '@playwright/test';
    test('selects some rows from the list', async ({ page }) => {
      await page.getByRole('checkbox', { name: 'Row 1' }).click();
      await expect(page.getByRole('checkbox')).toBeChecked();
      await expect(page.getByRole('checkbox')).toBeChecked({ indeterminate: true });
      await expect(page.getByRole('switch')).not.toBeChecked({ indeterminate: true });
      await expect(page.getByRole('radio')).toBeChecked({ indeterminate: false });
      await expect(page.getByRole('row')).toBeChecked({ indeterminate: false, checked: false });
      await expect(page.getByRole('cell')).toBeChecked({ timeout: 500 });
    });
  `;

  const { facts } = extractTests("e2e/rows.spec.ts", source);

  assert.deepEqual(facts[0]?.expectations, [
    "the checkbox is checked",
    "the checkbox is partly checked",
    "the switch is not partly checked",
    "the radio is checked",
    "the row is not checked",
    "the cell is checked",
  ]);
});

test("never phrases toBeChecked whose indeterminate option it cannot read", () => {
  const source = `
    import { test, expect } from '@playwright/test';
    test('selects some rows from the list', async ({ page }) => {
      await page.getByRole('checkbox', { name: 'Row 1' }).click();
      await expect(page.getByRole('checkbox')).toBeChecked({ indeterminate: mixed });
      await expect(page.getByRole('switch')).toBeChecked({ indeterminate });
      await expect(page.getByRole('radio')).toBeChecked({ ...options });
      await expect(page.getByRole('row')).not.toBeChecked({ indeterminate: mixed, checked: false });
    });
  `;

  const { facts } = extractTests("e2e/rows.spec.ts", source);

  assert.deepEqual(facts[0]?.expectations, []);
  assert.deepEqual(facts[0]?.unphrasedOutcomes, [
    "the checkbox indeterminate?",
    "the switch indeterminate?",
    "the radio checked?",
    "the row not indeterminate?",
  ]);
  assert.deepEqual(facts[0]?.assertions, ["toBeChecked"]);
});

test("never phrases a state outcome whose option it cannot read as positive", () => {
  const source = `
    import { test, expect } from '@playwright/test';
    test('shows the banner only when asked', async ({ page }) => {
      await page.getByRole('button', { name: 'Ask' }).click();
      await expect(page.getByRole('dialog')).toBeVisible({ visible: shown });
      await expect(page.getByRole('checkbox')).toBeChecked({ checked });
      await expect(page.getByRole('button')).toBeEnabled(options);
      await expect(page.getByRole('textbox')).toBeEditable({ ...options });
      await expect(page.getByRole('link')).toBeVisible({ visible: false, ...options });
      await expect(page.getByRole('banner')).toBeAttached({ attached: false, [key]: true });
      await expect(page.getByRole('alert')).not.toBeVisible({ visible: shown });
    });
  `;

  const { facts } = extractTests("e2e/banner.spec.ts", source);

  assert.deepEqual(facts[0]?.expectations, []);
  assert.ok(
    facts[0]?.readability.deductions.some(
      (deduction) =>
        deduction.reason ===
        "no asserted outcome could be described in plain English",
    ),
  );
});

test("lists a state outcome it cannot phrase by its target, .not and option", () => {
  const source = `
    import { test, expect } from '@playwright/test';
    test('shows the banner only when asked', async ({ page }) => {
      await expect(page.getByRole('dialog', { name: 'Cookies' })).toBeVisible({ visible: shown });
      await expect(page.getByRole('checkbox')).not.toBeChecked({ checked });
      await expect(page.getByRole('banner')).toBeAttached(options);
      await expect(page.getByRole('alert')).toBeVisible();
    });
  `;

  const [fact] = extractTestFacts("e2e/banner.spec.ts", source);

  assert.deepEqual(fact?.unphrasedOutcomes, [
    'the "Cookies" dialog visible?',
    "the checkbox not checked?",
    "the banner attached?",
  ]);
  assert.deepEqual(fact?.assertions, [
    "toBeVisible",
    "toBeChecked",
    "toBeAttached",
  ]);
  assert.deepEqual(fact?.expectations, ["the alert is visible"]);
});

test("reads a state option from a same-file top-level const options object", () => {
  const source = `
    import { test, expect } from '@playwright/test';
    const WAIT = { timeout: 10_000 };
    const HIDDEN = { visible: false };
    const UNCHECKED = { checked: false, timeout: 500 } as const;
    test('dismisses the cookie banner', async ({ page }) => {
      await page.getByRole('button', { name: 'Dismiss' }).click();
      await expect(page.getByRole('dialog')).toBeVisible(WAIT);
      await expect(page.getByRole('banner')).toBeVisible(HIDDEN);
      await expect(page.getByRole('link')).not.toBeVisible(HIDDEN);
      await expect(page.getByRole('checkbox')).toBeChecked(UNCHECKED);
      await expect(page.getByRole('switch')).toBeChecked(HIDDEN);
    });
  `;

  const [fact] = extractTestFacts("e2e/banner.spec.ts", source);

  assert.deepEqual(fact?.expectations, [
    "the dialog is visible",
    "the banner is not visible",
    "the link is visible",
    "the checkbox is not checked",
    "the switch is checked",
  ]);
  assert.equal("unphrasedOutcomes" in fact!, false);
  assert.equal(fact?.readability.score, 100);
});

test("leaves an options object it cannot trust unphrased", () => {
  const source = `
    import { test, expect } from '@playwright/test';
    import { IMPORTED } from './timeouts';
    let MUTABLE = { visible: true };
    var OLD = { visible: true };
    const SPREAD = { ...IMPORTED, timeout: 500 };
    const COMPUTED = { ['vis' + 'ible']: false };
    const VALUE = { visible: shown };
    const SHADOWED = { visible: true };
    test('shows the banner only when asked', async ({ page }) => {
      const SHADOWED = { visible: false };
      await expect(page.getByRole('dialog')).toBeVisible(IMPORTED);
      await expect(page.getByRole('banner')).toBeVisible(MUTABLE);
      await expect(page.getByRole('alert')).toBeVisible(OLD);
      await expect(page.getByRole('status')).toBeVisible(SPREAD);
      await expect(page.getByRole('link')).toBeVisible(COMPUTED);
      await expect(page.getByRole('row')).toBeVisible(VALUE);
      await expect(page.getByRole('cell')).toBeVisible(SHADOWED);
      await expect(page.getByRole('switch')).toBeChecked(UNDECLARED);
    });
  `;

  const [fact] = extractTestFacts("e2e/banner.spec.ts", source);

  assert.deepEqual(fact?.expectations, []);
  assert.deepEqual(fact?.unphrasedOutcomes, [
    "the dialog visible?",
    "the banner visible?",
    "the alert visible?",
    "the status visible?",
    "the link visible?",
    "the row visible?",
    "the cell visible?",
    "the switch checked?",
  ]);
});

test("leaves a const options object unphrased when the file can change it", () => {
  const source = `
    import { test, expect } from '@playwright/test';
    const ASSIGNED = { visible: false };
    ASSIGNED.visible = true;
    const INDEXED = { visible: false };
    INDEXED['visible'] = true;
    const MERGED = { timeout: 500 };
    Object.assign(MERGED, { visible: false });
    const PASSED = { visible: true };
    const DELETED = { visible: false };
    test.beforeEach(() => {
      hide(PASSED);
      delete DELETED.visible;
    });
    export const EXPORTED = { visible: false } as const;
    const NAMED = { visible: false };
    export { NAMED };
    const KEPT = { visible: false };
    test('shows the cookie banner', async ({ page }) => {
      await expect(page.getByRole('dialog')).toBeVisible(ASSIGNED);
      await expect(page.getByRole('banner')).toBeVisible(INDEXED);
      await expect(page.getByRole('alert')).toBeVisible(MERGED);
      await expect(page.getByRole('status')).toBeVisible(PASSED);
      await expect(page.getByRole('link')).toBeVisible(DELETED);
      await expect(page.getByRole('button')).toBeVisible(EXPORTED);
      await expect(page.getByRole('heading')).toBeVisible(NAMED);
      await expect(page.getByRole('row')).toBeVisible(KEPT);
      await expect(page.getByRole('cell')).not.toBeVisible(KEPT);
    });
  `;

  const [fact] = extractTestFacts("e2e/banner.spec.ts", source);

  assert.deepEqual(fact?.expectations, [
    "the row is not visible",
    "the cell is visible",
  ]);
  assert.deepEqual(fact?.unphrasedOutcomes, [
    "the dialog visible?",
    "the banner visible?",
    "the alert visible?",
    "the status visible?",
    "the link visible?",
    "the button visible?",
    "the heading visible?",
  ]);
});

test("a test with no unreadable state option carries no unphrased outcomes", () => {
  const [fact] = extractTestFacts(
    "e2e/banner.spec.ts",
    `
    import { test, expect } from '@playwright/test';
    test('dismisses the cookie banner', async ({ page }) => {
      await expect(page.getByRole('dialog')).toBeVisible({ visible: false });
    });
  `,
  );

  assert.equal("unphrasedOutcomes" in fact!, false);
});

test("an unphrased outcome is never longer than the phrase a literal option gives", () => {
  const name = "x".repeat(4_000);

  for (const [matcher, option] of [
    ["toBeVisible", "visible"],
    ["toBeChecked", "checked"],
    ["toBeChecked", "indeterminate"],
    ["toBeEnabled", "enabled"],
    ["toBeEditable", "editable"],
    ["toBeAttached", "attached"],
  ])
    for (const not of ["", ".not"]) {
      const call = (value: string) => `
        import { test, expect } from '@playwright/test';
        test('shows the banner only when asked', async ({ page }) => {
          await expect(page.getByText('${name}'))${not}.${matcher}({ ${option}: ${value} });
        });
      `;

      const [read] = extractTestFacts("e2e/banner.spec.ts", call("true"));
      const [unread] = extractTestFacts("e2e/banner.spec.ts", call("shown"));

      const outcome = unread?.unphrasedOutcomes?.[0];
      assert.ok(outcome, `${not}${matcher} gave no unphrased outcome`);
      assert.ok(
        outcome.length <= read!.expectations[0]!.length,
        `${not}${matcher}: ${outcome.length} > ${read!.expectations[0]!.length}`,
      );
    }
});

test("deducts readability when a test cannot be described in plain English", () => {
  const source = `
    import { test, expect } from '@playwright/test';
    test('chk_sessJoin_v2', async ({ page }) => {
      await page.locator('#s > div.x').click();
      await page.waitForTimeout(3000);
      await expect(internalState).toEqual({ joined: true });
    });
  `;

  const { facts } = extractTests("e2e/session.spec.ts", source);

  const reasons = facts[0]?.readability.deductions.map(
    (deduction) => deduction.reason,
  );

  assert.deepEqual(reasons, [
    "title contains code-like tokens instead of readable prose",
    "actions target selectors rather than named product elements",
    "no asserted outcome could be described in plain English",
    "waits on arbitrary timing instead of an observable state",
  ]);
  assert.equal(facts[0]?.readability.score, 10);
  assert.deepEqual(
    facts[0]?.readability.deductions.map((deduction) => deduction.principle),
    ["P1", "P5", "P7", "P6"],
  );
});

test("records tests it cannot read instead of silently dropping them", () => {
  const source = `
    import { test, expect } from '@playwright/test';
    for (const kind of loadKinds()) {
      test(\`joins a \${kind} session\`, async ({ page }) => {
        await page.getByRole('button', { name: 'Join' }).click();
        await expect(page.getByText('Joined')).toBeVisible();
      });
    }
    test('joins a plain session', async ({ page }) => {
      await page.getByRole('button', { name: 'Join' }).click();
      await expect(page.getByText('Joined')).toBeVisible();
    });
  `;

  const { facts, unparsed } = extractTests("e2e/join.spec.ts", source);

  assert.equal(facts.length, 1);
  assert.equal(facts[0]?.title, "joins a plain session");
  assert.equal(unparsed.length, 1);
  assert.equal(unparsed[0]?.path, "e2e/join.spec.ts");
  assert.match(unparsed[0]!.reason, /dynamic test title/);
});

test("keeps parsing inside a dynamically titled suite and flags the suite", () => {
  const source = `
    import { test, expect } from '@playwright/test';
    test.describe(\`suite \${flavour}\`, () => {
      test('shows the flavour banner', async ({ page }) => {
        await page.goto('/flavours');
        await expect(page.getByText('Flavour')).toBeVisible();
      });
    });
  `;

  const { facts, unparsed } = extractTests("e2e/flavour.spec.ts", source);

  assert.equal(facts.length, 1);
  assert.deepEqual(facts[0]?.suite, ["(dynamic suite)"]);
  assert.equal(unparsed.length, 1);
  assert.match(unparsed[0]!.reason, /dynamic suite title/);
});

test("reads a parametrised loop as one test per literal value", () => {
  const source = `
    import { test, expect } from '@playwright/test';
    const roles = ['admin', 'guest'] as const;
    for (const role of roles) {
      test(\`shows the \${role} dashboard\`, async ({ page }) => {
        await page.goto('/dashboard');
        await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
      });
    }
    ['audio', 'video'].forEach((kind) => {
      test.describe(\`\${kind} sessions\`, () => {
        test('joins', async ({ page }) => {
          await page.getByRole('button', { name: 'Join' }).click();
          await expect(page.getByText('Joined')).toBeVisible();
        });
      });
    });
    for (const flavour of computeFlavours()) {
      test(\`joins a \${flavour} session\`, async ({ page }) => {});
    }
  `;

  const { facts, unparsed } = extractTests("e2e/roles.spec.ts", source);

  assert.deepEqual(
    facts.map((fact) => [fact.suite.join("/"), fact.title]),
    [
      ["", "shows the admin dashboard"],
      ["", "shows the guest dashboard"],
      ["audio sessions", "joins"],
      ["video sessions", "joins"],
    ],
  );
  assert.equal(new Set(facts.map((fact) => fact.id)).size, 4);
  assert.equal(unparsed.length, 1);
  assert.match(unparsed[0]!.reason, /dynamic test title/);
});

test("keeps reading primitive loops whose array or row is used elsewhere", () => {
  const sources = [
    `let browsers = ['a', 'b'];
    for (const browser of browsers) test(\`opens \${browser}\`, async () => {});`,
    `const browsers = ['a', 'b'];
    console.log(browsers.length, browsers[0]);
    for (const browser of browsers) test(\`opens \${browser}\`, async () => {});`,
    `const browsers = ['a', 'b'];
    for (const browser of browsers) {
      setup(browser);
      test(\`opens \${browser}\`, async () => {});
    }`,
  ];

  for (const source of sources)
    assert.deepEqual(
      extractTests("e2e/browsers.spec.ts", source).facts.map(
        (fact) => fact.title,
      ),
      ["opens a", "opens b"],
      source,
    );

  for (const source of [
    `let browsers = ['a', 'b'];
    browsers = ['c'];
    for (const browser of browsers) test(\`opens \${browser}\`, async () => {});`,
    `const browsers = ['a', 'b'];
    browsers.push('c');
    for (const browser of browsers) test(\`opens \${browser}\`, async () => {});`,
    `for (const row of [{ name: 'a' }]) {
      rename(row);
      test(\`opens \${row.name}\`, async () => {});
    }`,
  ])
    assert.deepEqual(
      extractTests("e2e/browsers.spec.ts", source).facts,
      [],
      source,
    );
});

test("reads static object, destructured and boolean loop titles", () => {
  const cases = [
    {
      source: `for (const variant of [{ name: 'guest', code: 1, update: () => fail() }, { name: 'member', code: 2, outside: /Menu/ }]) {
        test(\`shows \${variant.name} \${variant.code} \${variant.name}\`, async () => {});
      }`,
      titles: ["shows guest 1 guest", "shows member 2 member"],
    },
    {
      source: `const variants = [{ name: 'guest', enabled: false }, { name: 'member', enabled: true }] as const;
      for (const { name: audience, enabled } of variants) {
        test(\`shows \${audience} enabled=\${enabled}\`, async () => {});
      }`,
      titles: ["shows guest enabled=false", "shows member enabled=true"],
    },
    {
      source: `[['guest', false], ['member', true]].forEach(([name, enabled]) => {
        test(\`shows \${name} enabled=\${enabled}\`, async () => {});
      });`,
      titles: ["shows guest enabled=false", "shows member enabled=true"],
    },
    {
      source: `[{ 'na\\u006de': 'guest' }, {}].forEach(({ name = 'member' }) => {
        test(\`shows \${name} dashboard\`, async () => {});
      });`,
      titles: ["shows guest dashboard", "shows member dashboard"],
    },
    {
      source: `for (const writable of [false, true]) {
        for (const hidden of [true, false]) {
          test(\`shows writable=\${writable} hidden=\${hidden}\`, async () => {});
        }
      }`,
      titles: [
        "shows writable=false hidden=true",
        "shows writable=false hidden=false",
        "shows writable=true hidden=true",
        "shows writable=true hidden=false",
      ],
    },
    {
      source: `for (const timeout of [undefined, null, 15_000, 0, false, '']) {
        test(\`uses \${timeout ?? 5000} budget\`, async () => {});
      }`,
      titles: [
        "uses 5000 budget",
        "uses 5000 budget",
        "uses 15000 budget",
        "uses 0 budget",
        "uses false budget",
        "uses  budget",
      ],
    },
    {
      source: `for (const name of ['a', '"b"', '', false, null, undefined]) {
        test(\`selects \${JSON.stringify(name)} value\`, async () => {});
      }`,
      titles: [
        'selects "a" value',
        'selects "\\"b\\"" value',
        'selects "" value',
        "selects false value",
        "selects null value",
        "selects undefined value",
      ],
    },
  ];

  for (const { source, titles } of cases) {
    const result = extractTests("e2e/variants.spec.ts", source);
    assert.deepEqual(
      result.facts.map((fact) => fact.title),
      titles,
      source,
    );
    assert.deepEqual(result.unparsed, [], source);
    assert.deepEqual(extractTests("e2e/variants.spec.ts", source), result);
  }
});

test("keeps loop values together across suite titles, test titles and steps", () => {
  const source = `
    for (const { name, path } of [{ name: 'guest', path: '/guest' }, { name: 'member', path: '/member' }]) {
      test.describe(\`\${name} sessions\`, () => {
        test(\`opens \${name} view\`, async ({ page }) => {
          await page.goto(path);
          await expect(page.getByText(name)).toBeVisible();
        });
      });
    }
  `;

  const { facts, unparsed } = extractTests("e2e/views.spec.ts", source);
  assert.deepEqual(
    facts.map((fact) => [
      fact.suite,
      fact.title,
      fact.steps,
      fact.expectations,
    ]),
    [
      [
        ["guest sessions"],
        "opens guest view",
        ['opens "/guest"'],
        ['the "guest" text is visible'],
      ],
      [
        ["member sessions"],
        "opens member view",
        ['opens "/member"'],
        ['the "member" text is visible'],
      ],
    ],
  );
  assert.equal(new Set(facts.map((fact) => fact.id)).size, 2);
  assert.notEqual(facts[0]?.sourceHash, facts[1]?.sourceHash);
  assert.deepEqual(unparsed, []);
});

test("keeps unknown loop titles unread and bounds expansion", () => {
  const cases = [
    `for (const item of loadCases()) { test(\`shows \${item.name}\`, async () => {}); }`,
    `for (const item of [{ name: getName() }]) { test(\`shows \${item.name ?? 'fallback'}\`, async () => {}); }`,
    `for (const item of [{ get name() { throw Error('do not run'); } }]) { test(\`shows \${item.name}\`, async () => {}); }`,
    `for (const item of [{ ...other, name: 'guest' }]) { test(\`shows \${item.name}\`, async () => {}); }`,
    `const cases = cases; for (const item of cases) { test(\`shows \${item}\`, async () => {}); }`,
    `for (const item of [${Array.from({ length: 51 }, (_, i) => i).join(",")}]) { test(\`shows \${item}\`, async () => {}); }`,
    `const JSON = { stringify: () => 'changed' }; for (const item of ['guest']) { test(\`shows \${JSON.stringify(item)}\`, async () => {}); }`,
    `for (const item of [{ name: 'guest' }]) { item.name = 'member'; test(\`shows \${item.name}\`, async () => {}); }`,
    `for (const item of [{ name: 'guest' }]) { mutate(item); test(\`shows \${item.name}\`, async () => {}); }`,
    `for (const item of [{ name: 'guest' }]) { const alias = item; alias.name = 'member'; test(\`shows \${item.name}\`, async () => {}); }`,
    `for (const item of [{ name: 'guest' }]) { const item = { name: 'member' }; test(\`shows \${item.name}\`, async () => {}); }`,
    `const cases = [{ name: 'guest' }]; cases.forEach(item => item.name = 'member'); for (const item of cases) { test(\`shows \${item.name}\`, async () => {}); }`,
    `const cases = [{ name: 'guest' }]; cases.push({ name: 'member' }); for (const item of cases) { test(\`shows \${item.name}\`, async () => {}); }`,
    `const cases = [{ name: 'guest' }]; const alias = cases; alias[0].name = 'member'; for (const item of cases) { test(\`shows \${item.name}\`, async () => {}); }`,
    `for (const { [getKey()]: name = 'fallback' } of [{ name: 'guest' }]) { test(\`shows \${name}\`, async () => {}); }`,
    `for (const [a, b, c] of [['guest', ...[], 'member']]) { test(\`shows \${c}\`, async () => {}); }`,
    `for (const item of [['guest', 'member']]) { test(\`shows \${item.length ?? 'fallback'}\`, async () => {}); }`,
    `for (const item of [{ __proto__: { name: 'guest' } }]) { test(\`shows \${item.name ?? 'fallback'}\`, async () => {}); }`,
    `JSON.stringify = () => 'changed'; for (const item of ['guest']) { test(\`shows \${JSON.stringify(item)}\`, async () => {}); }`,
  ];

  for (const source of cases) {
    const { facts, unparsed } = extractTests("e2e/unknown.spec.ts", source);
    assert.deepEqual(facts, [], source);
    assert.equal(unparsed.length, 1, source);
    assert.equal(
      unparsed[0]?.reason,
      "dynamic test title cannot be read statically",
      source,
    );
  }

  const empty = extractTests(
    "e2e/empty.spec.ts",
    "for (const { name } of []) { test(`shows ${name}`, async () => {}); }",
  );

  assert.deepEqual(empty.facts, []);
  assert.deepEqual(empty.unparsed, []);
  assert.equal(empty.parses && empty.emptyLoop, 1);

  const atCap = extractTests(
    "e2e/cap.spec.ts",
    `for (const item of [${Array.from({ length: 50 }, (_, i) => i).join(",")}]) { test(\`shows \${item}\`, async () => {}); }`,
  );

  assert.equal(atCap.facts.length, 50);
  assert.deepEqual(atCap.unparsed, []);
});

test("keeps loop titles without claiming stale values inside their bodies", () => {
  for (const setup of [
    "const variant = { name: 'member' };",
    "variant.name = 'member';",
  ]) {
    const { facts, unparsed } = extractTests(
      "e2e/views.spec.ts",
      `
      for (const variant of [{ name: 'guest' }]) {
        test(\`shows \${variant.name}\`, async ({ page }) => {
          ${setup}
          await expect(page.getByText(variant.name)).toBeVisible();
        });
      }`,
    );

    assert.deepEqual(
      facts.map((fact) => [fact.title, fact.expectations]),
      [["shows guest", ["the text is visible"]]],
      setup,
    );
    assert.deepEqual(unparsed, []);
  }

  for (const setup of ["const name = 'member';", "name = 'member';"]) {
    const { facts } = extractTests(
      "e2e/views.spec.ts",
      `
      for (let { name } of [{ name: 'guest' }]) {
        test(\`shows \${name}\`, async ({ page }) => {
          ${setup}
          await expect(page.getByText(name)).toBeVisible();
        });
      }`,
    );

    assert.deepEqual(
      facts.map((fact) => [fact.title, fact.expectations]),
      [["shows guest", ["the text is visible"]]],
      setup,
    );
  }
});

test("reads only named local imports of exported const loop arrays", () => {
  const source = `import { cases as variants } from './cases.js';
    for (const { name } of variants) { test(\`shows \${name} dashboard\`, async () => {}); }`;

  const read = (module: string) =>
    extractTests("e2e/views.spec.ts", source, {
      resolve: () => ({ path: "e2e/cases.ts", source: module }),
    });

  const result = read(
    "export const cases = [{ name: 'guest' }, { name: 'member' }] as const;",
  );

  assert.deepEqual(
    result.facts.map((fact) => fact.title),
    ["shows guest dashboard", "shows member dashboard"],
  );
  assert.deepEqual(result.unparsed, []);

  for (const module of [
    "export let cases = [{ name: 'guest' }];",
    "const cases = [{ name: 'guest' }];",
    "export const cases = loadCases();",
    "export { cases } from './other.js';",
    "export const cases = other; const other = cases;",
    "export const cases = [{ name: 'guest' }]; mutate(cases);",
    "export const cases = [",
  ]) {
    assert.deepEqual(read(module).facts, [], module);
    assert.equal(read(module).unparsed.length, 1, module);
  }

  assert.equal(extractTests("e2e/views.spec.ts", source).unparsed.length, 1);

  const remote = extractTests(
    "e2e/views.spec.ts",
    source.replace("./cases.js", "cases"),
    {
      resolve: () => {
        throw new Error("package imports must not be resolved");
      },
    },
  );

  assert.deepEqual(remote.facts, []);
  assert.equal(remote.unparsed.length, 1);
});

test("resolves loop variables inside a parametrised test body", () => {
  const source = `
    import { test, expect } from '@playwright/test';
    for (const audience of ['live', 'guest']) {
      test(\`shows the session heading for the \${audience} view\`, async ({ page }) => {
        await page.goto(\`/sessions/\${audience}\`);
        await expect(page.getByRole('heading', { name: 'Product review' })).toBeVisible();
      });
    }
  `;

  const facts = extractTestFacts("e2e/views.spec.ts", source);

  assert.deepEqual(
    facts.map((fact) => [fact.title, fact.steps[0], fact.readability.score]),
    [
      [
        "shows the session heading for the live view",
        'opens "/sessions/live"',
        100,
      ],
      [
        "shows the session heading for the guest view",
        'opens "/sessions/guest"',
        100,
      ],
    ],
  );
  assert.notEqual(facts[0]?.sourceHash, facts[1]?.sourceHash);
});

test("keeps test.step titles as steps in the journey", () => {
  const source = `
    import { test, expect } from '@playwright/test';
    test('checks out a basket', async ({ page }) => {
      await test.step('sign in as a returning customer', async () => {
        await page.goto('/login');
        await page.getByLabel('Email').fill('a@b.c');
      });
      await test.step('pay for the basket', async () => {
        await page.getByRole('button', { name: 'Pay' }).click();
      });
      await expect(page.getByText('Order placed')).toBeVisible();
    });
  `;

  const [fact] = extractTestFacts("e2e/checkout.spec.ts", source);

  assert.deepEqual(fact?.steps, [
    "sign in as a returning customer",
    'opens "/login"',
    'fills the "Email" field',
    "pay for the basket",
    'clicks the "Pay" button',
  ]);
  assert.equal("stepCounts" in fact!, false);
});

test("follows local and imported helper functions and page-object methods", () => {
  const helperModule = `
    import { expect, type Page } from '@playwright/test';
    export async function reconnect(page: Page) {
      await page.goto('/sessions/live');
      await page.getByRole('button', { name: 'Reconnect' }).click();
    }
    export class SessionsPage {
      constructor(private readonly page: Page) {}
      async joinExpired() {
        await this.page.goto('/sessions');
        await this.page.getByRole('button', { name: 'Join' }).click();
        await expect(this.page.getByText('Refused')).toBeVisible();
      }
    }
  `;

  const source = `
    import { test, expect } from '@playwright/test';
    import { reconnect, SessionsPage } from './helpers/session';
    async function openTranscript(page) {
      await page.getByRole('button', { name: 'Transcript' }).click();
    }
    test('resumes the transcript after reconnect', async ({ page }) => {
      await reconnect(page);
      await openTranscript(page);
      await expect(page.getByRole('heading', { name: 'Transcript' })).toBeVisible();
    });
    test('refuses an expired session', async ({ page }) => {
      const sessions = new SessionsPage(page);
      await sessions.joinExpired();
    });
  `;

  const { facts } = extractTests("e2e/live.spec.ts", source, {
    resolve: (specifier) =>
      specifier === "./helpers/session"
        ? { path: "e2e/helpers/session.ts", source: helperModule }
        : undefined,
  });

  assert.deepEqual(facts[0]?.steps, [
    'opens "/sessions/live"',
    'clicks the "Reconnect" button',
    'clicks the "Transcript" button',
  ]);
  assert.equal(facts[0]?.orientation.score, 100);
  assert.deepEqual(facts[1]?.steps, [
    'opens "/sessions"',
    'clicks the "Join" button',
  ]);
  assert.deepEqual(facts[1]?.expectations, ['the "Refused" text is visible']);
  assert.equal(facts[1]?.orientation.score, 100);
});

describe("follows a helper imported under another name, by default import or through a namespace", () => {
  const named = `import { chromium } from 'playwright';
export async function launchShell(screen: string) {
  const page = await (await chromium.launch()).newPage();
  await page.goto('/shell');
  await page.getByRole('button', { name: screen, exact: true }).click();
  return page;
}`;

  const spec = (imports: string, call: string) => `import test from 'node:test';
${imports}
test('shows the rota', async () => {
  await ${call}('Rota');
});`;

  const read = (imports: string, call: string, helper = named) =>
    extractTests("tests/rota.test.ts", spec(imports, call), {
      resolve: (specifier) =>
        specifier === "./support/shell"
          ? { path: "tests/support/shell.ts", source: helper }
          : undefined,
    }).facts[0]!;

  const expected = read(
    "import { launchShell } from './support/shell';",
    "launchShell",
  );

  assert.deepEqual(expected.steps, ['opens "/shell"', "clicks the button"]);

  for (const [name, imports, call, helper] of [
    [
      "renamed",
      "import { launchShell as openScreen } from './support/shell';",
      "openScreen",
      named,
    ],
    [
      "namespace",
      "import * as shell from './support/shell';",
      "shell.launchShell",
      named,
    ],
    [
      "default",
      "import openScreen from './support/shell';",
      "openScreen",
      named.replace("export async function", "export default async function"),
    ],
    [
      "anonymous default",
      "import openScreen from './support/shell';",
      "openScreen",
      named.replace(
        "export async function launchShell(",
        "export default async function (",
      ),
    ],
    [
      "default arrow",
      "import openScreen from './support/shell';",
      "openScreen",
      named.replace(
        "export async function launchShell(screen: string)",
        "export default async (screen: string) =>",
      ),
    ],
    [
      "default function expression",
      "import openScreen from './support/shell';",
      "openScreen",
      named.replace("export async function", "export default (async function") +
        ");",
    ],
    [
      "default identifier before its declaration",
      "import openScreen from './support/shell';",
      "openScreen",
      "export default launchShell;\n" + named,
    ],
  ] as const)
    test(name, () => {
      const fact = read(imports, call, helper);
      assert.deepEqual(fact.steps, expected.steps);
      assert.deepEqual(fact.interactions, expected.interactions);
      assert.equal(fact.orientation.score, expected.orientation.score);
      assert.ok(!fact.orientation.deductions.some((d) => d.principle === "P2"));
    });

  for (const imports of [
    "import type { launchShell as openScreen } from './support/shell';",
    "import { type launchShell as openScreen } from './support/shell';",
    "import type openScreen from './support/shell';",
    "import { missing as openScreen } from './support/shell';",
  ])
    test(imports, () => {
      const fact = read(
        imports,
        "openScreen",
        named.replace("export async function", "export default async function"),
      );

      assert.deepEqual(fact.steps, []);
      assert.deepEqual(fact.interactions, []);
    });
});

test("keeps declared helpers ahead of aliases from earlier imports", () => {
  const modules = new Map<string, string>(
    Object.entries({
      "./a": `import { launch as openPage } from './c';
      export async function throughA(page) { await openPage(page); }`,
      "/e2e/c": `export async function launch(page) { await page.goto('/a'); }`,
      "./b": `export async function openPage(page) { await page.goto('/b'); }`,
    }),
  );

  const { facts } = extractTests(
    "e2e/helpers.spec.ts",
    `import { test } from '@playwright/test';
     import { throughA } from './a';
     import { openPage } from './b';
     test('opens the requested page', async ({ page }) => {
       await openPage(page);
     });`,
    {
      resolve: (specifier) => {
        const source = modules.get(specifier);

        return source
          ? { path: `e2e/${specifier.split("/").at(-1)}.ts`, source }
          : undefined;
      },
    },
  );

  assert.deepEqual(facts[0]?.steps, ['opens "/b"']);
});

test("follows renamed imports inside a helper module", () => {
  const { facts } = extractTests(
    "e2e/helpers.spec.ts",
    `import { test } from '@playwright/test';
     import { openPage as openScreen } from './support/shell';
     test('opens the requested page', async ({ page }) => {
       await openScreen(page);
     });`,
    {
      resolve: (specifier) =>
        specifier === "./support/shell"
          ? {
              path: "e2e/support/shell.ts",
              source: `import { launch as launchPage } from './renderer';
                export async function openPage(page) { await launchPage(page); }`,
            }
          : specifier === "/e2e/support/renderer"
            ? {
                path: "e2e/support/renderer.ts",
                source: `export async function launch(page) { await page.goto('/shell'); }`,
              }
            : undefined,
    },
  );

  assert.deepEqual(facts[0]?.steps, ['opens "/shell"']);
});

test("marks a helper's action inside a condition as one the test may perform", () => {
  const modules = new Map<string, string>(
    Object.entries({
      "./support/preview": `import { ready } from './ready';
      export async function openPreview(page, id) {
        const item = lookup(id);
        await ready(page, item);
      }
      function lookup(id) { return { id }; }`,
      "/e2e/support/ready": `export async function ready(page, item) {
        await page.getByRole('heading', { name: 'Preview' }).waitFor();
        if (item.id.startsWith('alerts.open-')) {
          await page.getByRole('button', { name: 'Expand all' }).click();
        }
        item.pinned && (await page.getByRole('button', { name: 'Unpin' }).click());
        await page.getByRole('link', { name: 'Back' }).click();
      }`,
    }),
  );

  const { facts } = extractTests(
    "e2e/preview.spec.ts",
    `import { test } from '@playwright/test';
     import { openPreview } from './support/preview';
     test('quiet item preview is ready', async ({ page }) => {
       await openPreview(page, 'alerts.quiet');
     });`,
    {
      resolve: (specifier) => {
        const source = modules.get(specifier);

        return source
          ? { path: `e2e/support/${specifier.split("/").at(-1)}.ts`, source }
          : undefined;
      },
    },
  );

  assert.deepEqual(facts[0]?.steps, [
    'may click the "Expand all" button',
    'may click the "Unpin" button',
    'clicks the "Back" link',
  ]);
});

test("carries a helper condition through calls and clears it afterwards", () => {
  const [fact] = extractTestFacts(
    "e2e/preview.spec.ts",
    `import { test } from '@playwright/test';
     const inner = async (page) => page.getByRole('button', { name: 'Expand all' }).click();
     async function middle(page) { await inner(page); }
     async function outer(page, flag) {
       if (flag) await middle(page);
       await middle(page);
     }
     test('preview is ready', async ({ page }) => {
       await outer(page, false);
     });`,
  );

  assert.deepEqual(fact?.steps, [
    'may click the "Expand all" button',
    'clicks the "Expand all" button',
  ]);
  assert.equal(fact?.stepCounts, undefined);
});

describe("qualifies only the branch arms inside helpers", () => {
  const click = "await page.getByRole('button').click()";
  const tap = "await page.getByRole('link').tap()";

  for (const [name, body, expected] of [
    [
      "if and else",
      `if (${click}) { ${tap}; } else { ${tap}; }`,
      ["clicks the button", "may tap the link"],
    ],
    [
      "ternary",
      `(${click}) ? (${tap}) : (${tap});`,
      ["clicks the button", "may tap the link"],
    ],
    ...["&&", "||", "??"].map(
      (operator) =>
        [
          operator,
          `(${click}) ${operator} (${tap});`,
          ["clicks the button", "may tap the link"],
        ] as const,
    ),
    ...["&&=", "||=", "??="].map(
      (operator) =>
        [operator, `flag ${operator} (${tap});`, ["may tap the link"]] as const,
    ),
    [
      "switch",
      `switch (${click}) { case (${tap}): await page.getByRole('checkbox').check(); break; default: await page.getByRole('checkbox').uncheck(); }`,
      [
        "clicks the button",
        "taps the link",
        "may check the checkbox",
        "may uncheck the checkbox",
      ],
    ],
    [
      "catch",
      `try { ${click}; } catch { ${tap}; } finally { await page.getByRole('checkbox').check(); }`,
      ["clicks the button", "may tap the link", "checks the checkbox"],
    ],
  ] as const) {
    test(name, () => {
      const [fact] = extractTestFacts(
        "e2e/preview.spec.ts",
        `import { test } from '@playwright/test';
         async function ready(page, flag) { ${body} }
         test('preview is ready', async ({ page }) => { await ready(page, false); });`,
      );

      assert.deepEqual(fact?.steps, expected);
    });
  }
});

test("marks branches in an arrow helper's expression body as conditional", () => {
  const [fact] = extractTestFacts(
    "e2e/preview.spec.ts",
    `import { test } from '@playwright/test';
     const expand = (page, flag) => flag && page.getByRole('button').click();
     const navigate = (page, flag) => flag ? page.goto('/preview') : page.goto('/home');
     test('preview is ready', async ({ page }) => {
       await expand(page, false);
       await navigate(page, false);
     });`,
  );

  assert.deepEqual(fact?.steps, [
    "may click the button",
    'may open "/preview"',
    'may open "/home"',
  ]);
});

test("keeps actions in test body branches and their helper calls unchanged", () => {
  const [fact] = extractTestFacts(
    "e2e/preview.spec.ts",
    `import { test } from '@playwright/test';
     async function ready(page) { await page.getByRole('link', { name: 'Back' }).click(); }
     test('preview is ready', async ({ page }) => {
       if (flag) {
         await page.getByRole('button', { name: 'Expand all' }).click();
         await ready(page);
       }
     });`,
  );

  assert.deepEqual(fact?.steps, [
    'clicks the "Expand all" button',
    'clicks the "Back" link',
  ]);
});

describe("qualifies every helper action verb without changing other captured facts", () => {
  for (const [action, expected] of [
    ["page.goto('/preview')", 'may open "/preview"'],
    ["page.goto(url)", "may open a page computed from `url`"],
    ["page.goto('')", "may open a page"],
    ["page.getByRole('button').click()", "may click the button"],
    ["page.locator('#expand').click()", "may click the element at `#expand`"],
    ["page.getByRole('button').dblclick()", "may double-click the button"],
    ["page.getByRole('textbox').fill('name')", "may fill the textbox"],
    ["page.getByRole('textbox').type('name')", "may type into the textbox"],
    ["page.press('Enter')", "may press Enter"],
    ["page.press(key)", "may press a key"],
    ["page.getByRole('checkbox').check()", "may check the checkbox"],
    ["page.getByRole('checkbox').uncheck()", "may uncheck the checkbox"],
    [
      "page.getByRole('combobox').selectOption('name')",
      "may select an option in the combobox",
    ],
    ["page.getByRole('button').hover()", "may hover over the button"],
    ["page.getByRole('button').dragTo(target)", "may drag the button"],
    [
      "page.getByLabel('Upload').setInputFiles('preview.png')",
      'may attach a file to the "Upload" field',
    ],
    ["page.getByRole('button').tap()", "may tap the button"],
    ["page.getByRole('button').swipe()", "may swipe the button"],
  ]) {
    test(action!, () => {
      const body = `await test.step('prepare the preview', async () => {
        await ${action};
        await expect(page.getByRole('heading')).toBeVisible();
      });`;

      const read = (helperBody: string) =>
        extractTestFacts(
          "e2e/preview.spec.ts",
          `import { test, expect } from '@playwright/test';
         async function ready(page, flag) { ${helperBody} }
         test('preview is ready', async ({ page }) => { await ready(page, false); });`,
        )[0]!;

      const direct = read(body);
      const conditional = read(`if (flag) { ${body} }`);
      assert.deepEqual(conditional.steps, ["prepare the preview", expected]);

      for (const key of [
        "interactions",
        "semanticLocators",
        "assertions",
        "expectations",
        "unphrasedOutcomes",
        "setup",
        "orientation",
        "readability",
      ] as const) {
        assert.deepEqual(conditional[key], direct[key], key);
      }
    });
  }
});

describe("a change to a helper in the test's own file changes the test's hash, through other local helpers too", () => {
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

  const [base, unrelated] = extractTestFacts(path, source);
  assert.equal(base!.title, "filters the catalogue by kind");
  assert.equal(unrelated!.title, "shows the empty catalogue");

  for (const [name, headSource] of [
    [
      "data",
      source.replace("'report.weekly'", "'report.weekly', 'report.monthly'"),
    ],
    ["nested", source.replace("[data-row]", "[data-result]")],
    [
      "comment",
      source.replace(
        "async function filterJourney(page: Page) {",
        "async function filterJourney(page: Page) {\n  // Show only reports.",
      ),
    ],
  ]) {
    test(name!, () => {
      const [head, unchanged] = extractTestFacts(path, headSource!);

      for (const key of [
        "steps",
        "expectations",
        "assertions",
        "unphrasedOutcomes",
      ] as const) {
        assert.deepEqual(head![key], base![key]);
      }

      assert.equal(unchanged!.sourceHash, unrelated!.sourceHash);
      assert.notEqual(head!.sourceHash, base!.sourceHash);
    });
  }
});

test("a helper change counts as a test change only when it changes captured facts", () => {
  const spec = `
    import { test, expect } from '@playwright/test';
    import { reconnect } from './helpers';
    test('reconnects', async ({ page }) => {
      await reconnect(page);
      await expect(page.getByText('Connected')).toBeVisible();
    });
  `;

  const read = (helper: string) =>
    extractTestFacts("e2e/live.spec.ts", spec, {
      resolve: () => ({ path: "e2e/helpers.ts", source: helper }),
    })[0]!.sourceHash;

  const before = read(
    "export async function reconnect(page) { await page.goto('/live'); }",
  );

  const refactored = read(
    "export async function reconnect(page) {\n  // comment\n  await page.goto('/live');\n}",
  );

  const widened = read(
    "export async function reconnect(page) { await page.goto('/live'); await page.getByRole('button', { name: 'Reconnect' }).click(); }",
  );

  const repeated = read(
    "export async function reconnect(page) { await page.goto('/live'); await page.goto('/live'); }",
  );

  assert.equal(before, refactored);
  assert.notEqual(before, widened);
  assert.notEqual(before, repeated);
});

test("a helper that moves, negates or reorders an unphrased state call changes the test", () => {
  const spec = `
    import { test, expect } from '@playwright/test';
    import { checkBanner } from './helpers';
    test('shows the banner only when asked', async ({ page }) => {
      await checkBanner(page);
      await expect(page.getByText('Ready')).toBeVisible();
    });
  `;

  const read = (...assertions: string[]) =>
    extractTestFacts("e2e/banner.spec.ts", spec, {
      resolve: () => ({
        path: "e2e/helpers.ts",
        source: `export async function checkBanner(page) { ${assertions.map((assertion) => `await expect(${assertion});`).join(" ")} }`,
      }),
    })[0]!.sourceHash;

  const dialog = "page.getByRole('dialog')).toBeVisible({ visible: shown })";
  const alert = "page.getByRole('alert')).toBeVisible()";

  const before = read(dialog, alert);
  assert.notEqual(before, read(dialog.replace("dialog", "alert"), alert));
  assert.notEqual(before, read(dialog.replace(").to", ").not.to"), alert));
  // Previously the hash read both phrases in order, so a swap moved it.
  assert.notEqual(before, read(alert, dialog));
});

const STUB_BRIDGE = `export async function stubBridge(page, options) {
  await page.addInitScript((o) => { window.appBridge = o; }, options);
}`;

const STALE_SPEC = `import { test } from 'node:test';
import { chromium } from 'playwright';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { stubBridge } from './support/bridge';
test('shows the stale banner', async () => {
  const page = await (await chromium.launch()).newPage();
  await stubBridge(page, { reload: 'fails' });
  await page.goto(pathToFileURL(resolve('dist/app/index.html')).href);
  await page.getByRole('button', { name: 'Refresh' }).click();
});`;

const bridgeOptions = {
  resolve: () => ({ path: "tests/support/bridge.ts", source: STUB_BRIDGE }),
};

test("describes the literal inside a computed goto URL", () => {
  const { facts } = extractTests(
    "tests/stale.test.ts",
    STALE_SPEC,
    bridgeOptions,
  );

  assert.equal(
    facts[0]!.steps[0],
    'opens a page computed from "dist/app/index.html"',
  );
});

test("describes a goto URL variable without guessing its value", () => {
  const { facts } = extractTests(
    "tests/stale.test.ts",
    STALE_SPEC.replace(
      "await page.goto(pathToFileURL(resolve('dist/app/index.html')).href);",
      "const url = buildUrl(); await page.goto(url);",
    ),
    bridgeOptions,
  );

  assert.equal(facts[0]!.steps[0], "opens a page computed from `url`");
});

test("uses the last literal in a computed URL and keeps its scores", () => {
  const read = (url: string) =>
    extractTests(
      "tests/cart.spec.ts",
      `import { test } from '@playwright/test';
      test('shows the cart', async ({ page }) => { await page.goto(${url}); });`,
    ).facts[0]!;

  const before = read("make()");

  for (const argument of [
    "resolve('dist', 'app/index.html')",
    "resolve('dist', `app/index.html`)",
  ]) {
    const fact = read(argument);
    assert.deepEqual(fact.steps, [
      'opens a page computed from "app/index.html"',
    ]);
    assert.deepEqual(fact.readability, before.readability);
    assert.deepEqual(fact.orientation, before.orientation);
  }
});

test("keeps a direct page setup helper before the first step", () => {
  const { facts } = extractTests(
    "tests/stale.test.ts",
    STALE_SPEC,
    bridgeOptions,
  );

  assert.deepEqual(facts[0]!.setup, ["stubBridge"]);
});

test("lists a repeated page setup helper once in first-call order", () => {
  const { facts } = extractTests(
    "tests/cart.spec.ts",
    `import { test } from '@playwright/test';
    async function restingStyles(page) { await page.addInitScript(() => {}); }
    async function observeSession(page) { await page.addInitScript(() => {}); }
    test('shows the cart', async ({ page }) => {
      const rest = await restingStyles(page);
      const map = await observeSession(page);
      const after = await restingStyles(page);
      await page.goto('/cart');
    });`,
  );

  assert.deepEqual(facts[0]!.setup, ["restingStyles", "observeSession"]);
});

test("derives the Given from setup helpers and a computed page", () => {
  const { facts } = extractTests(
    "tests/stale.test.ts",
    STALE_SPEC,
    bridgeOptions,
  );

  assert.equal(
    englishFromFact(facts[0]!).given,
    'the page is set up by `stubBridge` and the user starts at a page computed from "dist/app/index.html"',
  );
});

test("keeps setup helpers in call order without listing nested helpers", () => {
  const { facts } = extractTests(
    "tests/cart.spec.ts",
    `import { test } from '@playwright/test';
    async function nested(page) { await page.addInitScript(() => {}); }
    async function bridge(page) { await nested(page); }
    async function reload(page) { await page.addInitScript(() => {}); }
    test('shows the cart', async ({ page }) => {
      await reload(page);
      await bridge(page);
    });`,
  );

  assert.deepEqual(facts[0]!.setup, ["reload", "bridge"]);
  assert.equal(
    englishFromFact(facts[0]!).given,
    "the page is set up by `reload` and `bridge`",
  );
});

test("keeps literal and unreadable goto wording without adding setup", () => {
  for (const [argument, step, given] of [
    ["'/cart'", 'opens "/cart"', 'the user starts at "/cart"'],
    ["make()", "opens a page", "the test preconditions are satisfied"],
  ] as const) {
    const { facts } = extractTests(
      "tests/cart.spec.ts",
      `import { test } from '@playwright/test';
      test('shows the cart', async ({ page }) => { await page.goto(${argument}); });`,
    );

    assert.deepEqual(facts[0]!.steps, [step]);
    assert.equal("setup" in facts[0]!, false);
    assert.equal(englishFromFact(facts[0]!).given, given);
  }
});

test("does not call acting, asserting or late helpers setup", () => {
  for (const [body, helper] of [
    [
      "await openTab(page);",
      "await page.getByRole('tab', { name: 'Cart' }).click();",
    ],
    [
      "await openTab(page);",
      "await expect(page.getByText('Cart')).toBeVisible();",
    ],
    [
      "await page.goto('/cart'); await openTab(page);",
      "await page.addInitScript(() => {});",
    ],
    ["await openTab(options);", "await page.addInitScript(() => {});"],
  ] as const) {
    const { facts } = extractTests(
      "tests/cart.spec.ts",
      `import { test } from '@playwright/test';
      import { openTab } from './support/tab';
      test('shows the cart', async ({ page }) => { ${body} });`,
      {
        resolve: () => ({
          path: "tests/support/tab.ts",
          source: `export async function openTab(page) { ${helper} }`,
        }),
      },
    );

    assert.equal("setup" in facts[0]!, false, body + helper);
  }
});

test("moduleSpecifiers reads real imports, not import syntax quoted in strings", () => {
  const source = `
    import test from 'node:test';
    import type { Page } from './types';
    const sample = "import { test } from '@playwright/test';";
    const lazy = require('./lazy');
  `;

  assert.deepEqual(moduleSpecifiers("unit/x.test.ts", source), [
    "node:test",
    "./types",
    "./lazy",
  ]);
});

test("keeps the whole test block as written, dedented and capped", () => {
  const source = `
    import { test, expect } from '@playwright/test';
    test.describe('sessions', () => {
      test('shows the session list', async ({ page }) => {
        await page.goto('/sessions');
        await expect(page.getByRole('list')).toBeVisible();
      });
    });
  `;

  const [fact] = extractTestFacts("e2e/sessions.spec.ts", source);

  assert.equal(
    fact?.source,
    [
      "test('shows the session list', async ({ page }) => {",
      "  await page.goto('/sessions');",
      "  await expect(page.getByRole('list')).toBeVisible();",
      "})",
    ].join("\n"),
  );

  const long = `test('long', async ({ page }) => {\n${"  await page.goto('/');\n".repeat(100)}});`;
  const [capped] = extractTestFacts("e2e/long.spec.ts", long);
  assert.equal(capped?.source?.split("\n").length, 81);
  assert.match(capped!.source!, /\/\/ … 22 more lines$/);
});

test("a test that asserts nothing loses readability as well as orientation", () => {
  const [fact] = extractTestFacts(
    "e2e/x.spec.ts",
    "import { test } from '@playwright/test';\ntest('opens the sessions page', async ({ page }) => { await page.goto('/sessions'); });",
  );

  assert.equal(fact?.orientation.score, 65);
  assert.equal(fact?.readability.score, 70);
  assert.deepEqual(
    fact?.readability.deductions.map((d) => [d.principle, d.reason]),
    [["P7", "asserts nothing, so no outcome can be read from the test"]],
  );
});

test("a test that asserts with node:assert is not said to assert nothing, and keeps its scores", () => {
  const body = "async ({ page }) => { await page.goto('/audit'); CALL; }";

  const assertionForms = [
    ["import assert from 'node:assert/strict';", "assert.equal(1, 1)"],
    ["import * as assert from 'assert';", "assert.ok(true)"],
    ["import { strictEqual } from 'node:assert';", "strictEqual(1, 1)"],
    ["const assert = require('assert/strict');", "assert(true)"],
    ["const assert = require('node:assert').strict;", "assert.ok(true)"],
    ["import assert = require('node:assert');", "assert.ok(true)"],
    ["import assert from 'node:assert';", "assert.strict.equal(1, 1)"],
    ["import assert, { equal } from 'node:assert';", "assert.call(null, true)"],
    [
      "import assert, { equal } from 'node:assert';",
      "assert.apply(null, [true])",
    ],
    [
      "import assert, { equal } from 'node:assert';",
      "assert.ok.call(null, true)",
    ],
    [
      "import assert, { equal } from 'node:assert';",
      "assert.ok.apply(null, [true])",
    ],
    [
      "import assert, { equal } from 'node:assert';",
      "assert.strict.call(null, true)",
    ],
    [
      "import assert, { equal } from 'node:assert';",
      "assert.strict.apply(null, [true])",
    ],
    ["import assert, { equal } from 'node:assert';", "equal.call(null, 1, 1)"],
    [
      "import assert, { equal } from 'node:assert';",
      "equal.apply(null, [1, 1])",
    ],
  ];

  for (const [binding, call] of assertionForms) {
    const [fact] = extractTestFacts(
      "tests/audit.test.ts",
      `import { test } from 'node:test';\n${binding}\ntest('opens the audit page', ${body.replace("CALL", call!)});`,
    );

    assert.equal(fact?.orientation.score, 65, binding);
    assert.equal(fact?.readability.score, 70, binding);
    assert.deepEqual(
      [...fact!.orientation.deductions, ...fact!.readability.deductions].map(
        (d) => [d.principle, d.reason],
      ),
      [
        ["P3", "asserts with node:assert, which capture does not read"],
        [
          "P7",
          "asserts with node:assert, which capture does not read, so no outcome can be read from the test",
        ],
      ],
      binding,
    );
  }

  for (const reference of [
    "const check = assert.ok.bind(null)",
    "assert.bind(null)",
    "assert.strict.bind(null)",
    "assert.strict.ok.bind(null)",
    "equal.bind(null)",
    "const check = assert.ok",
    "const check = equal",
  ]) {
    const [fact] = extractTestFacts(
      "tests/audit.test.ts",
      `import { test } from 'node:test';
      import assert, { equal } from 'node:assert';
      test('opens the audit page', ${body.replace("CALL", reference)});`,
    );

    assert.equal(fact?.orientation.score, 65, reference);
    assert.equal(fact?.readability.score, 70, reference);
    assert.deepEqual(
      [...fact!.orientation.deductions, ...fact!.readability.deductions].map(
        (d) => [d.principle, d.reason],
      ),
      [
        ["P3", "does not assert an observable outcome"],
        ["P7", "asserts nothing, so no outcome can be read from the test"],
      ],
      reference,
    );
  }
});

const notes = (body: string) => `
  import test from 'node:test';
  import assert from 'node:assert/strict';
  import { chromium } from 'playwright';
  test('saving a note lists it and clears the draft', async () => {
    const page = await (await chromium.launch()).newPage();
    await page.goto('/notes');
    await page.getByRole('button', { name: 'Save' }).click();
    ${body}
  });`;

const notesExpect = (body: string) => `
  import { test, expect } from '@playwright/test';
  test('saving a note lists it and clears the draft', async ({ page }) => {
    await page.goto('/notes');
    await page.getByRole('button', { name: 'Save' }).click();
    ${body}
  });`;

test("reads node:assert on a locator value as the outcome the matching expect gives", () => {
  const [fact] = extractTestFacts(
    "tests/notes.test.ts",
    notes(`
    const draft = page.getByText('Draft');
    assert.equal(await draft.count(), 0);
    assert.match(await page.getByRole('status').innerText(), /Saved/);
    assert.equal(await page.getByRole('heading').textContent(), 'Notes');
    assert.ok(await page.getByRole('list').isVisible());
    assert.equal(await page.getByRole('button', { name: 'Save' }).isDisabled(), false);
    assert.notEqual(await page.getByLabel('Title').inputValue(), 'Untitled');
    assert.equal(await page.getByRole('link', { name: 'Undo' }).getAttribute('href'), '/undo');
  `),
  );

  const [twin] = extractTestFacts(
    "e2e/notes.spec.ts",
    notesExpect(`
    const draft = page.getByText('Draft');
    await expect(draft).toHaveCount(0);
    await expect(page.getByRole('status')).toHaveText(/Saved/);
    await expect(page.getByRole('heading')).toHaveText('Notes');
    await expect(page.getByRole('list')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save' })).not.toBeDisabled();
    await expect(page.getByLabel('Title')).not.toHaveValue('Untitled');
    await expect(page.getByRole('link', { name: 'Undo' })).toHaveAttribute('href', '/undo');
  `),
  );

  assert.deepEqual(fact?.expectations, [
    "`draft` has 0 items",
    "the status shows the expected text",
    'the heading shows "Notes"',
    "the list is visible",
    'the "Save" button is not disabled',
    'the "Title" field not holds "Untitled"',
    'the "Undo" link carries the expected attribute',
  ]);
  assert.deepEqual(fact?.expectations, twin?.expectations);
  assert.deepEqual(fact?.assertions, twin?.assertions);
  assert.equal(fact?.orientation.score, 100);
  assert.deepEqual(fact?.readability.deductions, []);
});

test("reads locator.waitFor() as an outcome, and its hidden and detached states as the negative", () => {
  const [fact] = extractTestFacts(
    "tests/notes.test.ts",
    notes(`
    const dialog = page.getByRole('dialog');
    await page.getByText('Saved').waitFor();
    await dialog.waitFor({ state: 'visible', timeout: 5000 });
    await page.getByRole('progressbar').waitFor({ state: 'hidden' });
    await page.getByText('Draft').waitFor({ state: 'detached', timeout: 3000 });
    await page.getByRole('alert').waitFor({ state: 'attached' });
  `),
  );

  const [twin] = extractTestFacts(
    "e2e/notes.spec.ts",
    notesExpect(`
    const dialog = page.getByRole('dialog');
    await expect(page.getByText('Saved')).toBeVisible();
    await expect(dialog).toBeVisible();
    await expect(page.getByRole('progressbar')).toBeHidden();
    await expect(page.getByText('Draft')).not.toBeAttached();
    await expect(page.getByRole('alert')).toBeAttached();
  `),
  );

  assert.deepEqual(fact?.expectations, [
    'the "Saved" text is visible',
    "`dialog` is visible",
    "the progressbar is hidden",
    'the "Draft" text is not present',
    "the alert is present",
  ]);
  assert.deepEqual(fact?.expectations, twin?.expectations);
  assert.deepEqual(fact?.assertions, twin?.assertions);
  assert.equal(fact?.orientation.score, 100);
  assert.deepEqual(fact?.readability.deductions, []);

  const [unphrased] = extractTestFacts(
    "tests/notes.test.ts",
    notes(`
    await page.getByRole('dialog').waitFor({ state: mode });
  `),
  );

  assert.deepEqual(unphrased?.assertions, ["waitFor"]);
  assert.deepEqual(unphrased?.expectations, []);
  assert.deepEqual(unphrased?.unphrasedOutcomes, ["the dialog state?"]);
});

test("leaves node:assert and waitFor on values that are not Playwright locators unread", () => {
  const [fact] = extractTestFacts(
    "tests/notes.test.ts",
    notes(`
    const queue = openQueue();
    assert.equal(await queue.count(), 0);
    assert.equal(await (await fetch('/api')).text(), 'ok');
    assert.equal(await page.evaluate(() => document.title), 'Notes');
    assert.ok((await page.getByRole('row').count()) > 0);
    await queue.waitFor();
  `),
  );

  assert.deepEqual(fact?.assertions, []);
  assert.deepEqual(fact?.expectations, []);
  assert.deepEqual(
    [...fact!.orientation.deductions, ...fact!.readability.deductions].map(
      (d) => [d.principle, d.reason],
    ),
    [
      ["P3", "asserts with node:assert, which capture does not read"],
      [
        "P7",
        "asserts with node:assert, which capture does not read, so no outcome can be read from the test",
      ],
    ],
  );
});

test("reads supported node:assert forms and boolean outcomes conservatively", () => {
  const assertionForms = [
    ["assert(await item.isVisible())", "`item` is visible"],
    ["assert.strict(await item.isHidden())", "`item` is hidden"],
    [
      "assert.strict.equal(await item.isEnabled(), false)",
      "`item` is not enabled",
    ],
    ["assert.strictEqual(await item.isEditable(), true)", "`item` is editable"],
    [
      "assert.deepEqual(await item.isChecked(), false)",
      "`item` is not checked",
    ],
    ["assert.deepStrictEqual(await item.count(), 2)", "`item` has 2 items"],
    ["assert.notEqual(await item.isDisabled(), false)", "`item` is disabled"],
    ["assert.notStrictEqual(await item.count(), 0)", "`item` not has 0 items"],
    [
      "assert.notDeepEqual(await item.textContent(), 'Draft')",
      '`item` not shows "Draft"',
    ],
    [
      "assert.notDeepStrictEqual(await item.inputValue(), 'Draft')",
      '`item` not holds "Draft"',
    ],
    [
      "assert.doesNotMatch(await item.innerText(), /Draft/)",
      "`item` not shows the expected text",
    ],
    ["strictEqual(await item.count(), 1)", "`item` has 1 item"],
  ];

  for (const [call, phrase] of assertionForms) {
    const [fact] = extractTestFacts(
      "tests/notes.test.ts",
      notes(`
      const item = page.getByRole('listitem');
      ${call};
    `).replace("import assert from", "import assert, { strictEqual } from"),
    );

    assert.deepEqual(fact?.expectations, [phrase], call);
  }

  const [unphrased] = extractTestFacts(
    "tests/notes.test.ts",
    notes(`
    assert.equal(await page.getByRole('button').isDisabled(), disabled);
  `),
  );

  assert.deepEqual(unphrased?.assertions, ["toBeDisabled"]);
  assert.deepEqual(unphrased?.expectations, []);
  assert.equal(unphrased?.unphrasedOutcomes, undefined);
  assert.deepEqual(
    unphrased?.readability.deductions.map((d) => d.reason),
    ["no asserted outcome could be described in plain English"],
  );
});

test("reads wait defaults and preserves unreadable wait states", () => {
  for (const options of ["{ timeout: 5000 }", "{ state: 'visible' }"]) {
    const [fact] = extractTestFacts(
      "tests/notes.test.ts",
      notes(`
      await page.getByRole('dialog').waitFor(${options});
    `),
    );

    assert.deepEqual(fact?.expectations, ["the dialog is visible"], options);
    assert.deepEqual(fact?.assertions, ["toBeVisible"], options);
  }

  for (const options of [
    "options",
    "{ state }",
    "{ state: mode }",
    "{ ...options }",
    "{ state: 'hidden', ...options }",
    "{ state: 'unknown' }",
  ]) {
    const [fact] = extractTestFacts(
      "tests/notes.test.ts",
      notes(`
      await page.getByRole('dialog').waitFor(${options});
    `),
    );

    assert.deepEqual(fact?.assertions, ["waitFor"], options);
    assert.deepEqual(fact?.expectations, [], options);
    assert.deepEqual(fact?.unphrasedOutcomes, ["the dialog state?"], options);
  }
});

test("recognises locator chains and nearest const bindings without borrowing other values", () => {
  for (const setup of [
    "const item = page.getByRole('row').first();",
    "const item = page.locator('.row');",
    "const item = await page.$('.row');",
    "const item = await page.$$('.row');",
    "const rows = page.getByRole('row'); const item = rows.first();",
  ]) {
    const [fact] = extractTestFacts(
      "tests/notes.test.ts",
      notes(`
      ${setup}
      assert.equal(await item.count(), 1);
    `),
    );

    assert.deepEqual(fact?.expectations, ["`item` has 1 item"], setup);
  }

  for (const body of [
    "const item = page.getByRole('row'); { const item = openQueue(); await item.waitFor(); }",
    "const item = page.getByRole('row'); { let item = openQueue(); await item.waitFor(); }",
    "{ const item = page.getByRole('row'); } await item.waitFor();",
    "const item = other; const other = item; await item.waitFor();",
    "const item = page.getByRole('row'); function read(item) { item.waitFor(); }",
    "const item = page.getByRole('row'); function read({ item }) { item.waitFor(); }",
    "const item = page.getByRole('row'); { const { item } = openQueue(); await item.waitFor(); }",
    "const item = page.getByRole('row'); { const [item] = queues; await item.waitFor(); }",
    "const item = page.getByRole('row'); for (const item of queues) { await item.waitFor(); }",
    "const item = page.getByRole('row'); try {} catch (item) { await item.waitFor(); }",
    "const item = page.getByRole('row'); { function item() {} await item.waitFor(); }",
    "const item = queue.toString(); await item.waitFor();",
    "assert.equal(await page.getByRole('row').toString(), 'row');",
    "assert.ok(await page.getByRole('row').count());",
    "assert.equal(await page.getByRole('row').allTextContents(), ['Note']);",
    "assert.ok.call(null, await page.getByRole('row').isVisible());",
    "assert.ok.apply(null, [await page.getByRole('row').isVisible()]);",
    "check(await page.getByRole('row').count(), 1);",
  ]) {
    const [fact] = extractTestFacts(
      "tests/notes.test.ts",
      notes(body).replace(
        "import assert from",
        "import assert, { equal as check } from",
      ),
    );

    assert.deepEqual(fact?.assertions, [], body);
    assert.deepEqual(fact?.expectations, [], body);
  }
});

test("marks every shape of test that does not run, and keeps its suite", () => {
  const step = `async ({ page }) => {
      await page.goto('/sessions');
      await expect(page.getByText('Live')).toBeVisible();
    }`;

  const source = `
    import { test, expect } from '@playwright/test';
    test.skip('skipped outright', ${step});
    test.fixme('broken for now', ${step});
    test.only('the only one', ${step});
    test('conditionally skipped', async ({ page }) => {
      test.skip(process.env.CI === 'true', 'flaky on CI');
      await page.goto('/sessions');
      await expect(page.getByText('Live')).toBeVisible();
    });
    test.describe.skip('a skipped suite', () => {
      test('inside a skipped suite', ${step});
    });
    test('a real one', ${step});
  `;

  const facts = extractTestFacts("e2e/skip.spec.ts", source);

  assert.deepEqual(
    facts.map((fact) => [fact.title, fact.suite.join("/"), fact.skipped]),
    [
      ["skipped outright", "", "marked test.skip"],
      ["broken for now", "", "marked test.fixme"],
      ["the only one", "", undefined],
      ["conditionally skipped", "", "calls test.skip() in its body"],
      ["inside a skipped suite", "a skipped suite", "inside a skipped suite"],
      // Capture applies suite-wide focus after extraction.
      ["a real one", "", undefined],
    ],
  );
});

test("a skip modifier changes the test's hash, so it counts as a change", () => {
  const running = extractTestFacts(
    "e2e/x.spec.ts",
    "import { test, expect } from '@playwright/test';\ntest('joins', async ({ page }) => { await page.goto('/'); await expect(page.getByText('ok')).toBeVisible(); });",
  )[0]!;

  const skipped = extractTestFacts(
    "e2e/x.spec.ts",
    "import { test, expect } from '@playwright/test';\ntest.skip('joins', async ({ page }) => { await page.goto('/'); await expect(page.getByText('ok')).toBeVisible(); });",
  )[0]!;

  assert.equal(running.id, skipped.id);
  assert.notEqual(running.sourceHash, skipped.sourceHash);
});

test("modifier detection does not swallow test.step or hooks", () => {
  const source = `
    import { test, expect } from '@playwright/test';
    test.beforeEach(async ({ page }) => { await page.goto('/'); });
    test('checks out', async ({ page }) => {
      await test.step('pay', async () => {
        await page.getByRole('button', { name: 'Pay' }).click();
      });
      await expect(page.getByText('Done')).toBeVisible();
    });
  `;

  const facts = extractTestFacts("e2e/checkout.spec.ts", source);

  assert.deepEqual(
    facts.map((fact) => fact.title),
    ["checks out"],
  );
  assert.equal(facts[0]?.skipped, undefined);
  assert.deepEqual(facts[0]?.steps, ["pay", 'clicks the "Pay" button']);
});

test("reads each file with the syntax its extension implies", () => {
  const generic = `
    import { test, expect } from '@playwright/test';
    const pick = <T>(items: T[]): T => items[0]!;
    test('sees the home heading', async ({ page }) => {
      await page.goto(pick(['/']));
      await expect(page.getByRole('heading')).toBeVisible();
    });
  `;

  const jsx = `
    import { test, expect } from '@playwright/test';
    const banner = <h1 className="home">Home</h1>;
    test('sees the home heading', async ({ page }) => {
      await page.goto('/');
      await expect(page.getByRole('heading')).toBeVisible();
    });
  `;

  for (const [extension, source] of [
    ["ts", generic],
    ["mts", generic],
    ["cts", generic],
    ["tsx", jsx],
    ["jsx", jsx],
    ["js", jsx],
    ["mjs", jsx],
    ["cjs", jsx],
  ] as const) {
    const { facts, unparsed } = extractTests(
      `e2e/home.spec.${extension}`,
      source,
    );

    assert.deepEqual(
      [facts.map((fact) => fact.title), unparsed],
      [["sees the home heading"], []],
      extension,
    );
  }
});

test("a test file that does not parse is one unparsed entry at its first error, with no tests read from it", () => {
  const broken = `import { test, expect } from '@playwright/test';
test('sees the home heading', async ({ page }) => {
  await page.goto('/');
  const total = ;
  await expect(page.getByRole('heading')).toBeVisible();
});
`;

  const typed = `import { test, expect } from '@playwright/test';

test('sees the home heading', async ({ page }) => {
  const path: string = '/';
  await page.goto(path);
});
`;

  for (const [file, source, line] of [
    ["e2e/home.spec.ts", broken, 4],
    ["e2e/home.spec.js", typed, 4],
  ] as const)
    assert.deepEqual(
      extractTests(file, source),
      {
        parses: false,
        facts: [],
        unparsed: [
          {
            path: file,
            line,
            reason: "test file does not parse, so its tests cannot be read",
          },
        ],
      },
      file,
    );
});

test("repeated phrases carry counts in first-occurrence order", () => {
  const [fact] = extractTestFacts(
    "e2e/cart.spec.ts",
    `
    test('adds items to the cart', async ({ page }) => {
      await page.getByRole('button', { name: 'Add to cart' }).click();
      await page.goto('/shop');
      await page.getByRole('button', { name: 'Add to cart' }).click();
      await page.goto('/shop');
      await page.goto('/shop');
      await page.getByRole('button', { name: 'Pay' }).click();
    });
  `,
  );

  assert.deepEqual(fact?.steps, [
    'clicks the "Add to cart" button',
    'opens "/shop"',
    'clicks the "Pay" button',
  ]);
  assert.deepEqual(fact?.stepCounts, [2, 3, 1]);
});

for (const [name, setup, actual, expected] of [
  [
    "page title",
    "const page = await browser.newPage();",
    "await page.title()",
    'the page title becomes "Acme"',
  ],
  ["page URL", "", "page.url()", 'the page URL becomes "Acme"'],
  [
    "locator fallback",
    "",
    "await page.locator('body').innerText() ?? ''",
    'the element at `body` shows "Acme"',
  ],
  [
    "locator or fallback",
    "",
    "await page.locator('body').innerText() || ''",
    'the element at `body` shows "Acme"',
  ],
  [
    "const locator read",
    "const text = await page.locator('body').innerText();",
    "text",
    'the element at `body` shows "Acme"',
  ],
]) {
  test(`node:assert captures a ${name}`, () => {
    const [fact] = extractTestFacts(
      "e2e/home.spec.ts",
      `
      import assert from 'node:assert/strict';
      import { test } from '@playwright/test';
      test('the home page names the product', async (${name === "page title" ? "" : "{ page }"}) => {
        ${setup}
        assert.equal(${actual}, 'Acme');
      });
    `,
    );

    assert.deepEqual(fact?.expectations, [expected]);
  });
}

test("node:assert leaves values outside page reads unread", () => {
  for (const body of [
    "let text = await page.locator('body').innerText(); text = 'changed'; assert.equal(text, 'Acme');",
    "async function check(page) { assert.equal(await page.title(), 'Acme'); } await check(page);",
    "const body = await (await fetch('/')).json(); assert.equal(body.ok, true);",
    "const r = await page.goto('/'); assert.equal(r.url(), 'Acme');",
    "const text = await page.evaluate(() => 'Acme'); assert.equal(text, 'Acme');",
    "{ let page = other; assert.equal(page.url(), 'Acme'); }",
    "for (const text of values) { assert.equal(text, 'Acme'); }",
    "try {} catch (text) { assert.equal(text, 'Acme'); }",
    "const text = await page.locator('body').innerText(); { const text = 'Acme'; assert.equal(text, 'Acme'); }",
    "async function check(text) { assert.equal(text, 'Acme'); } await check('Acme');",
    "assert.equal(await page.locator('body').innerText() ?? computed, 'Acme');",
  ]) {
    const [fact] = extractTestFacts(
      "e2e/home.spec.ts",
      `
      import assert from 'node:assert/strict';
      import { test } from '@playwright/test';
      test('the home page names the product', async ({ page }) => { ${body} });
    `,
    );

    assert.deepEqual(fact?.expectations, [], body);
    assert.ok(
      fact?.orientation.deductions.some(({ principle }) => principle === "P3"),
      body,
    );
  }
});
