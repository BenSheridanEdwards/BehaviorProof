// Captures whose cautions mix reasons of different kinds. The caution tests
// read them, and test/fixtures/caution-main.json holds what main rendered for
// each, so the tests can check that only the headings moved.
import { extractTestFacts } from "../src/extract.js";
import type { CaptureArtifact, TestFact } from "../src/types.js";

export function fact(
  title: string,
  visible = ["Balance"],
  path = "e2e/account.spec.ts",
): TestFact {
  return extractTestFacts(
    path,
    `
    import { test, expect } from "@playwright/test";
    test(${JSON.stringify(title)}, async ({ page }) => {
      await page.goto("/account");
      await page.getByRole("button", { name: "Show balance" }).click();
      ${visible.map((text) => `await expect(page.getByText(${JSON.stringify(text)})).toBeVisible();`).join("\n")}
    });
  `,
  )[0]!;
}

export const first = fact("shows the account balance");
export const second = fact("shows the balance after a reload");

const unusual = fact("shows 20 entries, more than the record usually displays");

const invoice = fact(
  "downloads the monthly invoice",
  ["Invoice downloaded"],
  "e2e/invoice.spec.ts",
);

export const entry = {
  key: "account balance",
  feature: "Account",
  given: "the customer has an account",
  when: "the customer opens the balance",
  then: ["the balance appears"],
  testIds: [first.id, second.id],
};

export const capture: CaptureArtifact = {
  schemaVersion: 1,
  base: { ref: "base", tests: [first, second], catalogue: [entry] },
  head: { ref: "head", tests: [first, second], catalogue: [entry] },
  testChanges: [],
  prBody: "## Behaviour changes\n\nNone",
  diffs: [],
};

export function removeTests(survivors: TestFact[]): CaptureArtifact {
  return {
    ...capture,
    head: { ...capture.head, tests: survivors },
    testChanges: capture.base.tests.flatMap((item) =>
      survivors.includes(item)
        ? []
        : [
            {
              path: item.path,
              testId: item.id,
              title: item.title,
              status: "deleted" as const,
            },
          ],
    ),
  };
}

export const declaration =
  "## Behaviour changes\n\n- Given an archived session exists, when its owner restores it, then it returns to the session list. Proof: There is no E2E test for this.";

export const declared: CaptureArtifact = { ...capture, prBody: declaration };

export const HEADINGS = {
  incomplete: "This record is incomplete:",
  unproven:
    "BehaviorProof found no E2E test that proves this declared behaviour:",
  lost: "BehaviorProof couldn't verify this catalogue entry's E2E proof:",
  disagreement:
    "BehaviorProof couldn't match these changes to the PR description:",
  other: "This record needs attention:",
} as const;

const { incomplete, unproven, lost, disagreement } = HEADINGS;

// An added readable test the PR does not declare, beside a changed test file
// capture reads no tests from (the review of #604 at 7581769).
const readableBesideUnread: CaptureArtifact = {
  ...capture,
  head: {
    ...capture.head,
    tests: [...capture.head.tests, invoice],
    unparsed: [
      {
        path: "e2e/restore.spec.ts",
        line: 3,
        reason: "dynamic test title",
        changed: true,
      },
    ],
  },
  testChanges: [
    {
      path: invoice.path,
      testId: invoice.id,
      title: invoice.title,
      status: "added",
    },
  ],
};

export const cases = [
  {
    name: "readable undeclared test beside an unread test file",
    artifact: readableBesideUnread,
    sections: [
      [disagreement, "1 changed test not declared"],
      [incomplete, "1 unread test file not declared"],
    ],
  },
  {
    name: "unread reach map with lost proof",
    artifact: {
      ...removeTests([]),
      refused: [{ ref: "head", file: "reach", reason: "too many entries" }],
    },
    sections: [
      [
        incomplete,
        "exceeds the limit for links between app code and behaviours",
      ],
      [lost, "account balance references E2E test"],
      [disagreement, "changed tests not declared"],
    ],
  },
  {
    name: "another test still proves the accepted behaviour",
    artifact: removeTests([second]),
    sections: [[disagreement, "changed test not declared"]],
  },
  {
    name: "changed test has a dynamic title",
    artifact: {
      ...declared,
      head: {
        ...declared.head,
        unparsed: [
          {
            path: "e2e/restore.spec.ts",
            line: 3,
            reason: "dynamic test title",
            changed: true,
          },
        ],
      },
    },
    sections: [
      [incomplete, "has no E2E proof BehaviorProof could read"],
      [incomplete, "unread test file not declared"],
    ],
  },
  {
    name: "head test-file cap",
    artifact: {
      ...declared,
      head: { ...declared.head, tests: [] },
      overCaps: [{ list: "headTestFiles", found: 3, cap: 2 }],
    },
    sections: [[incomplete, "The head ref has 3 test files"]],
  },
  {
    name: "oversized description with changed helper",
    artifact: {
      ...capture,
      prBody: "",
      testChanges: [
        {
          path: "e2e/helper.ts",
          testId: "file:e2e/helper.ts",
          title: "e2e/helper.ts",
          status: "modified",
        },
      ],
      overCaps: [{ list: "prBody", found: 100_001, cap: 100_000 }],
    },
    sections: [
      [incomplete, "The pull request description has 100,001 characters"],
    ],
  },
  {
    name: "ordinary test title resembles a capture limit",
    artifact: {
      ...capture,
      head: { ...capture.head, tests: [...capture.head.tests, unusual] },
      testChanges: [
        {
          path: unusual.path,
          testId: unusual.id,
          title: unusual.title,
          status: "added",
        },
      ],
    },
    sections: [[disagreement, unusual.title]],
  },
  {
    name: "unreadable head catalogue",
    artifact: {
      ...capture,
      base: { ref: "base", tests: [first] },
      head: { ref: "head", tests: [first] },
      refused: [{ ref: "head", file: "catalogue", reason: "not JSON" }],
    },
    sections: [
      [incomplete, "The accepted behaviour catalogue could not be read"],
    ],
  },
  {
    name: "catalogue key contains a space",
    artifact: removeTests([]),
    sections: [
      [lost, "account balance references E2E test"],
      [disagreement, "changed tests not declared"],
    ],
  },
  {
    name: "the PR itself says there is no E2E proof",
    artifact: declared,
    sections: [[unproven, "> The PR says: “There is no E2E test for this”."]],
  },
] satisfies {
  name: string;
  artifact: CaptureArtifact;
  sections: (readonly [string, string])[];
}[];
