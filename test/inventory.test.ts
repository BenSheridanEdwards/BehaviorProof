import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { tempDir } from "./temp-dir.js";
import assert from "node:assert/strict";
import { test } from "vitest";

import { extractTests } from "../src/extract.js";
import { renderInventory } from "../src/inventory.js";

const SPEC = `
  import { test, expect } from '@playwright/test';
  test('submits an expired session', async ({ page }) => {
    await page.goto('/sessions');
    await page.getByRole('button', { name: 'Join' }).click();
    await expect(page.getByText('Refused')).toBeVisible();
  });
  test('chk_sessJoin_v2', async ({ page }) => {
    await page.locator('#s > div.x').click();
    await page.waitForTimeout(3000);
    await expect(internalState).toEqual({ joined: true });
  });
  for (const kind of loadKinds()) {
    test(\`joins a \${kind} session\`, async ({ page }) => {});
  }
`;

test("renders every test in English with grades and breached principles", () => {
  const { facts, unparsed } = extractTests("e2e/session.spec.ts", SPEC);

  const markdown = renderInventory({
    ref: "HEAD",
    tests: facts,
    unparsed,
    catalogue: [
      {
        key: "expired-session",
        feature: "Joining",
        given: "the selected session is expired",
        when: "the user attempts to join",
        then: ["entry is refused"],
        testIds: [facts[0]!.id],
      },
    ],
  });

  assert.match(markdown, /^# E2E behaviour inventory — `HEAD`/);
  assert.match(markdown, /\*\*2 E2E tests across 1 file\*\*/);
  assert.match(markdown, /1\/2 with accepted wording/);
  assert.match(markdown, /1 test below 70/);
  assert.match(markdown, /1 entry unread/);
  assert.match(
    markdown,
    /Principle breaches: P1 ×1 · P4 ×1 · P5 ×2 · P6 ×1 · P7 ×1/,
  );

  assert.match(markdown, /## Needs attention — 1/);
  assert.match(
    markdown,
    /\*\*chk\\_sessJoin\\_v2\*\* · `e2e\/session\.spec\.ts:8` · readability 10 · orientation 65 · wording derived from the test · ⚠ P1, P4, P5, P6, P7/,
  );
  assert.match(
    markdown,
    /- P1: title contains code-like tokens instead of readable prose \(−25\)/,
  );

  assert.match(markdown, /## `e2e\/session\.spec\.ts` — 2 tests/);
  assert.match(
    markdown,
    /\*\*submits an expired session\*\* · line 3 · readability 100 · orientation 100 · accepted as `expired-session` · ✓ all principles\n {2}Given the selected session is expired, when the user attempts to join, then entry is refused\./,
  );
  assert.match(markdown, /## Unread entries — 1/);
  assert.match(markdown, /dynamic test title cannot be read statically/);
});

test("renders only an absence statement when no tests are captured", () => {
  const markdown = renderInventory({ ref: "main", tests: [] });

  assert.equal(
    markdown,
    "# E2E behaviour inventory — `main`\n\n**No E2E tests were captured at this ref.**\n",
  );
});

test("an empty inventory names the Playwright library to add to playwrightImports", () => {
  assert.equal(
    renderInventory({
      ref: "HEAD",
      tests: [],
      unconfiguredImports: [
        { library: "playwright", files: 44 },
        { library: "playwright-core", files: 1 },
      ],
    }),
    "# E2E behaviour inventory — `HEAD`\n\n" +
      "**No E2E tests were captured at this ref.**\n\n" +
      "44 test files import `playwright`, which `playwrightImports` does not list, so capture read no tests from them. Add `playwright` to `playwrightImports` in `.behaviorproof/config.json` to read them.\n\n" +
      "1 test file imports `playwright-core`, which `playwrightImports` does not list, so capture read no tests from it. Add `playwright-core` to `playwrightImports` in `.behaviorproof/config.json` to read it.\n",
  );
});

test("a graded inventory names unconfigured Playwright imports before its principle tally", () => {
  const { facts } = extractTests(
    "e2e/session.spec.ts",
    "import { test, expect } from '@playwright/test';\ntest('shows the session list', async ({ page }) => { await page.goto('/sessions'); await expect(page.getByRole('list')).toBeVisible(); });",
  );

  const markdown = renderInventory({
    ref: "HEAD",
    tests: facts,
    unconfiguredImports: [{ library: "playwright", files: 2 }],
  });

  assert.ok(
    markdown.includes(
      "0 tests below 70\n\n" +
        "2 test files import `playwright`, which `playwrightImports` does not list, so capture read no tests from them. Add `playwright` to `playwrightImports` in `.behaviorproof/config.json` to read them.\n\n" +
        "No principle is breached anywhere in the suite.",
    ),
    markdown,
  );
  assert.match(markdown, /\*\*1 E2E test across 1 file\*\*/);
  assert.doesNotMatch(markdown, /entry unread|entries unread/);
});

test("lists unread entries without grades when no tests are captured", () => {
  const markdown = renderInventory({
    ref: "HEAD",
    tests: [],
    unparsed: [
      {
        path: "e2e/session.spec.ts",
        line: 3,
        reason: "dynamic test title cannot be read statically",
      },
    ],
  });

  assert.equal(
    markdown,
    "# E2E behaviour inventory — `HEAD`\n\n" +
      "**No E2E tests were captured at this ref** · 1 entry unread\n" +
      "\n## Unread entries — 1\n\n" +
      "These test entries cannot be read statically, so they are not graded.\n\n" +
      "- `e2e/session.spec.ts:3` — dynamic test title cannot be read statically\n",
  );
});

test("keeps the graded summary when one test is captured", () => {
  const { facts } = extractTests(
    "e2e/session.spec.ts",
    "import { test, expect } from '@playwright/test';\ntest('shows the session list', async ({ page }) => { await page.goto('/sessions'); await expect(page.getByRole('list')).toBeVisible(); });",
  );

  assert.equal(facts.length, 1);
  const markdown = renderInventory({ ref: "HEAD", tests: facts });

  assert.match(
    markdown,
    /\*\*1 E2E test across 1 file\*\* · 100% test readability · 100% behaviour orientation · 0\/1 with accepted wording · 0 tests below 70/,
  );
  assert.match(markdown, /No principle is breached anywhere in the suite\./);
  assert.match(markdown, /## `e2e\/session\.spec\.ts` — 1 test/);
  assert.match(markdown, /_Grades are deterministic\./);
  assert.doesNotMatch(markdown, /No E2E tests were captured/);
});

test("grades nothing when no captured test runs", () => {
  const { facts } = extractTests(
    "e2e/session.spec.ts",
    "import { test, expect } from '@playwright/test';\ntest.skip('shows the session list', async ({ page }) => { await page.goto('/sessions'); await expect(page.getByRole('list')).toBeVisible(); });",
  );

  assert.equal(facts.length, 1);
  const markdown = renderInventory({ ref: "HEAD", tests: facts });

  assert.match(
    markdown,
    /\*\*1 E2E test across 1 file\*\* · 1 test not running, so none is graded · 0\/1 with accepted wording/,
  );
  assert.doesNotMatch(markdown, /% test readability|% behaviour orientation/);
  assert.doesNotMatch(markdown, /No principle is breached/);
  assert.match(markdown, /No test runs, so no principle is graded\./);
  assert.match(markdown, /## Does not run — 1/);
});

test("a test that does not run shows no grade and no principle claim in its entries", () => {
  const { facts } = extractTests(
    "e2e/session.spec.ts",
    "import { test, expect } from '@playwright/test';\ntest.skip('shows the session list', async ({ page }) => { await page.goto('/sessions'); await expect(page.getByRole('list')).toBeVisible(); });\ntest.skip('chk_x', async ({ page }) => { await page.locator('#a').click(); });",
  );

  const markdown = renderInventory({ ref: "HEAD", tests: facts });

  // Each test is listed twice: under "Does not run" and under its file.
  const entries = markdown
    .split("\n")
    .filter((line) => line.startsWith("- **"));

  assert.equal(entries.length, 4);

  for (const entry of entries) {
    assert.match(entry, /\*\*does not run\*\* \(marked test\.skip\)/);
    assert.doesNotMatch(entry, /readability|orientation|principles|⚠/);
  }

  assert.doesNotMatch(markdown, /^ {2}- P\d/m);
});

test("untrusted titles cannot inject markdown structure into the inventory", () => {
  const { facts } = extractTests(
    "e2e/x.spec.ts",
    "import { test, expect } from '@playwright/test';\ntest('a title with <details> and [link](x) and *stars*', async ({ page }) => { await page.goto('/'); await expect(page.getByText('ok')).toBeVisible(); });",
  );

  const markdown = renderInventory({ ref: "HEAD", tests: facts });

  // The entry line escapes the title; the only <details> element outside a
  // code fence is the tool's own "Show test" block.
  const outsideFences = markdown.replace(/````[\s\S]*?````/g, "");
  assert.equal(outsideFences.match(/<details>/g)?.length, 1);
  assert.match(markdown, /\\<details\\>/);
  assert.match(markdown, /\\\[link\\\]/);
});

test("shows each test's source block under its grade", () => {
  const { facts } = extractTests(
    "e2e/x.spec.ts",
    "import { test, expect } from '@playwright/test';\ntest('shows the session list', async ({ page }) => {\n  await page.goto('/sessions');\n  await expect(page.getByRole('list')).toBeVisible();\n});",
  );

  const markdown = renderInventory({ ref: "HEAD", tests: facts });

  assert.match(
    markdown,
    / {2}<details><summary>Show test<\/summary>\n\n {2}````ts\n {2}test\('shows the session list', async \(\{ page \}\) => \{\n {4}await page\.goto\('\/sessions'\);/,
  );
});

test("prints each test's source once, under its file, even when the test needs attention or does not run", () => {
  const { facts } = extractTests(
    "e2e/session.spec.ts",
    `import { test, expect } from '@playwright/test';
    test('shows the session list', async ({ page }) => {
      await page.goto('/sessions');
      await expect(page.getByRole('list')).toBeVisible();
    });
    test('chk_x', async ({ page }) => {
      await page.locator('#a').click();
      await page.waitForTimeout(10);
    });
    test.skip('shows the guest notice', async ({ page }) => {
      await page.goto('/sessions/guest');
      await expect(page.getByText('Sign in to join')).toBeVisible();
    });`,
  );

  const markdown = renderInventory({ ref: "HEAD", tests: facts });

  assert.match(markdown, /## Needs attention — 1/);
  assert.match(markdown, /## Does not run — 1/);
  assert.equal(markdown.match(/<summary>Show test<\/summary>/g)?.length, 3);
  const attentionStart = markdown.indexOf("## Needs attention");

  const attention = markdown.slice(
    attentionStart,
    markdown.indexOf("\n## ", attentionStart),
  );

  const notRunningStart = markdown.indexOf("## Does not run");

  const notRunning = markdown.slice(
    notRunningStart,
    markdown.indexOf("\n## ", notRunningStart),
  );

  assert.doesNotMatch(attention, /<details>/);
  assert.doesNotMatch(notRunning, /<details>/);
  assert.match(attention, /^ {2}- P\d/m);
  const byFile = markdown.slice(markdown.indexOf("## `e2e/session.spec.ts`"));
  assert.match(
    byFile,
    /<summary>Show test<\/summary>\s+````ts\s+test\('chk_x'[\s\S]*?page\.locator\('#a'\)/,
  );
});

test("lists tests that do not run apart, and keeps them out of the grades", () => {
  const good = extractTests(
    "e2e/a.spec.ts",
    "import { test, expect } from '@playwright/test';\ntest('shows the session list', async ({ page }) => { await page.goto('/sessions'); await expect(page.getByRole('list')).toBeVisible(); });",
  ).facts;

  const skipped = extractTests(
    "e2e/b.spec.ts",
    "import { test, expect } from '@playwright/test';\ntest.skip('chk_x', async ({ page }) => { await page.locator('#a').click(); });",
  ).facts;

  const markdown = renderInventory({
    ref: "HEAD",
    tests: [...good, ...skipped],
  });

  assert.match(
    markdown,
    /\*\*2 E2E tests across 2 files\*\* · 100% test readability · 100% behaviour orientation/,
  );
  assert.match(markdown, /0 tests below 70 · 1 test not running/);
  assert.match(markdown, /## Does not run — 1/);
  assert.match(
    markdown,
    /\*\*chk\\_x\*\* · `e2e\/b\.spec\.ts:2` · \*\*does not run\*\* \(marked test\.skip\)/,
  );
  assert.match(markdown, /No principle is breached anywhere in the suite\./);
});

test("shows setup and a computed starting page in the inventory Given", () => {
  const { facts, unparsed } = extractTests(
    "tests/stale.test.ts",
    `import { test } from 'node:test';
    import { chromium } from 'playwright';
    import { pathToFileURL } from 'node:url';
    import { resolve } from 'node:path';
    import { stubBridge } from './support/bridge';
    test('shows the stale banner', async () => {
      const page = await (await chromium.launch()).newPage();
      await stubBridge(page, { reload: 'fails' });
      await page.goto(pathToFileURL(resolve('dist/app/index.html')).href);
      await page.getByRole('button', { name: 'Refresh' }).click();
    });`,
    {
      resolve: () => ({
        path: "tests/support/bridge.ts",
        source: `export async function stubBridge(page, options) {
          await page.addInitScript((o) => { window.appBridge = o; }, options);
        }`,
      }),
    },
  );

  const markdown = renderInventory({
    ref: "HEAD",
    tests: facts,
    unparsed,
    catalogue: [],
  });

  assert.match(
    markdown,
    /Given the page is set up by `stubBridge` and the user starts at a page computed from "dist\/app\/index\.html", when shows the stale banner,/,
  );
});

test("quotes the title in compressed wording so its own 'then' is not read as the outcome", () => {
  const { facts } = extractTests(
    "e2e/access.spec.ts",
    `import { test } from '@playwright/test';
    test('failed refresh blocks new grant while retaining display, then recovers', async ({ page }) => {
      await page.getByRole('button', { name: 'Refresh' }).click();
    });`,
  );

  const markdown = renderInventory({
    ref: "HEAD",
    tests: facts,
    unparsed: [],
    catalogue: [],
  });

  assert.match(
    markdown,
    /When “failed refresh blocks new grant while retaining display, then recovers”, capture cannot describe an asserted outcome\./,
  );
  assert.doesNotMatch(markdown, /When failed refresh/);
});

test("never says a test's assertions pass when capture cannot describe its outcome", () => {
  const noExpect = extractTests(
    "e2e/checkout.spec.ts",
    `import { test } from '@playwright/test';
    test('shopper completes checkout', async ({ page }) => {
      await page.goto('/cart');
      await page.getByRole('button', { name: 'Pay' }).click();
    });`,
  );

  const nodeAssert = extractTests(
    "tests/browser/nav.test.ts",
    `import { test } from 'node:test';
    import assert from 'node:assert/strict';
    import { chromium } from 'playwright';
    test('visitor opens the audit page', async () => {
      const page = await (await chromium.launch()).newPage();
      await page.getByRole('link', { name: 'Audit' }).click();
      const entries = [];
      assert.equal(entries.length, 0);
    });`,
  );

  const unphrased = extractTests(
    "e2e/live.spec.ts",
    `import { test, expect } from '@playwright/test';
    test('mutes the session', async ({ page }) => {
      await page.getByRole('button', { name: 'Mute' }).click();
      expect(await page.locator('#mute').getAttribute('aria-pressed')).toEqual('true');
    });`,
  );

  const markdown = renderInventory({
    ref: "HEAD",
    tests: [...noExpect.facts, ...nodeAssert.facts, ...unphrased.facts],
    unparsed: [],
    catalogue: [],
  });

  assert.doesNotMatch(markdown, /assertions?[^.\n]*pass/);
  assert.match(
    markdown,
    /Given the user starts at "\/cart", when shopper completes checkout, then capture cannot describe an asserted outcome\./,
  );
  assert.match(
    markdown,
    /When “visitor opens the audit page”, capture cannot describe an asserted outcome\./,
  );
  assert.match(
    markdown,
    /When “mutes the session”, capture cannot describe an asserted outcome\./,
  );
  assert.match(markdown, /- P7: asserts nothing, so no outcome can be read/);
  assert.match(
    markdown,
    /- P3: asserts with node:assert, which capture does not read \(−35\)/,
  );
  assert.match(
    markdown,
    /- P7: asserts with node:assert, which capture does not read, so no outcome can be read from the test \(−30\)/,
  );
});

test("inventory orders files the same under every locale", (t) => {
  const cwd = tempDir(t, "locale-order-");
  const git = (...args: string[]) => execFileSync("git", args, { cwd });
  git("init", "-q");
  mkdirSync(path.join(cwd, "e2e"));

  for (const name of ["apple", "zeta", "äpple"]) {
    writeFileSync(path.join(cwd, `e2e/${name}.spec.ts`), SPEC);
  }

  git("add", "e2e");
  git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.com",
    "commit",
    "-qm",
    "fixture",
  );

  const outputs = ["en_GB.UTF-8", "sv_SE.UTF-8"].map((locale, index) => {
    const out = path.join(cwd, `inventory-${index}.md`);
    execFileSync(
      process.execPath,
      [
        "--import",
        "tsx",
        path.resolve("src/cli.ts"),
        "inventory",
        "--cwd",
        cwd,
        "--ref",
        "HEAD",
        "--out",
        out,
      ],
      { env: { ...process.env, LC_ALL: locale } },
    );

    return readFileSync(out, "utf8");
  });

  assert.equal(outputs[0], outputs[1]);
  assert.deepEqual(
    [...outputs[0]!.matchAll(/^## `e2e\/(.+)\.spec\.ts`/gm)].map(
      (match) => match[1],
    ),
    ["apple", "zeta", "äpple"],
  );
});
