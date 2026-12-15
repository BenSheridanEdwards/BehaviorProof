import assert from "node:assert/strict";
import { test } from "vitest";
import { extractTests } from "../src/extract.js";

const body = `async ({ page }) => {
  await page.goto('/checkout');
  await expect(page.getByText('Paid')).toBeVisible();
}`;

test("scoped semantic locators keep their product orientation", () => {
  for (const target of [
    "dialog.getByRole('button', { name: 'Save' })",
    "row.getByText('Paid')",
    "form.getByLabel('Email')",
  ]) {
    const result = extractTests(
      "e2e/checkout.spec.ts",
      `test('shows the saved order', async ({ page }) => {
      await page.goto('/checkout');
      const ${target.split(".")[0]} = page.getByRole('region');
      await expect(${target}).toHaveClass('primary');
    });`,
    );

    assert.equal(
      result.facts[0]!.orientation.deductions.some((d) => d.principle === "P4"),
      false,
      target,
    );
  }

  const internal = extractTests(
    "e2e/checkout.spec.ts",
    `test('shows the saved order', async () => {
    await page.goto('/checkout'); expect(internalState).toEqual({ saved: true });
  });`,
  );

  assert.equal(
    internal.facts[0]!.orientation.deductions.some((d) => d.principle === "P4"),
    true,
  );
});

test("prose titles accept punctuation and accented letters but reject code identifiers", () => {
  for (const title of [
    "applies a 50% discount at checkout",
    "shows the user’s saved cards",
    "shows the café menu to guests",
    "charges $10 for delivery",
    "shows tea & coffee + cake",
    "shows the order — ready to collect",
  ]) {
    const result = extractTests(
      "e2e/checkout.spec.ts",
      `test(${JSON.stringify(title)}, ${body});`,
    );

    assert.equal(
      result.facts[0]!.readability.deductions.some((d) => d.principle === "P1"),
      false,
      title,
    );
  }

  for (const title of [
    "checks sessionState is ready",
    "checks session_state is ready",
    "checks order.status is ready",
    "checks orders[0] is ready",
  ]) {
    const result = extractTests(
      "e2e/checkout.spec.ts",
      `test(${JSON.stringify(title)}, ${body});`,
    );

    assert.equal(
      result.facts[0]!.readability.deductions.some((d) => d.principle === "P1"),
      true,
      title,
    );
  }
});

test("numeric punctuation stays prose alongside dotted identifier controls", () => {
  for (const title of [
    "charges 10.50 for delivery",
    "shows 1,000 matching orders",
    "opens at 10:30 for guests",
  ]) {
    const result = extractTests(
      "e2e/checkout.spec.ts",
      `test(${JSON.stringify(title)}, ${body});`,
    );

    assert.equal(
      result.facts[0]!.readability.deductions.some(
        ({ principle }) => principle === "P1",
      ),
      false,
      title,
    );
  }
});

test("prose abbreviations and parenthetical words keep their readability", () => {
  for (const title of [
    "shows prices in U.S. dollars",
    "opens at 10.30 a.m. for guests",
    "shows examples e.g. saved orders",
    "shows the alias (a.k.a. the display name)",
    "explains what 'a.k.a.' means",
    "Explains the abbreviation ‘a.k.a.’.",
    "shows member(s) in the list",
    "shows Ph.D. holders in the directory",
  ]) {
    const result = extractTests(
      "e2e/checkout.spec.ts",
      `test(${JSON.stringify(title)}, ${body});`,
    );

    assert.equal(
      result.facts[0]!.readability.deductions.some(
        ({ principle }) => principle === "P1",
      ),
      false,
      title,
    );
  }
});

test("abbreviation prefixes and suffixes keep their readability", () => {
  for (const title of [
    "shows offers for U.S.-based customers",
    "shows the U.S.'s shipping rates",
    "shows shipping rates for non-U.S. customers",
    "shows which customers are U.S.-based.",
    "Lists the U.S.'s shipping rates and Ph.D.s.",
    "shows Ph.D.s in the directory",
  ]) {
    const result = extractTests(
      "e2e/checkout.spec.ts",
      `test(${JSON.stringify(title)}, ${body});`,
    );

    assert.equal(
      result.facts[0]!.readability.deductions.some(
        ({ principle }) => principle === "P1",
      ),
      false,
      title,
    );
  }
});

test("a receiver name inside a string keeps P4", () => {
  const { facts } = extractTests(
    "e2e/checkout.spec.ts",
    `test('shows the saved order', async ({ page }) => {
      await page.goto('/checkout');
      expect(store.getById('page').status).toEqual(1);
    });`,
  );

  assert.equal(
    facts[0]?.orientation.deductions.find(({ principle }) => principle === "P4")
      ?.points,
    20,
  );
});

test("a property named page on another object keeps P4", () => {
  const { facts } = extractTests(
    "e2e/checkout.spec.ts",
    `test('shows the saved order', async ({ page }) => {
      await page.goto('/checkout');
      expect(cache.page).toHaveClass('active');
    });`,
  );

  assert.equal(
    facts[0]?.orientation.deductions.find(({ principle }) => principle === "P4")
      ?.points,
    20,
  );
});

test("only a polled function's return is read; type assertions keep the receiver; a const page from newPage gets no credit", () => {
  for (const [assertion, points] of [
    ["expect(() => page.url()).toEqual(expect.any(Function));", 20],
    ["expect((page as Page).url()).toEqual(expectedUrl);", undefined],
    ["await expect.poll(() => page.url()).toEqual(expectedUrl);", undefined],
    ["await expect.poll((() => page.url())!).toEqual(url);", undefined],
    [
      "const item = page.getByText('Save'); await expect.poll(() => item.count()).toEqual(1);",
      undefined,
    ],
    [
      "const item = (<Page>page).getByText('Save'); await expect(item).toHaveClass('active');",
      undefined,
    ],
    [
      "const view = await cache.newPage(); const item = view.getByText('Save'); expect(item).toEqual(1);",
      20,
    ],
    [
      "const context = { newPage: async () => store }; const view = await context.newPage(); const item = view.getByText('Save'); expect(item).toEqual(1);",
      20,
    ],
    [
      "const item = page.getByText('Save'); expect(await item.count()).toEqual(1);",
      undefined,
    ],
    ["expect((store.getByText)('Save')).toEqual(1);", undefined],
  ] as const) {
    const { facts } = extractTests(
      "e2e/checkout.spec.ts",
      `test('opens the order', async ({ page }) => {
        await page.goto('/checkout');
        ${assertion}
      });`,
    );

    assert.equal(
      facts[0]?.orientation.deductions.find(
        ({ principle }) => principle === "P4",
      )?.points,
      points,
      assertion,
    );
  }
});

test("a frame locator, and a test selected with test.only, keep product credit", () => {
  for (const [call, locator] of [
    ["test", "page.frameLocator('iframe').getByText('Save')"],
    ["test.only", "page.getByText('Save')"],
  ] as const) {
    const { facts } = extractTests(
      "e2e/checkout.spec.ts",
      `${call}('saves the order', async ({ page }) => {
        await page.goto('/checkout');
        const save = ${locator};
        await expect(save).toHaveClass('active');
      });`,
    );

    assert.deepEqual(
      facts[0]?.orientation.deductions.filter(
        ({ principle }) => principle === "P4",
      ),
      [],
      `${call} ${locator}`,
    );
  }
});

test("a scoped locator keeps product credit through an alias or a chain method", () => {
  for (const assertion of [
    "await expect(dialog.getByText('Save')).toHaveClass('active');",
    "const save = dialog.getByText('Save'); await expect(save).toHaveClass('active');",
    "await expect(dialog.getByText('Save').first()).toHaveClass('active');",
  ]) {
    const { facts } = extractTests(
      "e2e/checkout.spec.ts",
      `test('saves the order', async ({ page }) => {
        await page.goto('/checkout');
        const dialog = page.getByRole('dialog');
        ${assertion}
      });`,
    );

    assert.deepEqual(
      facts[0]?.orientation.deductions.filter(
        ({ principle }) => principle === "P4",
      ),
      [],
      assertion,
    );
  }
});

test("a poll keeps P4 unless every return reads the product; a read through an alias, a wrapped callee or a literal key keeps credit", () => {
  for (const [fixture, assertion, points] of [
    [
      "page",
      "const rows = page.getByRole('row'); await expect.poll(() => { if (flag) return rows.count(); return store.count; }).toEqual(1);",
      20,
    ],
    [
      "page",
      "const rows = page.getByRole('row'); await expect.poll(() => { if (flag) return rows.count(); return page.url(); }).toEqual(1);",
      undefined,
    ],
    [
      "page",
      "const rows = page.getByRole('row'); const total = await rows.count(); expect(total).toEqual(1);",
      undefined,
    ],
    [
      "page: p",
      "const item = (p.getByRole)('button'); expect(item).toEqual(expected);",
      undefined,
    ],
    [
      "page",
      "expect(queries['getByRole']('button')).toEqual(expected);",
      undefined,
    ],
    [
      "page",
      "const rows = page.getByRole('row'); await expect.poll(() => { if (ready) return rows.count(); }).toEqual(undefined);",
      20,
    ],
    [
      "page",
      "const rows = page.getByRole('row'); await expect.poll(() => { if (!ready) return; return rows.count(); }).toEqual(1);",
      20,
    ],
    ["page", "await expect.poll(screen.readCache).toEqual(1);", 20],
    [
      "page: p",
      "switch (kind) { case 'a': const p = cache; { const row = p.getByRole('row'); expect(row).toEqual(expected); } }",
      20,
    ],
    [
      "page",
      "await expect.poll(function* () { return page.url(); }).toBeDefined();",
      20,
    ],
    [
      "page: p",
      "await expect.poll(() => { if (true) { var p = cache; } const rows = p.getByRole('row'); return rows.count(); }).toEqual(1);",
      20,
    ],
    [
      "page: p",
      "const rows = p.getByRole('row'); await expect.poll(function rows() { return rows; }).toBeInstanceOf(Function);",
      20,
    ],
    [
      "page: p",
      "const rows = p.getByRole('row'); { enum rows { local } expect(rows).toEqual(expected); }",
      20,
    ],
    [
      "page: p",
      "class Example { static { var p = 1; } } const rows = p.getByRole('row'); await expect(rows).toHaveClass('active');",
      undefined,
    ],
    [
      "page: p",
      "const rows = p.getByRole('row'); const combined = rows.and(p.getByText('Save')); await expect(combined).toHaveClass('active');",
      undefined,
    ],
    // The second argument is testInfo, so its "page" is no fixture.
    [
      "}, { page: p",
      "const row = p.getByRole('row'); expect(row).toEqual(1);",
      20,
    ],
    [
      "page: p",
      "await using row = p.getByRole('row'); expect(row).toEqual(1);",
      20,
    ],
  ] as const) {
    const { facts } = extractTests(
      "e2e/checkout.spec.ts",
      `test('opens the order', async ({ ${fixture} }) => {
        ${assertion}
      });`,
    );

    assert.equal(
      facts[0]?.orientation.deductions.find(
        ({ principle }) => principle === "P4",
      )?.points,
      points,
      assertion,
    );
  }
});

test("a test written as it(...) reads its page fixture as test(...) does, by any spelling of the key", () => {
  for (const [call, fixture] of [
    ["it", "page"],
    ["it.only", "page"],
    ["it", '"page": page'],
    ["test", '["page"]: page'],
  ]) {
    const { facts } = extractTests(
      "e2e/checkout.spec.ts",
      `import { test as it, test } from '@playwright/test';
      ${call}('opens the order', async ({ ${fixture} }) => {
        const row = page.getByRole('row');
        expect(await row.count()).toEqual(1);
      });`,
    );

    assert.equal(facts.length, 1, `${call} ${fixture}`);
    assert.equal(
      facts[0]!.orientation.deductions.find(
        ({ principle }) => principle === "P4",
      ),
      undefined,
      `${call} ${fixture}`,
    );
  }
});

test("a getBy name inside an implementation value keeps P4", () => {
  const { facts } = extractTests(
    "e2e/checkout.spec.ts",
    `test('shows the saved order', async ({ page }) => {
      await page.goto('/checkout');
      expect(store.getById(42).status).toEqual(1);
    });`,
  );

  assert.equal(
    facts[0]?.orientation.deductions.find(({ principle }) => principle === "P4")
      ?.points,
    20,
  );
});

test.each(["$state", "total++", "caféMenu"])(
  "keeps the P1 deduction for %s",
  (token) => {
    const { facts } = extractTests(
      "e2e/checkout.spec.ts",
      `test(${JSON.stringify(`checks ${token} is ready`)}, ${body});`,
    );

    assert.equal(
      facts[0]?.readability.deductions.find(
        ({ principle }) => principle === "P1",
      )?.points,
      25,
    );
  },
);

test.each([
  ["shows Ph.Ds in the directory", undefined],
  ["checks order.x is ready", 25],
  ["shows orders with a grants.json entry", undefined],
  ["access.board.populated: closes the panel", undefined],
] as const)("distinguishes dotted prose and code in %s", (title, points) => {
  const { facts } = extractTests(
    "e2e/checkout.spec.ts",
    `test(${JSON.stringify(title)}, ${body});`,
  );

  assert.equal(
    facts[0]?.readability.deductions.find(({ principle }) => principle === "P1")
      ?.points,
    points,
  );
});

test("a literal method key keeps product credit however it is wrapped", () => {
  for (const [assertion, points] of [
    [
      "const item = p[(\"getByRole\")]('button'); expect(item).toEqual(expected);",
      undefined,
    ],
    [
      "const item = p[\"getByRole\" as const]('button'); expect(item).toEqual(expected);",
      undefined,
    ],
    [
      "const item = p[(\"getByRole\" satisfies string)]('button'); expect(item).toEqual(expected);",
      undefined,
    ],
    [
      "const item = p[((\"getByRole\")!)]('button'); expect(item).toEqual(expected);",
      undefined,
    ],
    [
      "const rows = p.getByRole('row'); expect(await rows[(\"count\")]()).toEqual(1);",
      undefined,
    ],
    [
      "expect(queries[(\"getByRole\")]('button')).toEqual(expected);",
      undefined,
    ],
    [
      "expect(queries[\"getByRole\" as const]('button')).toEqual(expected);",
      undefined,
    ],
    // A wrapped key that names no Playwright query is still no product read.
    ['expect(store[("getById")](42)).toEqual(expected);', 20],
    [
      "const item = p[(\"getById\" as const)]('button'); expect(item).toEqual(expected);",
      20,
    ],
  ] as const) {
    const { facts } = extractTests(
      "e2e/checkout.spec.ts",
      `test('opens the order', async ({ page: p }) => {
        ${assertion}
      });`,
    );

    assert.equal(
      facts[0]?.orientation.deductions.find(
        ({ principle }) => principle === "P4",
      )?.points,
      points,
      assertion,
    );
  }
});

test("a domain or a product name in a title reads as prose; member access stays code", () => {
  for (const title of [
    "redirects to example.com after login",
    "opens docs.example.com in a new tab",
    "signs in via auth0.com",
    "streams updates over socket.io",
    "works in a Node.js app",
    "renders the Next.js page",
    "renders a Vue.js form",
    "draws the Three.js scene",
    "redirects the user to example.co.uk.",
  ]) {
    const { facts } = extractTests(
      "e2e/checkout.spec.ts",
      `test(${JSON.stringify(title)}, ${body});`,
    );

    assert.equal(
      facts[0]?.readability.deductions.find(
        ({ principle }) => principle === "P1",
      ),
      undefined,
      title,
    );
  }

  for (const title of [
    "checks order.total is ready",
    "counts cart.items.length after adding",
    "stubs window.fetch before loading",
    "shows user.name in the header",
    "loads config.js on start",
    "calls page.goto before checking",
    "opens Example.com in a new tab",
    "loads the node.js runtime",
    "reads settings.app on start",
    "reads config.dev before loading",
  ]) {
    const { facts } = extractTests(
      "e2e/checkout.spec.ts",
      `test(${JSON.stringify(title)}, ${body});`,
    );

    assert.equal(
      facts[0]?.readability.deductions.find(
        ({ principle }) => principle === "P1",
      )?.points,
      25,
      title,
    );
  }
});

test("a Playwright read on a property named page reads the product; any other use of it stays P4", () => {
  for (const [assertion, points] of [
    ["expect(basketPage.page.url()).toContain('/basket');", undefined],
    ["expect(await basketPage.page.title()).toEqual('Basket');", undefined],
    [
      "await expect(basketPage.page.locator('#total')).toHaveClass('active');",
      undefined,
    ],
    ["expect(app['page'].url()).toContain('/basket');", undefined],
    [
      "expect((basketPage.page as Page).url()).toContain('/basket');",
      undefined,
    ],
    ["expect(cache.page).toEqual(2);", 20],
    ["expect(cache.page.length).toEqual(2);", 20],
    ["expect(cache.page.size()).toEqual(2);", 20],
    ["expect(basketPage.page.url).toEqual(expected);", 20],
    ["expect(basketPage.pages.url()).toContain('/basket');", 20],
  ] as const) {
    const { facts } = extractTests(
      "e2e/basket.spec.ts",
      `test('shows the basket', async ({ page }) => {
        await page.goto('/basket');
        ${assertion}
      });`,
    );

    assert.equal(
      facts[0]?.orientation.deductions.find(
        ({ principle }) => principle === "P4",
      )?.points,
      points,
      assertion,
    );
  }
});
