import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "vitest";

import { MAX_TEXT, parseCaptureArtifact } from "../src/artifact.js";
import { readFeature } from "../src/gherkin.js";

const PATH = "features/payment.feature";

// The glossary's Test ID: the path plus a hash of the path, suite and title.
function testId(suite: string[], title: string): string {
  const hash = createHash("sha256")
    .update(`${PATH}\0${suite.join("\0")}\0${title}`)
    .digest("hex")
    .slice(0, 12);

  return `${PATH}::${hash}`;
}

const PAYMENTS = `# Payments the shop takes
@http @key:payments
Feature: Payments
  Customers pay for their orders.

  Background:
    Given a registered customer

  @key:pays-by-card
  Scenario: Pays by card
    When the customer pays by card
    And confirms the payment
    Then a PaymentCompleted event is emitted
    And the receipt shows the amount
      """
      Then this line is doc string text, not a step
      """

  Rule: Refunds
    Background:
      Given a settled payment

    @events
    Scenario Outline: Refunds <amount> to the card
      When the customer asks for a refund of <amount>
      Then a RefundIssued event is emitted for <amount>

      @cdc
      Examples:
        | amount |
        | 5      |

    Scenario: Pays by card
      When the customer pays by card again
      Then the payment is refused
`;

function read(source: string) {
  const read = readFeature(PATH, source);
  assert.equal(read.parses, true);

  return read;
}

test("each scenario becomes one test fact that needs results, with the ID, suite and steps the design names", () => {
  const { facts, unparsed, cdc } = read(PAYMENTS);

  assert.deepEqual(unparsed, []);
  assert.deepEqual(cdc, []);
  assert.deepEqual(
    facts.map(({ id, path, line, suite, title, needsResults }) => ({
      id,
      path,
      line,
      suite,
      title,
      needsResults,
    })),
    [
      {
        id: testId(["Payments"], "Pays by card"),
        path: PATH,
        line: 10,
        suite: ["Payments"],
        title: "Pays by card",
        needsResults: true,
      },
      {
        id: testId(["Payments", "Refunds"], "Refunds <amount> to the card"),
        path: PATH,
        line: 24,
        suite: ["Payments", "Refunds"],
        title: "Refunds <amount> to the card",
        needsResults: true,
      },
      {
        id: testId(["Payments", "Refunds"], "Pays by card"),
        path: PATH,
        line: 33,
        suite: ["Payments", "Refunds"],
        title: "Pays by card",
        needsResults: true,
      },
    ],
  );
  const [card, refund] = facts;
  assert.deepEqual(card?.steps, [
    "Given a registered customer",
    "When the customer pays by card",
    "And confirms the payment",
    "Then a PaymentCompleted event is emitted",
    "And the receipt shows the amount",
  ]);
  assert.deepEqual(card?.interactions, [
    "When the customer pays by card",
    "And confirms the payment",
  ]);
  assert.deepEqual(card?.assertions, [
    "Then a PaymentCompleted event is emitted",
    "And the receipt shows the amount",
  ]);
  assert.deepEqual(card?.expectations, [
    "a PaymentCompleted event is emitted",
    "the receipt shows the amount",
  ]);
  assert.deepEqual(refund?.steps, [
    "Given a registered customer",
    "Given a settled payment",
    "When the customer asks for a refund of <amount>",
    "Then a RefundIssued event is emitted for <amount>",
  ]);
  assert.equal(card?.skipped, undefined);
});

test("a scenario that acts and asserts loses no points, and placeholders read as words", () => {
  const { facts } = read(PAYMENTS);

  for (const fact of facts) {
    assert.deepEqual(fact.semanticLocators, []);
    assert.deepEqual(fact.orientation, { score: 100, deductions: [] });
    assert.deepEqual(fact.readability, { score: 100, deductions: [] });
  }
});

test("a scenario with no When or no Then is graded as a test that does not act or does not assert", () => {
  const { facts } = read(`Feature: Payments
  Scenario: Only sets up a customer
    Given a registered customer

  Scenario: Pay
    When the customer pays by card
`);

  assert.deepEqual(facts[0]?.orientation, {
    score: 35,
    deductions: [
      {
        points: 30,
        reason: "does not exercise a user or product action",
        principle: "P2",
      },
      {
        points: 35,
        reason: "does not assert an observable outcome",
        principle: "P3",
      },
    ],
  });
  assert.deepEqual(facts[1]?.readability, {
    score: 45,
    deductions: [
      {
        points: 25,
        reason: "title is too short to describe a behaviour",
        principle: "P1",
      },
      {
        points: 30,
        reason: "asserts nothing, so no outcome can be read from the test",
        principle: "P7",
      },
    ],
  });
});

test("the source is the scenario as written, and its hash changes when its Background does", () => {
  const { facts } = read(PAYMENTS);

  const changedBackground = read(
    PAYMENTS.replace(
      "Given a registered customer",
      "Given a customer with a saved card",
    ),
  );

  assert.equal(
    facts[0]?.source,
    `@key:pays-by-card
Scenario: Pays by card
  When the customer pays by card
  And confirms the payment
  Then a PaymentCompleted event is emitted
  And the receipt shows the amount
    """
    Then this line is doc string text, not a step
    """`,
  );
  assert.match(facts[0]?.sourceHash ?? "", /^[0-9a-f]{64}$/);
  assert.notEqual(changedBackground.facts[0]?.sourceHash, facts[0]?.sourceHash);
  assert.notEqual(changedBackground.facts[2]?.sourceHash, facts[2]?.sourceHash);
});

test("inserting an Examples row changes no ID", () => {
  const before = read(PAYMENTS);

  const after = read(
    PAYMENTS.replace(
      "        | 5      |\n",
      "        | 5      |\n        | 10     |\n",
    ),
  );

  assert.deepEqual(
    after.facts.map((fact) => fact.id),
    before.facts.map((fact) => fact.id),
  );
});

// Cucumber compiles one run per Examples row, so Examples with no rows
// compile to no run at all, and such a scenario could never be proven.
test("a scenario whose Examples hold no rows is unparsed with a reason, since Cucumber never runs it", () => {
  const { facts, unparsed } = read(`Feature: Payments
  Scenario Outline: Refunds <amount>
    When the customer asks for a refund of <amount>
    Then a RefundIssued event is emitted

    Examples:
      | amount |

  Scenario: Pays by <method>
    When the customer pays by <method>
    Then a PaymentCompleted event is emitted

    Examples: none yet

  Scenario Outline: Pays by card
    When the customer pays <amount> by card
    Then a PaymentCompleted event is emitted

    Examples: none yet
      | amount |

    Examples: some
      | amount |
      | 5      |

  Scenario: Pays by bank transfer
    When the customer pays by bank transfer
    Then a PaymentCompleted event is emitted

  Scenario Outline: Pays by bank transfer
    When the customer pays <amount> by bank transfer
    Then a PaymentCompleted event is emitted

    Examples:
`);

  assert.deepEqual(
    facts.map((fact) => [fact.line, fact.title, fact.needsResults]),
    [
      [15, "Pays by card", true],
      [26, "Pays by bank transfer", true],
    ],
  );

  const neverRuns =
    "scenario outline has no example rows, so Cucumber never runs it";

  assert.deepEqual(unparsed, [
    { path: PATH, line: 2, reason: neverRuns },
    { path: PATH, line: 9, reason: neverRuns },
    { path: PATH, line: 30, reason: neverRuns },
  ]);
});

test("Gherkin's English synonyms read like the keywords they stand for", () => {
  const { facts } = read(`Feature: Payments
  Example: Pays by card
    * the customer pays by card
    When the customer confirms
    But does not save the card
    Then a PaymentCompleted event is emitted

  Scenario Template: Pays <amount> by card
    When the customer pays <amount>
    Then a PaymentCompleted event is emitted

    Scenarios:
      | amount |
      | 5      |
`);

  assert.deepEqual(
    facts.map((fact) => fact.title),
    ["Pays by card", "Pays <amount> by card"],
  );
  assert.deepEqual(facts[0]?.interactions, [
    "When the customer confirms",
    "But does not save the card",
  ]);
});

test("tags pass down from the Feature and the Rule, and @cdc scenarios are listed apart, never as test facts", () => {
  const { facts, unparsed, cdc } = read(`@cdc
Feature: Ledger
  Scenario: Writes a ledger row
    When the customer pays by card
    Then the ledger has a row
`);

  const inRule = read(`Feature: Payments
  Scenario: Pays by card
    When the customer pays by card
    Then a PaymentCompleted event is emitted

  Rule: Ledger
    @cdc
    Scenario: Writes a ledger row
      When the customer pays by card
      Then the ledger has a row

  @cdc
  Rule: Audit
    Scenario: Writes an audit row
      When the customer pays by card
      Then the audit log has a row
`);

  assert.deepEqual(facts, []);
  assert.deepEqual(unparsed, []);
  assert.deepEqual(cdc, [
    { path: PATH, line: 3, suite: ["Ledger"], title: "Writes a ledger row" },
  ]);
  assert.deepEqual(
    inRule.facts.map((fact) => fact.title),
    ["Pays by card"],
  );
  assert.deepEqual(
    inRule.cdc.map((scenario) => [scenario.suite, scenario.title]),
    [
      [["Payments", "Ledger"], "Writes a ledger row"],
      [["Payments", "Audit"], "Writes an audit row"],
    ],
  );
});

test("a scenario with no name, and every scenario sharing a suite and title, is unparsed with a reason", () => {
  const { facts, unparsed } = read(`Feature: Payments
  Scenario: Pays by card
    When the customer pays by card
    Then a PaymentCompleted event is emitted

  Scenario:
    When the customer pays
    Then something happens

  Scenario: Pays by card
    When the customer pays by card twice
    Then a PaymentRefused event is emitted

  Scenario: Pays by bank transfer
    When the customer pays by bank transfer
    Then a PaymentCompleted event is emitted
`);

  assert.deepEqual(
    facts.map((fact) => fact.title),
    ["Pays by bank transfer"],
  );
  assert.deepEqual(unparsed, [
    {
      path: PATH,
      line: 2,
      reason:
        "another scenario in this file has the same suite and title, so their test IDs would collide",
    },
    {
      path: PATH,
      line: 6,
      reason: "scenario has no name, so it has no test ID",
    },
    {
      path: PATH,
      line: 10,
      reason:
        "another scenario in this file has the same suite and title, so their test IDs would collide",
    },
  ]);
});

test("a file in another language is listed as unparsed, and none of its scenarios is captured", () => {
  const read = readFeature(
    PATH,
    `# language: fr
Fonctionnalité: Paiements
  Scénario: Paie par carte
    Quand le client paie par carte
    Alors un événement est émis
`,
  );

  assert.deepEqual(read, {
    parses: false,
    facts: [],
    cdc: [],
    tooManySteps: [],
    unparsed: [
      {
        path: PATH,
        line: 1,
        reason:
          'feature file is in language "fr", and capture reads English keywords only, so its scenarios cannot be read',
      },
    ],
  });
});

test("a file that does not follow Gherkin's structure is listed as unparsed at its first problem", () => {
  for (const [source, line] of [
    ["Scenario: Pays by card\n  When the customer pays\n", 1],
    [
      "Feature: Payments\n  Scenario Outline: Pays <amount>\n    When the customer pays <amount>\n    Examples:\n      | amount |\n    Then a payment is made\n",
      6,
    ],
    ["Feature: Payments\n  @fast\n  Background:\n    Given a customer\n", 3],
    [
      'Feature: Payments\n  Scenario: Pays\n    When the customer pays\n      """\n      never closed\n',
      4,
    ],
  ] as const)
    assert.deepEqual(readFeature(PATH, source), {
      parses: false,
      facts: [],
      cdc: [],
      tooManySteps: [],
      unparsed: [
        {
          path: PATH,
          line,
          reason:
            "feature file does not parse, so its scenarios cannot be read",
        },
      ],
    });
});

test("a blank line or comment between scenarios changes no scenario's hash", () => {
  const before = read(PAYMENTS);

  const after = read(
    PAYMENTS.replace(
      "\n  Rule: Refunds",
      "\n\n  # Refunds go back to the card\n  Rule: Refunds",
    ),
  );

  assert.deepEqual(
    after.facts.map((fact) => fact.sourceHash),
    before.facts.map((fact) => fact.sourceHash),
  );
});

test("And, But and * carry the keyword before them across each Background into the scenario, as Cucumber does", () => {
  const { facts } = read(`Feature: Payments
  Background:
    Given a registered customer
    Then the customer is signed in

  Scenario: Pays by card
    And has a saved card
    When the customer pays by card
    Then a PaymentCompleted event is emitted

  Rule: Refunds
    Background:
      And the customer holds a receipt

    Scenario: Refunds the card
      When the customer asks for a refund
      Then a RefundIssued event is emitted
`);

  assert.deepEqual(facts[0]?.assertions, [
    "Then the customer is signed in",
    "And has a saved card",
    "Then a PaymentCompleted event is emitted",
  ]);
  assert.deepEqual(facts[1]?.assertions, [
    "Then the customer is signed in",
    "And the customer holds a receipt",
    "Then a RefundIssued event is emitted",
  ]);
});

test("a scenario with no steps of its own runs no Background, as Cucumber does, so it neither acts nor asserts", () => {
  const { facts } = read(`Feature: Payments
  Background:
    When the customer pays by card
    Then a PaymentCompleted event is emitted

  Scenario: Pays by card later
`);

  assert.deepEqual(
    facts.map(({ steps, interactions, assertions, expectations }) => ({
      steps,
      interactions,
      assertions,
      expectations,
    })),
    [{ steps: [], interactions: [], assertions: [], expectations: [] }],
  );
  assert.deepEqual(
    facts[0]?.orientation.deductions.map((item) => item.principle),
    ["P2", "P3"],
  );
  assert.deepEqual(
    facts[0]?.readability.deductions.map((item) => item.principle),
    ["P7"],
  );
});

test("tags split on @ as Cucumber splits them, so a glued or comma tag still names @cdc", () => {
  for (const tagLine of ["@smoke@cdc", "@a,@cdc", "@cdc #a note", "@a\t@cdc"]) {
    const { facts, cdc } = read(`Feature: Ledger
  ${tagLine}
  Scenario: Writes a ledger row
    When the customer pays by card
    Then the ledger has a row
`);

    assert.deepEqual(facts, [], tagLine);
    assert.deepEqual(
      cdc.map((scenario) => scenario.title),
      ["Writes a ledger row"],
      tagLine,
    );
  }

  assert.deepEqual(
    read(`Feature: Ledger
  @smoke#cdc
  Scenario: Writes a ledger row
    Then the ledger has a row
`).cdc,
    [],
  );
});

test("@cdc scenarios need no name and may share one, since they have no test ID", () => {
  const { facts, unparsed, cdc } = read(`Feature: Ledger
  @cdc
  Scenario:
    Then the ledger has a row

  @cdc
  Scenario: Writes a ledger row
    Then the ledger has a row

  @cdc
  Scenario: Writes a ledger row
    Then the ledger has a second row

  @cdc
  Scenario: Writes an audit row
    Then the audit log has a row

  Scenario: Writes an audit row
    When the customer pays by card
    Then the audit log has a row
`);

  assert.deepEqual(facts, []);
  assert.deepEqual(
    cdc.map((scenario) => [scenario.line, scenario.title]),
    [
      [3, ""],
      [7, "Writes a ledger row"],
      [11, "Writes a ledger row"],
    ],
  );
  assert.deepEqual(
    unparsed.map((entry) => [entry.line, entry.reason]),
    [15, 18].map((line) => [
      line,
      "another scenario in this file has the same suite and title, so their test IDs would collide",
    ]),
  );
});

test("a file with Windows line endings or tab indents reads like any other", () => {
  const { facts } = read(
    "Feature: Payments\r\n\tScenario: Pays by card\r\n\t\tWhen the customer pays by card\r\n\t\tThen a PaymentCompleted event is emitted\r\n",
  );

  assert.deepEqual(
    facts.map((fact) => [fact.title, fact.line, fact.source]),
    [
      [
        "Pays by card",
        2,
        "Scenario: Pays by card\n\tWhen the customer pays by card\n\tThen a PaymentCompleted event is emitted",
      ],
    ],
  );
});

test("a long language code is quoted short, so the reason fits the artifact", () => {
  const read = readFeature(PATH, `# language: ${"x".repeat(5_000)}\n`);

  assert.deepEqual(read.unparsed, [
    {
      path: PATH,
      line: 1,
      reason: `feature file is in language "${"x".repeat(32)}…", and capture reads English keywords only, so its scenarios cannot be read`,
    },
  ]);
});

test("lines Gherkin refuses make the whole file unparsed, not silently skipped", () => {
  for (const [source, line] of [
    ["A line of text\nFeature: Payments\n", 1],
    [
      "Feature: Payments\n  Scenario: Pays\n    When the customer pays\n    then a payment is made\n",
      4,
    ],
    [
      "Feature: Payments\n  Scenario: Pays\n    When the customer pays\n  Background:\n    Given a customer\n",
      4,
    ],
    [
      "Feature: Payments\n  Background:\n    Given a customer\n  Background:\n    Given a card\n",
      4,
    ],
    [
      "Feature: Payments\n  Scenario: Pays\n    When the customer pays\n    @cdc\n    Then a payment is made\n",
      5,
    ],
    ["Feature: Payments\n  @fast lane\n  Scenario: Pays\n", 2],
    [
      'Feature: Payments\n  Scenario: Pays\n    When the customer pays\n      """\n      card\n      """\n      """\n      cash\n      """\n',
      7,
    ],
  ] as const)
    assert.deepEqual(
      readFeature(PATH, source).unparsed,
      [
        {
          path: PATH,
          line,
          reason:
            "feature file does not parse, so its scenarios cannot be read",
        },
      ],
      source,
    );
});

// Cucumber refuses a table whose rows hold different numbers of cells, so
// such a file never loads and none of its scenarios run.
test("a data table or Examples table with uneven rows makes the whole file unparsed", () => {
  for (const [source, line] of [
    [
      `Feature: Payments
  Scenario Outline: Pays by <method>
    When the customer pays by <method>
    Then the receipt is visible
    Examples:
      | method | amount |
      | card |
`,
      7,
    ],
    [
      `Feature: Payments
  Scenario Outline: Pays by <method>
    When the customer pays by <method>
    Then the receipt is visible
    Examples:
      | method |
      | card   |
      | cash   | 5 |
`,
      8,
    ],
    [
      `Feature: Payments
  Scenario: Pays by card
    When the customer pays by card
      | field  | value |
      | amount |
    Then the receipt is visible
`,
      5,
    ],
  ] as const)
    assert.deepEqual(
      readFeature(PATH, source),
      {
        parses: false,
        facts: [],
        unparsed: [
          {
            path: PATH,
            line,
            reason:
              "feature file does not parse, so its scenarios cannot be read",
          },
        ],
        cdc: [],
        tooManySteps: [],
      },
      source,
    );
});

test("each table keeps its own width, an escaped pipe is cell text, and text after the last pipe is no cell", () => {
  const { facts, unparsed } = read(`Feature: Payments
  Scenario Outline: Pays by <method>
    When the customer pays by <method>
      | field | value |
      | note  | a \\| b |
      | path  | c:\\\\ |
    Then the receipt shows <amount>
      | field |
      | total | ignored text
    Examples: one
      | method | amount |
      | card   | 5      |
    Examples: two
      | method |
      | cash   |
`);

  assert.deepEqual(
    facts.map((fact) => fact.title),
    ["Pays by <method>"],
  );
  assert.deepEqual(unparsed, []);
});

test("descriptions read as Cucumber reads them, over several lines and whatever they start with", () => {
  const { facts } = read(`Feature: Payments
  As a customer
  I want to pay by card

  * so that checkout is quick
  When this line is description, not a step

  Scenario: Pays by card
    The customer has a saved card.
    """
    This is description too, since no step comes before it.
    """
    When the customer pays by card
    Then a PaymentCompleted event is emitted
      | field  |
      | amount |
      """
      {"amount": 5}
      """
`);

  assert.deepEqual(facts[0]?.steps, [
    "When the customer pays by card",
    "Then a PaymentCompleted event is emitted",
  ]);
});

test("a step may carry a doc string and then a table", () => {
  const { facts } = read(`Feature: Payments
  Scenario: Pays by card
    When the customer pays by card
      """
      {"amount": 5}
      """
      | field  |
      | amount |
    Then a PaymentCompleted event is emitted
`);

  assert.deepEqual(facts[0]?.steps, [
    "When the customer pays by card",
    "Then a PaymentCompleted event is emitted",
  ]);
});

test("a language header whose code Cucumber cannot read is a comment", () => {
  assert.deepEqual(
    read(`# language: fr.
Feature: Payments
  Scenario: Pays by card
    When the customer pays by card
    Then a PaymentCompleted event is emitted
`).facts.map((fact) => fact.title),
    ["Pays by card"],
  );
});

test("a step with no text still counts, and asserts no sayable outcome", () => {
  const { facts } = read(`Feature: Payments
  Scenario: Pays by card
    When the customer pays by card
    Then 
`);

  assert.deepEqual(facts[0]?.assertions, ["Then"]);
  assert.deepEqual(facts[0]?.expectations, []);
});

test("tags that no header follows make the file unparsed", () => {
  assert.deepEqual(
    readFeature(
      PATH,
      "Feature: Payments\n  Scenario: Pays by card\n    When the customer pays\n  @cdc\n",
    ).unparsed,
    [
      {
        path: PATH,
        line: 4,
        reason: "feature file does not parse, so its scenarios cannot be read",
      },
    ],
  );
});

test("a file whose Background repeats into steps far larger than the file is refused whole and named", () => {
  const step = `    Given ${"a long precondition ".repeat(200)}\n`;

  const scenarios = Array.from(
    { length: 400 },
    (_, n) =>
      `  Scenario: Pays order ${n}\n    When the customer pays\n    Then a PaymentCompleted event is emitted\n`,
  ).join("");

  const source = `Feature: Payments\n  Background:\n${step.repeat(40)}\n${scenarios}`;

  const read = readFeature(PATH, source);

  assert.equal(read.parses, false);
  assert.deepEqual(read.facts, []);
  assert.deepEqual(read.unparsed, [
    {
      path: PATH,
      line: 1,
      reason:
        "feature file repeats its Background under so many scenarios that its steps would be more than 16 times its size, so capture does not read it",
    },
  ]);

  // An ordinary Background under many short scenarios is read.
  const ordinary = `Feature: Payments\n  Background:\n    Given a registered customer\n    And a saved card\n\n${scenarios}`;
  assert.equal(readFeature(PATH, ordinary).facts.length, 400);
});

test("two scenarios whose suite and title join to the same test ID clash, even across a Rule", () => {
  const read = readFeature(
    PATH,
    "Feature: A\n  Scenario: B\0C\n    Then one\n  Rule: B\n    Scenario: C\n      Then two\n",
  );

  assert.deepEqual(read.facts, []);
  assert.deepEqual(
    read.unparsed.map((entry) => entry.line),
    [2, 5],
  );
});

test("only a scenario's own key tag enters its fact", () => {
  const { facts } = read(PAYMENTS);
  assert.equal(facts[0]?.keyTag, "pays-by-card");

  for (const fact of facts.slice(1)) {
    assert.equal("keyTag" in fact, false);
    assert.equal("keyTagIgnored" in fact, false);
  }

  const inherited = read(
    PAYMENTS.replace("  Rule: Refunds", "  @key:refunds\n  Rule: Refunds"),
  );

  assert.equal("keyTag" in inherited.facts[1]!, false);
});

test("a scenario key tag keeps its case", () => {
  const { facts } = read(
    PAYMENTS.replace("@key:pays-by-card", "@key:Pays-By-Card"),
  );

  assert.equal(facts[0]?.keyTag, "Pays-By-Card");
  assert.equal("keyTagIgnored" in facts[0]!, false);
});

for (const value of ["pays!card", "", `${"a".repeat(40)}!`]) {
  test(`a bad scenario key is ignored: ${value || "empty"}`, () => {
    const { facts } = read(
      PAYMENTS.replace("@key:pays-by-card", `@key:${value}`),
    );

    assert.equal("keyTag" in facts[0]!, false);
    const shown = value.length > 32 ? `${value.slice(0, 32)}…` : value;
    assert.equal(
      facts[0]?.keyTagIgnored,
      `has the tag @key:${shown}, which is not a plain key (letters, digits, dot, dash, underscore), so it counts as having none`,
    );
  });
}

for (const tags of ["@key:a @key:b", "@key:a @key:a"]) {
  test(`multiple scenario key tags count as none: ${tags}`, () => {
    const { facts } = read(PAYMENTS.replace("@key:pays-by-card", tags));
    assert.equal("keyTag" in facts[0]!, false);
    assert.equal(
      facts[0]?.keyTagIgnored,
      "has more than one @key: tag, so it counts as having none",
    );
  });
}

test("a scenario without key tags has neither key field", () => {
  const { facts } = read(PAYMENTS.replaceAll(/@key:[\w-]+/g, ""));

  for (const fact of facts) {
    assert.equal("keyTag" in fact, false);
    assert.equal("keyTagIgnored" in fact, false);
  }
});

for (const [title, expected] of [
  ["Pays by card", "pays-by-card"],
  ["Refunds <amount>", "refunds-amount"],
  [
    "A customer pays by card and receives a receipt for their purchase today",
    "a-customer-pays-by-card-and-receives-a-receipt-for-their",
  ],
  ["a".repeat(61), "a".repeat(60)],
  ["!!!", undefined],
]) {
  test(`the title ${title} proposes ${expected ?? "no key"}`, () => {
    const fact = read(`Feature: Payments\n  Scenario: ${title}\n`).facts[0]!;
    assert.equal(fact.proposedKey, expected);

    if (expected) assert.ok(expected.length <= 60);
    else assert.equal("proposedKey" in fact, false);
  });
}

test("a valid key tag leaves no title proposal", () => {
  const fact = read(PAYMENTS).facts[0]!;
  assert.equal("proposedKey" in fact, false);
});

test("proposed wording joins Backgrounds before the scenario and keeps the Feature name", () => {
  const fact = read(`Feature: Payments
  Background:
    Given a registered customer
  Rule: Refunds
    Background:
      Given a settled payment
    Scenario: Refunds an order
      Given the order is open
      When a refund is requested
      Then a refund is issued
`).facts[0]!;

  assert.deepEqual(fact.wording, {
    feature: "Payments",
    given: "a registered customer and a settled payment and the order is open",
    when: "a refund is requested",
    then: ["a refund is issued"],
  });
});

test("And, But and star inherit their kind, with a first star as Given", () => {
  const fact = read(`Feature: Payments
  Scenario: Pays
    * an order exists
    When the customer pays
    And confirms
    But retries
    Then payment completes
    * a receipt appears
`).facts[0]!;

  assert.deepEqual(fact.wording, {
    feature: "Payments",
    given: "an order exists",
    when: "the customer pays and confirms and retries",
    then: ["payment completes", "a receipt appears"],
  });
});

test("incomplete scenarios leave proposed wording absent", () => {
  for (const source of [
    "Feature: Payments\n  Background:\n    Given a customer\n  Scenario: Empty",
    "Feature: Payments\n  Scenario: Pays\n    When paying\n    Then paid",
    "Feature: Payments\n  Scenario: Pays\n    Given an order\n    When paying",
    "Feature:\n  Scenario: Pays\n    Given an order\n    When paying\n    Then paid",
  ])
    assert.equal(read(source).facts[0]!.wording, undefined);
});

test("proposed wording keeps placeholders and leaves out tables and doc strings", () => {
  const fact = read(`Feature: Payments
  Scenario Outline: Refunds <amount>
    Given a payment of <amount>
      | amount |
      | 5      |
    When requesting <amount>
      """
      extra words
      """
    Then refunded <amount>
    Examples:
      | amount |
      | 5      |
`).facts[0]!;

  assert.deepEqual(fact.wording, {
    feature: "Payments",
    given: "a payment of <amount>",
    when: "requesting <amount>",
    then: ["refunded <amount>"],
  });
});

test("wording beyond the artifact text cap falls back to derived wording", () => {
  const longSteps = Array.from({ length: 60 }, () => "And " + "x".repeat(70));

  for (const [feature, given, when] of [
    ["Payments", ["Given an order", ...longSteps].join("\n"), "When paying"],
    ["Payments", "Given an order", ["When paying", ...longSteps].join("\n")],
    ["x".repeat(MAX_TEXT + 1), "Given an order", "When paying"],
  ]) {
    const fact = read(`Feature: ${feature}
Scenario: Pays
${given}
${when}
Then paid`).facts[0]!;

    assert.equal(fact.wording, undefined);
  }

  const fact = read(`Feature: ${"x".repeat(MAX_TEXT)}
Scenario: Pays
Given ${"x".repeat(MAX_TEXT)}
When ${"x".repeat(MAX_TEXT)}
Then paid`).facts[0]!;

  assert.equal(fact.wording?.given.length, MAX_TEXT);
  assert.equal(fact.wording?.when.length, MAX_TEXT);
  assert.equal(fact.wording?.feature.length, MAX_TEXT);
});

test("empty Given, When or Then text leaves wording absent and capture valid", () => {
  for (const keyword of ["Given", "When", "Then"]) {
    const facts = read(
      `Feature: Pay\nScenario: Pays\n${keyword} \nGiven an order\nWhen paying\nThen paid`,
    ).facts;

    assert.equal(facts[0]!.wording, undefined);
    assert.equal(
      parseCaptureArtifact({
        schemaVersion: 1,
        base: { ref: "main", tests: [] },
        head: { ref: "HEAD", tests: facts },
        testChanges: [],
        prBody: "",
        diffs: [],
      }).head.tests.length,
      1,
    );
  }
});

test("edge tags inherit from Feature and Rule in a fixed order", () => {
  const steps = "\nWhen paying\nThen paid\n";

  const facts = read(
    `@events\nFeature: Pay\nScenario: First${steps}@http\nRule: Cards\nScenario: Second${steps}`,
  ).facts;

  assert.deepEqual(
    facts.map((fact) => fact.edges),
    [["Event"], ["Event", "API"]],
  );

  for (const tags of ["@events @http", "@http @events"]) {
    assert.deepEqual(
      read(`${tags}\nFeature: Pay\nScenario: Pays${steps}`).facts[0]!.edges,
      ["Event", "API"],
    );
  }

  const plain = `Feature: Pay\nScenario: Pays${steps}`;
  assert.equal("edges" in read(plain).facts[0]!, false);
  assert.notEqual(
    read(plain).facts[0]!.sourceHash,
    read(plain.replace("Scenario:", "@events\nScenario:")).facts[0]!.sourceHash,
  );
  assert.equal(
    "edges" in
      read(
        `Feature: Pay\nScenario Outline: Pays${steps}@events @http\nExamples:\n| amount |\n| 1 |`,
      ).facts[0]!,
    false,
  );
  const cdc = read(`@cdc @events\n${plain}`);
  assert.equal(cdc.facts.length, 0);
  assert.equal(cdc.cdc.length, 1);
  assert.deepEqual(
    read(
      `Feature: Pay\nScenario: First${steps}@http\nRule: Cards\nScenario: Second${steps}`,
    ).facts.map((fact) => fact.edges),
    [undefined, ["API"]],
  );
});
