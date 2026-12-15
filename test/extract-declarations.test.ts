import assert from "node:assert/strict";

import { test } from "vitest";

import { createBehaviourReport, proofVerifies } from "../src/policy.js";

import { reviewDeterministically } from "../src/deterministic-reviewer.js";

import type { CaptureArtifact } from "../src/types.js";

import { extractTests } from "../src/extract.js";

const playwright = "import { test } from '@playwright/test';\n";

const body = `async ({ page }) => {
  await page.goto('/checkout');
  await expect(page.getByText('Paid')).toBeVisible();
}`;

test("annotations and unnamed groups do not invent unread titles", () => {
  const source = `${playwright}
    test.skip(process.env.CI === 'true', 'CI only');
    test.beforeEach(() => { test.fixme(isMobile, 'mobile'); });
    test.describe('checkout', () => {
      test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium only');
      test.slow(); test.fail(condition, 'known failure');
      test.describe(() => { test('pays for an order', ${body}); });
      test.skip('skips a named test', ${body});
      test(dynamicTitle, ${body});
    });`;

  const result = extractTests("e2e/checkout.spec.ts", source);

  assert.deepEqual(
    result.facts.map(({ title, suite }) => ({ title, suite })),
    [
      { title: "pays for an order", suite: ["checkout", "(dynamic suite)"] },
      { title: "skips a named test", suite: ["checkout"] },
    ],
  );

  assert.equal(result.facts[1]!.skipped, "marked test.skip");

  assert.deepEqual(
    result.unparsed.map(({ reason }) => reason),
    // test.fail(condition, …) and test(dynamicTitle, …) stay unread, as on main.
    Array(2).fill("dynamic test title cannot be read statically"),
  );
});

test("unnamed skipped groups keep their children out of proof", () => {
  for (const modifier of ["skip", "fixme"]) {
    const result = extractTests(
      "e2e/checkout.spec.ts",
      `${playwright}test.describe.${modifier}(() => { test('pays for an order', ${body}); });`,
    );

    assert.equal(result.facts.length, 1);

    assert.equal(result.facts[0]!.skipped, "inside a skipped suite");

    assert.deepEqual(result.unparsed, []);
  }
});

test("ambiguous modified declarations with referenced bodies remain unread", () => {
  const result = extractTests(
    "e2e/checkout.spec.ts",
    `${playwright}
    const body = async ({page}) => { await page.goto('/'); };
    test.skip(dynamicTitle, body);
    test.fail(dynamicTitle, { tag: '@known' }, body);
    test('pays for an order', ${body});
  `,
  );

  assert.equal(result.facts.length, 1);

  assert.deepEqual(
    result.unparsed.map(({ reason }) => reason),
    [
      "dynamic test title cannot be read statically",
      "dynamic test title cannot be read statically",
    ],
  );
});

test("false boolean compositions do not disable proof", () => {
  for (const condition of [
    "false && true",
    "false || false",
    "!(true || false)",
    "flag ? false : false",
  ]) {
    const result = extractTests(
      "e2e/checkout.spec.ts",
      `${playwright}
      const reason = 'disabled'; test.skip(${condition}, reason);
      test('pays for an order', ${body});
    `,
    );

    assert.deepEqual(result.unparsed, []);

    assert.equal(result.facts[0]!.skipped, undefined);

    assert.equal(proofVerifies(result.facts), "proof");
  }
});

test("shadowed description names do not hide a dynamic declaration", () => {
  const result = extractTests(
    "e2e/checkout.spec.ts",
    `${playwright}
    const reason = 'disabled';
    test.describe('checkout', () => {
      const reason = async () => {};
      test.skip(dynamicTitle, reason);
      test('pays for an order', ${body});
    });
  `,
  );

  assert.deepEqual(
    result.unparsed.map(({ reason }) => reason),
    ["dynamic test title cannot be read statically"],
  );

  assert.equal(proofVerifies(result.facts), "proof");
});

test("JavaScript constants respect lexical shadowing", () => {
  const result = extractTests(
    "e2e/checkout.spec.js",
    `${playwright}
    const disabled = true; const reason = 'disabled';
    test.describe('enabled', () => {
      const disabled = false;
      test.skip(disabled, reason);
      test('pays for an order', ${body});
    });
    test.describe('ambiguous', () => {
      const reason = async () => {};
      test.skip(dynamicTitle, reason);
    });
  `,
  );

  assert.equal(proofVerifies(result.facts), "proof");
  assert.deepEqual(
    result.unparsed.map(({ reason }) => reason),
    ["dynamic test title cannot be read statically"],
  );
});

test("repeated constant references finish within a bounded capture", () => {
  const constants = [
    "const c0 = false;",
    ...Array.from(
      { length: 20 },
      (_, i) => `const c${i + 1} = c${i} ? c${i} : c${i};`,
    ),
  ];

  const source = `${playwright}${constants.join("\n")} test.skip(c20, 'disabled'); test('pays for an order', ${body});`;
  const result = extractTests("e2e/checkout.spec.ts", source);
  assert.deepEqual(result.unparsed, []);
  assert.equal(proofVerifies(result.facts), "proof");
});

test("an unchanged unnamed group still matches main's accepted catalogue ID", () => {
  const mainId = "e2e/checkout.spec.ts::1e6f33b92ed7";

  const result = extractTests(
    "e2e/checkout.spec.ts",
    `${playwright}test.describe(() => { test('pays for an order', ${body}); });`,
  );

  const catalogue = [
    {
      key: "pay-order",
      feature: "Checkout",
      given: "an order is open",
      when: "the user pays",
      then: ["the order is paid"],
      testIds: [mainId],
    },
  ];

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: result.facts, catalogue },
    head: { ref: "HEAD", tests: result.facts, catalogue },
    testChanges: [],
    diffs: [],
    prBody: "## Behaviour changes\n\nNone",
  };

  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
  );

  assert.equal(report.hardFailure, false, report.hardFailureReasons.join("\n"));
  assert.deepEqual(
    result.facts.map(({ id, suite }) => ({ id, suite })),
    [{ id: mainId, suite: ["(dynamic suite)"] }],
  );
  assert.deepEqual(result.unparsed, []);
});

test("conditional scope annotations keep main's ID and unread entries, and leave the skip state unknown", () => {
  const declaration = `test('pays for an order', ${body});`;

  const source = `${playwright}
    test.skip(process.env.CI === 'true', 'CI only');
    test.beforeEach(() => { test.fixme(isMobile, 'mobile'); });
    test.describe('checkout', () => {
      test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium only');
      ${declaration}
    });
  `;

  const baseline = extractTests(
    "e2e/checkout.spec.ts",
    `${playwright}test.describe('checkout', () => { ${declaration} });`,
  );

  const result = extractTests("e2e/checkout.spec.ts", source);
  const { skipped, skipUnknown, id, sourceHash } = result.facts[0]!;

  // Playwright skips the file on CI and the suite outside Chromium, so the
  // test may not run (#603). The skip state is not part of the ID, but it is
  // part of the hash, so adding such a skip counts as a change.
  assert.equal(skipped, undefined);
  assert.equal(
    skipUnknown,
    "in a file that calls test.skip() under a condition BehaviorProof cannot read",
  );
  assert.equal(id, baseline.facts[0]?.id);
  assert.notEqual(sourceHash, baseline.facts[0]?.sourceHash);
  assert.equal(proofVerifies(result.facts), "not-proof");
  assert.deepEqual(result.unparsed, []);
});

test("a spread skip keeps main's unread entry and leaves its sibling runnable", () => {
  const result = extractTests(
    "e2e/checkout.spec.ts",
    `${playwright}
    const args = ['other test', ${body}] as const;
    test.skip(...args);
    test('pays for an order', ${body});
  `,
  );

  assert.deepEqual(
    result.facts.map(({ title, skipped }) => ({ title, skipped })),
    [{ title: "pays for an order", skipped: undefined }],
  );
  assert.deepEqual(
    result.unparsed.map(({ reason }) => reason),
    ["dynamic test title cannot be read statically"],
  );
});

test("referenced and inline skipped suites retain main's skip facts and IDs", () => {
  const result = extractTests(
    "e2e/checkout.spec.ts",
    `${playwright}
    function cartCases() { test('pays for an order', ${body}); }
    test.describe.skip(cartCases);
    test.describe.skip(() => { test('pays for an order', ${body}); });
  `,
  );

  assert.deepEqual(
    result.facts.map(({ id, suite, skipped }) => ({ id, suite, skipped })),
    [
      {
        id: "e2e/checkout.spec.ts::5de1431feb30",
        suite: [],
        skipped: undefined,
      },
      {
        id: "e2e/checkout.spec.ts::1e6f33b92ed7",
        suite: ["(dynamic suite)"],
        skipped: "inside a skipped suite",
      },
    ],
  );
  assert.deepEqual(
    result.unparsed.map(({ line, reason }) => ({ line, reason })),
    [{ line: 7, reason: "dynamic suite title cannot be read statically" }],
  );
});

test("annotation budget exhaustion keeps an unread title and leaves sibling skip status alone", () => {
  const result = extractTests(
    "e2e/checkout.spec.ts",
    `${playwright}
    ${
      // `false` keeps the sibling running, so only the budget is under test:
      // a file-level `test.skip(true)` skips the whole file (#603).
      "test.skip(false, 'disabled');\n".repeat(4097)
    }
    test.describe.skip(() => { test('pays for an order', ${body}); });
    test('runs beside the group', ${body});
  `,
  );

  assert.deepEqual(
    result.facts.map(({ title, skipped }) => ({ title, skipped })),
    [
      { title: "pays for an order", skipped: "inside a skipped suite" },
      { title: "runs beside the group", skipped: undefined },
    ],
  );
  assert.deepEqual(
    result.unparsed.map(({ reason }) => reason),
    ["dynamic test title cannot be read statically"],
  );
});

test("slow with two opaque arguments never invents an unread title", () => {
  const result = extractTests(
    "e2e/checkout.spec.ts",
    `${playwright}
    test.slow(isSlow(), reason());
    test('pays for an order', ${body});
  `,
  );

  assert.equal(result.facts.length, 1);
  assert.deepEqual(result.unparsed, []);
});

test("an expression-bodied group keeps main's unread entry", () => {
  const result = extractTests(
    "e2e/checkout.spec.ts",
    `import { test } from '@playwright/test';
test.describe(() => test(dynamicTitle, body));`,
  );

  assert.deepEqual(
    result.unparsed.map(({ line, reason }) => ({ line, reason })),
    [{ line: 2, reason: "dynamic suite title cannot be read statically" }],
  );
});

test("an immediately invoked annotation argument keeps main's unread entry", () => {
  const result = extractTests(
    "e2e/checkout.spec.ts",
    `import { test } from '@playwright/test';
test.skip(false, (() => { test(dynamicTitle, body); return 'reason'; })());`,
  );

  assert.deepEqual(
    result.unparsed.map(({ line, reason }) => ({ line, reason })),
    [{ line: 2, reason: "dynamic test title cannot be read statically" }],
  );
});

test("a named node:test skip remains an unread declaration", () => {
  const result = extractTests(
    "e2e/checkout.spec.ts",
    `import test from 'node:test';
import { chromium } from 'playwright';
test.skip(async function opensCheckout() {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto('/checkout');
});`,
    { browserImports: ["playwright"] },
  );

  assert.deepEqual(
    result.unparsed.map(({ line, reason }) => ({ line, reason })),
    [{ line: 3, reason: "dynamic test title cannot be read statically" }],
  );
});

test("a Playwright skip with one imported condition has no unread title", () => {
  const result = extractTests(
    "e2e/checkout.spec.ts",
    `import { test } from '@playwright/test';
import { isMobile } from './devices';
test.skip(isMobile);
test('pays for an order', ${body});`,
  );

  assert.deepEqual(result.unparsed, []);
  assert.equal(result.facts[0]?.skipped, undefined);
});

test("suppression still visits nested declarations in annotation arguments", () => {
  const result = extractTests(
    "e2e/checkout.spec.ts",
    `import { test } from '@playwright/test';
test.slow(
  Boolean(test(dynamicTitle, body)),
  reason()
);`,
  );

  assert.deepEqual(
    result.unparsed.map(({ line, reason }) => ({ line, reason })),
    [{ line: 3, reason: "dynamic test title cannot be read statically" }],
  );
});

test("annotations with shadowed test bindings, spreads or classes stay unread", () => {
  const result = extractTests(
    "e2e/checkout.spec.ts",
    `import { test } from '@playwright/test';
function shadow(test) { test.slow(isSlow(), 'reason'); }
test.slow(...args);
test.slow(false, describeReason(class Reason {}));
test.fail(false, 'reason');`,
  );

  assert.deepEqual(
    result.unparsed.map(({ line }) => line),
    [2, 3, 4, 5],
  );
});

test("a fixture predicate that holds a test stays unread, as on main", () => {
  const result = extractTests(
    "e2e/checkout.spec.ts",
    `${playwright}test.skip(({ browserName }) => {
  function later() { test('phantom', ${body}); }
  return false;
}, 'why');
test.skip((({ browserName }) => browserName === 'webkit'), 'why');
test.skip(({ browserName = () => test('phantom default', ${body}) }) => false, 'why');
test.skip(() => { (test)('phantom parenthesised', later); return false; }, 'why');
test.skip(() => test['describe']('phantom suite', later) && false, 'why');
test('pays for an order', ${body});`,
  );

  assert.deepEqual(
    result.facts.map(({ title }) => title),
    ["pays for an order"],
  );
  assert.deepEqual(
    result.unparsed.map(({ line, reason }) => ({ line, reason })),
    [
      { line: 2, reason: "dynamic test title cannot be read statically" },
      { line: 10, reason: "dynamic test title cannot be read statically" },
      { line: 14, reason: "dynamic test title cannot be read statically" },
      { line: 15, reason: "dynamic test title cannot be read statically" },
    ],
  );
});

test("a predicate that names test under another import name stays unread, and a regex test call does not", () => {
  const result = extractTests(
    "e2e/checkout.spec.ts",
    `import { test as it } from '@playwright/test';
it.skip(() => { it.call(null, title, later); return false; }, 'why');
it.skip(({ browserName }) => /webkit/.test(browserName), 'WebKit only');
it.skip(() => { ({ it }).it(title, later); return false; }, 'why');
it.skip(({ browserName }) => ({ test: browserName }).test === 'webkit', 'why');
it('pays for an order', ${body});`,
  );

  assert.deepEqual(
    result.facts.map(({ title }) => title),
    ["pays for an order"],
  );
  assert.deepEqual(
    result.unparsed.map(({ line, reason }) => ({ line, reason })),
    [
      { line: 2, reason: "dynamic test title cannot be read statically" },
      { line: 4, reason: "dynamic test title cannot be read statically" },
    ],
  );
});

test("a Playwright fixture predicate skip is an annotation, and its body is still read", () => {
  const result = extractTests(
    "e2e/checkout.spec.ts",
    `${playwright}test.describe('checkout', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium only');
  test.fixme(async () => { test(dynamicTitle, body); }, 'nested');
  test.skip(({ isMobile }) => isMobile, 'Mobile only' as const);
  test.slow(({ isMobile }) => isMobile, ('Slow on mobile' satisfies string));
  test('pays for an order', ${body});
});`,
  );

  assert.deepEqual(
    result.facts.map(({ title, skipped }) => ({ title, skipped })),
    [{ title: "pays for an order", skipped: undefined }],
  );
  assert.deepEqual(
    result.unparsed.map(({ line, reason }) => ({ line, reason })),
    [{ line: 4, reason: "dynamic test title cannot be read statically" }],
  );
});

test("a predicate that reaches test through a namespace or an alias stays unread, and a fixture key named test does not", () => {
  const result = extractTests(
    "e2e/checkout.spec.ts",
    `import * as pw from '@playwright/test';
import { test } from '@playwright/test';
test.skip(() => { pw.test.call(null, title, later); return false; }, 'why');
test.skip(() => { pw['test'].call(null, title, later); return false; }, 'why');
test.skip(() => { const { test: t } = pw; t.call(null, title, later); return false; }, 'why');
test.skip(({ test: browser }) => browser.isMobile, 'why');
test.skip(() => { const { "test": t } = pw; return t.call(null, title, later); }, 'why');
test.skip(({ test }) => true, 'why');
test.fail(({ isMobile }) => isMobile, 'why');
test.skip(({ ["test"]: mobile }) => mobile, 'why');
test.skip(({ ...test }) => false, 'why');
test.skip(({ [("test")]: mobile }) => mobile, 'why');
test.skip(({ [test]: mobile }) => mobile, 'why');
test.skip(({ items: [{ test: mobile }] }) => mobile, 'why');
test.skip(({ items: [test] }) => false, 'why');
test('pays for an order', ${body});`,
  );

  assert.deepEqual(
    result.facts.map(({ title }) => title),
    ["pays for an order"],
  );
  assert.deepEqual(
    result.unparsed.map(({ line, reason }) => ({ line, reason })),
    [
      { line: 3, reason: "dynamic test title cannot be read statically" },
      { line: 4, reason: "dynamic test title cannot be read statically" },
      { line: 5, reason: "dynamic test title cannot be read statically" },
      { line: 7, reason: "dynamic test title cannot be read statically" },
      { line: 11, reason: "dynamic test title cannot be read statically" },
      { line: 13, reason: "dynamic test title cannot be read statically" },
      { line: 15, reason: "dynamic test title cannot be read statically" },
    ],
  );
});
