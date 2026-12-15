// Captures where a declaration's Then has a negative word and a test matches
// its words. The negative-match tests read them, and
// test/fixtures/negative-match-main.json holds what main (4ab39dc3) decided
// for each, so the tests can check that only the wording moved.
import { extractTestFacts } from "../src/extract.js";
import { readFeature } from "../src/gherkin.js";
import { readScriptTest } from "../src/script-tests.js";
import { readUnittest } from "../src/unittest.js";
import { readXcuitest } from "../src/xcuitest.js";
import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { createBehaviourReport } from "../src/policy.js";
import { renderReport } from "../src/report.js";
import type {
  BehaviourReport,
  CaptureArtifact,
  CatalogueEntry,
  TestFact,
} from "../src/types.js";

type Results = Parameters<typeof createBehaviourReport>[2];

export type NegativeCase = {
  name: string;
  capture: CaptureArtifact;
  results?: Results;
};

const added = (tests: TestFact[]) =>
  tests.map((test) => ({
    path: test.path,
    status: "added" as const,
    testId: test.id,
    title: test.title,
  }));

const body = (declarations: string[]) =>
  `## Behaviour changes\n\n${declarations.map((line) => `- ${line}`).join("\n")}`;

// A PR that adds these tests and declares these behaviours.
export function addedCapture(
  declarations: string[],
  tests: TestFact[],
  more: Partial<CaptureArtifact> = {},
): CaptureArtifact {
  return {
    schemaVersion: 1,
    base: { ref: "main", tests: [] },
    head: { ref: "HEAD", tests },
    testChanges: added(tests),
    prBody: body(declarations),
    diffs: [],
    ...more,
  };
}

// Five E2E tests of an invented shop till that can take a payment through an
// online service, CloudPay, read by the unittest adapter.
export const CLOUDPAY_PATH = "tests/e2e/test_cloudpay_till.py";

export const CLOUDPAY_SOURCE = `import unittest
from shop_e2e import Scenario


class CheckoutServiceTests(unittest.TestCase):
    def checkout(self, name, env, settings=None):
        env = {"SHOP_E2E_TILL_MODE": "training", **env}
        settings = {"contactlessEnabled": "<true/>", "paymentService": "cloudpay", **(settings or {})}
        with Scenario(name, fake_card="reader charged this",
                      env_overrides=env, settings_overrides=settings) as scenario:
            app = scenario.app
            app.set_field("")
            app.press()
            app.wait_for_state("charging")
            app.release()
            app.wait_for_log("sale recorded", timeout=15)
            return app.field_text(), app.log_text()

    def test_on_without_a_key_takes_the_card_reader_and_never_connects(self):
        text, log = self.checkout("cloudpay-no-key", {"SHOP_E2E_CLOUDPAY_RECEIPT": "cloudpay charged this"})
        self.assertEqual(text, "reader charged this")
        self.assertIn("till service=card-reader fallback=not-set-up", log)
        self.assertIn("till banner shown: CloudPay not set up, card reader in use", log)
        self.assertNotIn("cloudpay: dialling", log)
        self.assertNotIn("cloudpay e2e gateway", log)

    def test_on_with_a_key_pays_through_a_brief_cloudpay_session(self):
        text, log = self.checkout("cloudpay-session", {
            "SHOP_E2E_CLOUDPAY_RECEIPT": "cloudpay charged this",
        })
        self.assertEqual(text, "cloudpay charged this")
        self.assertIn("cloudpay e2e gateway: session open at pay.cloudpay.example", log)
        self.assertIn("till service=cloudpay fallback=none", log)

    def test_refused_key_falls_to_a_card_payment_and_shows_a_banner(self):
        text, log = self.checkout("cloudpay-bad-key", {
            "SHOP_E2E_CLOUDPAY_REFUSE_KEY": "1",
        })
        self.assertEqual(text, "reader charged this")
        self.assertIn("till service=card-payment fallback=refused-key", log)
        self.assertIn("till banner shown: Key refused, paying by card", log)

    def test_custom_gateway_pays_through_the_gateway_the_user_added(self):
        text, log = self.checkout("cloudpay-custom", {
            "SHOP_E2E_CLOUDPAY_RECEIPT": "custom charged this",
        }, settings={"gatewayUrl.cloudpay": "https://gateway.example.test/v1"})
        self.assertEqual(text, "custom charged this")
        self.assertIn("cloudpay e2e gateway: session open at gateway.example.test", log)
        self.assertNotIn("session open at pay.cloudpay.example", log)
        self.assertIn("till service=cloudpay fallback=none", log)

    def test_unusable_custom_gateway_takes_the_card_reader_and_never_connects(self):
        text, log = self.checkout("cloudpay-custom-plaintext", {
            "SHOP_E2E_CLOUDPAY_RECEIPT": "custom charged this",
        }, settings={"gatewayUrl.cloudpay": "http://gateway.example.test/v1"})
        self.assertEqual(text, "reader charged this")
        self.assertIn("till service=card-reader fallback=not-set-up", log)
        self.assertNotIn("cloudpay: dialling", log)
`;

export const cloudpayTests = (): TestFact[] =>
  readUnittest(CLOUDPAY_PATH, CLOUDPAY_SOURCE).facts;

export const CLOUDPAY_DECLARATIONS = [
  'Behaviour change: Given CloudPay is on without a key, when the user pays, then it takes the card reader and never connects, and the till says "CloudPay not set up, card reader in use".',
  "Behaviour change: Given CloudPay is on with a key, when the user pays, then it pays through a brief CloudPay session.",
  'Behaviour change: Given CloudPay refuses the key, when the user pays, then the refused key falls to a card payment and shows a banner: "Key refused, paying by card" on the till.',
  "Behaviour change: Given a custom gateway the user added, when the user pays, then it pays through the gateway the user added, never CloudPay's.",
  "Behaviour change: Given an unusable custom gateway (plain http to a far server), when the user pays, then it takes the card reader and never connects.",
];

// The guest basket test of #610 and #636, with one assertion.
export const BASKET_PATH = "e2e/basket.spec.ts";

export const basketSource = (
  assertion: string,
  title = "a guest opens the empty basket",
) =>
  `import { test, expect } from '@playwright/test';
test(${JSON.stringify(title)}, async ({ page }) => {
  await page.goto('/basket');
  await page.getByRole('link', { name: 'Basket' }).click();
  await ${assertion};
});`;

export const basketTest = (
  assertion: string,
  title?: string,
  path = BASKET_PATH,
): TestFact => extractTestFacts(path, basketSource(assertion, title))[0]!;

export const emptyBasket = (then: string) =>
  `Given a guest has an empty basket, when the guest opens the basket, then ${then}.`;

export const VISIBLE = "expect(page.getByText('Checkout')).toBeVisible()";
export const HIDDEN = "expect(page.getByText('Checkout')).toBeHidden()";

const basketEntry = (then: string, testIds: string[]): CatalogueEntry => ({
  key: "empty-basket",
  feature: "Basket",
  given: "a guest has an empty basket",
  when: "the guest opens the basket",
  then: [then],
  testIds,
});

// #610: a test that asserts Checkout IS visible.
const visible = basketTest(VISIBLE);

const hidden = basketTest(HIDDEN);

// A second, weaker match: its title shares fewer of the declaration's words.
const weaker = basketTest(
  HIDDEN,
  "a guest opens the basket page",
  "e2e/checkout.spec.ts",
);

const skippedTest = { ...hidden, skipped: "test.skip" };

const needing = { ...hidden, needsResults: true as const };

const featureTest = readFeature(
  "features/basket.feature",
  `Feature: Basket
  Scenario: a guest opens the empty basket
    Given a guest has an empty basket
    When the guest opens the basket
    Then no Checkout panel is shown
`,
).facts[0]!;

const swiftTest = readXcuitest(
  "UITests/BasketUITests.swift",
  `import XCTest

final class BasketUITests: XCTestCase {
    func testAGuestOpensTheEmptyBasket() {
        let app = XCUIApplication()
        app.launch()
        app.buttons["Basket"].tap()
        XCTAssertFalse(app.staticTexts["Checkout"].exists)
    }
}
`,
).facts[0]!;

const scriptTest = readScriptTest(
  "scripts/basket-e2e.ts",
  `/** A guest opens the empty basket. */
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto('/basket');
await page.getByRole('link', { name: 'Basket' }).click();
assert.equal(await page.getByText('Checkout').count(), 0, 'the guest basket shows no checkout');
`,
).facts[0]!;

const notVisible = emptyBasket("Checkout is not visible");

// A Then with a positive clause and a negative one.
const chargeless = emptyBasket("Checkout is visible and no charge is made");

// A test that asserts the charge the Then says is not made.
const charged = basketTest(
  "expect(page.getByText('Checkout')).toBeVisible();\n  await expect(page.getByText('Charge')).toBeVisible()",
);

// A weaker match than `hidden` that agrees with "Checkout is visible".
const weakerVisible = basketTest(
  VISIBLE,
  "a guest opens the basket page",
  "e2e/checkout.spec.ts",
);

// Each way to join a positive part to a negative one, and none.
const CONNECTORS = [
  ["while", "Checkout is visible while no charge is made"],
  ["whereas", "Checkout is visible whereas no charge is made"],
  ["yet", "Checkout is visible yet no charge is made"],
  ["although", "Checkout is visible although no charge is made"],
  ["as", "Checkout is visible as no charge is made"],
  ["with", "Checkout is visible with no charge made"],
  ["so that", "Checkout is visible so that no charge is made"],
  ["comma", "Checkout is visible, no charge is made"],
  ["semicolon", "Checkout is visible; no charge is made"],
  ["none", "Checkout is visible no charge made"],
] as const;

const checks = (...assertions: string[]) =>
  basketTest(assertions.join(";\n  await "));

const hidesCouponAndDiscount = checks(
  "expect(page.getByText('Coupon')).toBeHidden()",
  "expect(page.getByText('Discount')).toBeHidden()",
);

const showsCoupon = checks("expect(page.getByText('Coupon')).toBeVisible()");

const hidesEachPanel = checks(
  "expect(page.getByText('Coupon')).toBeHidden()",
  "expect(page.getByText('Discount')).toBeHidden()",
  "expect(page.getByText('Gift panel')).toBeHidden()",
);

const checkoutAndPay = emptyBasket(
  "Checkout and Pay are visible and no charge is made",
);

const hidesPay = checks(
  "expect(page.getByText('Checkout')).toBeVisible()",
  "expect(page.getByText('Pay')).toBeHidden()",
);

const showsCheckoutAndPay = checks(
  "expect(page.getByText('Checkout')).toBeVisible()",
  "expect(page.getByText('Pay')).toBeVisible()",
);

// Titles and paths with characters the caution escapes or rewrites.
const ESCAPABLE = "*_<>|[]&\\`";

export const ESCAPED = [
  ["underscores in the path", undefined, "e2e/guest_basket_flow.spec.ts"],
  [
    "asterisks, angle brackets, ampersand and bar in the title",
    "a guest opens the *empty* basket <fast> & |safe|",
    undefined,
  ],
  ["backticks in the path", undefined, "e2e/`odd`/basket.spec.ts"],
  ["a title of only escapable characters", ESCAPABLE.repeat(40), undefined],
  [
    "a long escapable title and a long path",
    `a guest opens the empty basket ${ESCAPABLE.repeat(30)}`,
    `e2e/${"deep_nested_folder/".repeat(9)}basket.spec.ts`,
  ],
] as const;

export const LONG_TITLE =
  `a guest opens the empty basket ${"and keeps looking at every part of the page ".repeat(6)}`.trim();

export const LONG_PATH = `e2e/${"deeply-nested-folder/".repeat(9)}basket.spec.ts`;

const longTitle = basketTest(VISIBLE, LONG_TITLE);
const longPath = basketTest(VISIBLE, undefined, LONG_PATH);
const longBoth = basketTest(VISIBLE, LONG_TITLE, LONG_PATH);

export const LONG_DECLARATION =
  `Given a guest has an empty basket ${"(the empty basket of a guest) ".repeat(8)}, when the guest opens the basket, then Checkout is not visible.`.replace(
    " ,",
    ",",
  );

export const CASES: NegativeCase[] = [
  {
    name: "a payment-service suite: three never declarations",
    capture: addedCapture(CLOUDPAY_DECLARATIONS, cloudpayTests()),
  },
  {
    name: "#610: the test asserts Checkout is visible",
    capture: addedCapture([notVisible], [visible]),
  },
  {
    name: "the test asserts Checkout is hidden",
    capture: addedCapture([notVisible], [hidden]),
  },
  {
    name: "a negative state: unchecked",
    capture: addedCapture(
      [emptyBasket("the Consent checkbox is unchecked")],
      [
        basketTest(
          "expect(page.getByRole('checkbox', { name: 'Consent' })).not.toBeChecked()",
        ),
      ],
    ),
  },
  {
    name: "#648: a different control",
    capture: addedCapture(
      [emptyBasket("the Save button is disabled")],
      [
        basketTest(
          "expect(page.getByRole('button', { name: 'Cancel' })).toBeDisabled()",
        ),
      ],
    ),
  },
  {
    name: "no test matches its words",
    capture: addedCapture(
      [
        "Given a user has a full trash, when the user empties the trash, then it is not shown in the trash.",
      ],
      [hidden],
    ),
  },
  {
    name: "a mixed positive and negative Then",
    capture: addedCapture(
      [
        emptyBasket(
          "the Basket heading is visible and Checkout is not visible",
        ),
      ],
      [
        basketTest(
          "expect(page.getByText('Basket')).toBeVisible();\n  await expect(page.getByText('Checkout')).toBeHidden()",
        ),
      ],
    ),
  },
  {
    name: "a negative word only inside quotes",
    capture: addedCapture(
      [emptyBasket('the notice says "Not ready to check out"')],
      [
        basketTest(
          "expect(page.getByText('Notice')).toHaveText('Not ready to check out')",
        ),
      ],
    ),
  },
  {
    name: "negative words only in Given and When",
    capture: addedCapture(
      [
        "Given a guest has no basket, when the guest opens the basket without signing in, then Checkout is visible.",
      ],
      [visible],
    ),
  },
  {
    name: "two negative declarations match one test",
    capture: addedCapture(
      [notVisible, emptyBasket("Checkout never appears")],
      [hidden],
    ),
  },
  {
    name: "one negative declaration matches two tests",
    capture: addedCapture([notVisible], [weaker, hidden]),
  },
  {
    name: "the only matching test is skipped",
    capture: addedCapture([notVisible], [skippedTest]),
  },
  {
    name: "a skipped and a running test match",
    capture: addedCapture(
      [notVisible],
      [{ ...hidden, skipped: "test.skip" }, weaker],
    ),
  },
  {
    name: "the matching test's results failed",
    capture: addedCapture([notVisible], [needing]),
    results: {
      readable: true,
      rows: [{ testId: needing.id, outcome: "failed" }],
    },
  },
  {
    name: "the matching test's results passed",
    capture: addedCapture([notVisible], [needing]),
    results: {
      readable: true,
      rows: [{ testId: needing.id, outcome: "passed" }],
    },
  },
  {
    name: "the matching test is unread",
    capture: addedCapture([notVisible], [], {
      head: {
        ref: "HEAD",
        tests: [],
        unparsed: [
          {
            path: BASKET_PATH,
            line: 2,
            reason: "dynamic title",
            changed: true,
          },
        ],
      },
    }),
  },
  {
    name: "another head test is unread, the matching test read",
    capture: addedCapture([notVisible], [hidden], {
      head: {
        ref: "HEAD",
        tests: [hidden],
        unparsed: [
          { path: "e2e/other.spec.ts", line: 3, reason: "dynamic title" },
        ],
      },
    }),
  },
  {
    name: "head tests capped, the matching test read",
    capture: addedCapture([notVisible], [hidden], {
      overCaps: [{ list: "headTestFiles", found: 3, cap: 2 }],
    }),
  },
  {
    name: "an accepted catalogue entry links the test",
    capture: addedCapture([notVisible], [visible], {
      head: {
        ref: "HEAD",
        tests: [visible],
        catalogue: [basketEntry("Checkout is not visible", [visible.id])],
      },
    }),
  },
  {
    name: "base only: the matching test was deleted",
    capture: {
      schemaVersion: 1,
      base: { ref: "main", tests: [hidden] },
      head: { ref: "HEAD", tests: [] },
      testChanges: [
        {
          path: BASKET_PATH,
          status: "deleted",
          testId: hidden.id,
          title: hidden.title,
        },
      ],
      prBody: body([notVisible]),
      diffs: [],
    },
  },
  {
    name: "base and head: the matching test changed",
    capture: {
      schemaVersion: 1,
      base: { ref: "main", tests: [visible] },
      head: { ref: "HEAD", tests: [hidden] },
      testChanges: [
        {
          path: BASKET_PATH,
          status: "modified",
          testId: hidden.id,
          title: hidden.title,
        },
      ],
      prBody: body([notVisible]),
      diffs: [],
    },
  },
  {
    name: "Playwright",
    capture: addedCapture(
      [emptyBasket("no Checkout panel is shown")],
      [hidden],
    ),
  },
  {
    name: "Cucumber",
    capture: addedCapture(
      [emptyBasket("no Checkout panel is shown")],
      [featureTest],
    ),
  },
  {
    name: "Python unittest",
    capture: addedCapture(
      [
        "Given an unusable custom gateway, when the user pays, then it takes the card reader and never connects.",
      ],
      [cloudpayTests().at(-1)!],
    ),
  },
  {
    name: "Swift XCUITest",
    capture: addedCapture([emptyBasket("Checkout is not shown")], [swiftTest]),
  },
  {
    name: "script",
    capture: addedCapture(
      [emptyBasket("the basket shows no checkout")],
      [scriptTest],
    ),
  },
  // Mixed Thens: a positive part and a negative one. The record names the
  // test whose words match; it does not read whether that test agrees. These
  // stay in the proof baseline, so their counts cannot move.
  {
    name: "mixed Then, the test contradicts the positive clause",
    capture: addedCapture([chargeless], [hidden]),
  },
  {
    name: "mixed Then with but, the test contradicts the positive clause",
    capture: addedCapture(
      [emptyBasket("Checkout is visible but no charge is made")],
      [hidden],
    ),
  },
  {
    name: "mixed Then, the test agrees with the positive clause",
    capture: addedCapture([chargeless], [visible]),
  },
  {
    name: "mixed Then, the test asserts the negated thing as present",
    capture: addedCapture([chargeless], [charged]),
  },
  {
    name: "two tests, only one does not contradict the positive clause",
    capture: addedCapture([chargeless], [hidden, weakerVisible]),
  },
  {
    name: "mixed Then with a comma, the test contradicts the positive clause",
    capture: addedCapture(
      [emptyBasket("Checkout is visible, no charge is made")],
      [hidden],
    ),
  },
  {
    name: "a list after never, the test hides each panel",
    capture: addedCapture(
      [emptyBasket("it never shows the Coupon, Discount or Gift panel")],
      [
        basketTest(
          "expect(page.getByText('Coupon panel')).toBeHidden();\n  await expect(page.getByText('Discount panel')).toBeHidden();\n  await expect(page.getByText('Gift panel')).toBeHidden()",
        ),
      ],
    ),
  },
  // Round 1, finding 2: the action names the wording and the link.
  {
    name: "an entry links the test under different wording",
    capture: addedCapture([notVisible], [visible], {
      head: {
        ref: "HEAD",
        tests: [visible],
        catalogue: [basketEntry("Checkout is hidden", [visible.id])],
      },
    }),
  },
  {
    name: "an entry has the wording but links a test that is gone",
    capture: addedCapture([notVisible], [visible], {
      head: {
        ref: "HEAD",
        tests: [visible],
        catalogue: [
          basketEntry("Checkout is not visible", ["e2e/gone.spec.ts::gone"]),
        ],
      },
    }),
  },
  // Round 1, finding 3: the citation gives way, the action never does.
  {
    name: "a long title",
    capture: addedCapture([notVisible], [longTitle]),
  },
  {
    name: "a long path",
    capture: addedCapture([notVisible], [longPath]),
  },
  {
    name: "a long title and a long path",
    capture: addedCapture([notVisible], [longBoth]),
  },
  {
    name: "a long declaration and a long title",
    capture: addedCapture([LONG_DECLARATION], [longTitle]),
  },
  // The same mixed Then, joined in other ways, and coordinated subjects. They
  // stay in the proof baseline.
  ...CONNECTORS.map(
    ([connector, then]): NegativeCase => ({
      name: `connector ${connector}: the test contradicts the positive subject`,
      capture: addedCapture([emptyBasket(then)], [hidden]),
    }),
  ),
  {
    name: "connector while: the test agrees with the positive subject",
    capture: addedCapture(
      [emptyBasket("Checkout is visible while no charge is made")],
      [visible],
    ),
  },
  // Coordinated subjects.
  {
    name: "Coupon and Discount are hidden: the test hides both",
    capture: addedCapture(
      [emptyBasket("Coupon and Discount are hidden")],
      [hidesCouponAndDiscount],
    ),
  },
  {
    name: "Coupon and Discount are hidden: the test shows Coupon",
    capture: addedCapture(
      [emptyBasket("Coupon and Discount are hidden")],
      [showsCoupon],
    ),
  },
  {
    name: "Coupon, Discount or Gift panel is not shown: the test hides each",
    capture: addedCapture(
      [emptyBasket("Coupon, Discount or Gift panel is not shown")],
      [hidesEachPanel],
    ),
  },
  {
    name: "Checkout and Pay are visible and no charge: the test hides Pay",
    capture: addedCapture([checkoutAndPay], [hidesPay]),
  },
  {
    name: "Checkout and Pay are visible and no charge: the test shows both",
    capture: addedCapture([checkoutAndPay], [showsCheckoutAndPay]),
  },
  // Round 2, finding 3: the budget counts the text the caution emits.
  ...ESCAPED.map(
    ([name, title, path]): NegativeCase => ({
      name: `rendered budget: ${name}`,
      capture: addedCapture([notVisible], [basketTest(VISIBLE, title, path)]),
    }),
  ),
];

export const caseNamed = (name: string): NegativeCase =>
  CASES.find((item) => item.name === name)!;

export function recordOf({ capture, results }: NegativeCase) {
  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture, results),
    results,
  );

  return { report, markdown: renderReport(report) };
}

// What decides proof and the gate: the counts, the verdicts and whether the
// record fails. Wording is left out, so only it may move.
export function proofFacts(report: BehaviourReport) {
  return {
    declarationProof: report.declarationProof ?? null,
    hardFailure: report.hardFailure,
    reviewRequired: report.reviewRequired,
    reasons: report.hardFailureReasons.length,
    details: report.hardFailureReasons.map((_, index) => {
      const detail = report.cautionDetails?.[index];

      return detail ? [detail.kind, detail.qualification ?? null] : null;
    }),
    summary: report.summary,
    behaviours: report.behaviours.map(({ mapping, declaredInPr }) => [
      mapping,
      declaredInPr,
    ]),
    records: report.changeRecords.map((record) => [
      record.title,
      record.declared,
      record.contract?.verdict ?? null,
    ]),
  };
}
