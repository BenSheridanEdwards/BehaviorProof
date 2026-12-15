import assert from "node:assert/strict";
import { test } from "vitest";

import {
  declaresNoBehaviourChange,
  parseBehaviourDeclarations,
  parseE2ESupportChanges,
  unreadBehaviourLines,
} from "../src/pr-body.js";

const labelledBody = `
## Behaviour changes

<!--
One line per change: Given ..., when ..., then ...
Write \`None\` when nothing changes.
-->

- Behaviour change: Given a basket with one item, when the shopper pays, then a receipt is shown.
- **Change:** Given a lapsed card, when the shopper pays, then the payment is refused and a retry is offered.
- Behaviour change: Retries now back off before the second attempt.
- Behaviour change:

## Notes
Nothing else.
`;

test("reads explicit Given/When/Then declarations from the PR body", () => {
  const body = `
## What changed?
Reconnect handling changed.

## Behaviour changes

- Given a listener loses connectivity, when connectivity returns, then later transcript content becomes visible.
- Given an expired session, when a user taps Join, then entry is refused and the reason is shown.

## Verification Summary
Tests pass.
  `;

  assert.deepEqual(parseBehaviourDeclarations(body), [
    {
      given: "a listener loses connectivity",
      when: "connectivity returns",
      then: ["later transcript content becomes visible"],
    },
    {
      given: "an expired session",
      when: "a user taps Join",
      then: ["entry is refused", "the reason is shown"],
    },
  ]);
});

test("reads a Given/When/Then line that a template label precedes", () => {
  assert.deepEqual(parseBehaviourDeclarations(labelledBody), [
    {
      given: "a basket with one item",
      when: "the shopper pays",
      then: ["a receipt is shown"],
    },
    {
      given: "a lapsed card",
      when: "the shopper pays",
      then: ["the payment is refused", "a retry is offered"],
    },
  ]);
});

test("lists Behaviour changes lines that are not Given/When/Then", () => {
  assert.deepEqual(unreadBehaviourLines(labelledBody), [
    "Behaviour change: Retries now back off before the second attempt.",
  ]);
});

test("lists nothing for None, a blank template line, or a body that parses", () => {
  for (const content of [
    "None",
    "None.",
    "nOnE!",
    "None;",
    "None:",
    "None—",
    "None–",
    "- Behaviour change:",
    "- Behaviour change: None",
    "- **Change:** None.",
    `- Given a listener loses connectivity, when connectivity returns, then later transcript content becomes visible.
- Given an expired session, when a user taps Join, then entry is refused and the reason is shown.`,
  ]) {
    assert.deepEqual(
      unreadBehaviourLines(`## Behaviour changes\n\n${content}`),
      [],
      content,
    );
  }
});

test("reads None with a reason as no behaviour declarations or unread lines", () => {
  for (const content of [
    "- None. Only the lint gates changed.",
    "None. CODEOWNERS only requests reviews; it blocks merges once checks pass.",
    "- None: docs only",
    "* nOnE! Docs only.",
    "None; docs only.",
    "None—docs only.",
    "None–docs only.",
    "- Behaviour change: None. Only the lint gates changed.",
    "- **Change:** None: docs only",
  ]) {
    const body = `## Behaviour changes\n\n${content}`;
    assert.deepEqual(parseBehaviourDeclarations(body), [], content);
    assert.deepEqual(unreadBehaviourLines(body), [], content);
  }
});

test.each([
  "None — docs only",
  "None – docs only",
  "None - docs only",
  "None -",
  "None --",
  "None -- docs only",
  "- None - docs only",
  "- None -",
  "Behaviour change: None -",
])("reads None with a spaced dash as no behaviour change: %s", (line) => {
  const body = `## Behaviour changes\n\n${line}`;
  assert.deepEqual(parseBehaviourDeclarations(body), []);
  assert.deepEqual(unreadBehaviourLines(body), []);
});

test.each([
  "Behaviour change: none in SampleApp.",
  "none in SampleApp",
  "None in the GitHub action.",
  "No behaviour change.",
  "No behaviour changes",
  "no behavior change: docs only",
  "No behaviour change in OtherApp.",
  "Nothing.",
  "Nothing changes.",
  "Nothing changes — tests only.",
  "No behaviour change in the GitHub action",
  "**Change:** nothing",
])("reads a no behaviour change declaration: %s", (line) => {
  const body = `## Behaviour changes\n\n- ${line}`;
  assert.deepEqual(parseBehaviourDeclarations(body), []);
  assert.deepEqual(unreadBehaviourLines(body), []);
  assert.equal(declaresNoBehaviourChange(body), true);
});

test.each([
  "None in SampleApp, but API requests now return 429.",
  "None in production builds now crash.",
  "Nothing renders when the session expires.",
  "Nothing changes for CLI users; API requests now return 429.",
  "No behaviour change for CLI users.",
  "No behaviour changed hands.",
  "None in checkout; API requests now return 429.",
  "None in SampleApp except toolbar.",
  "No behaviour change in OtherApp except retries.",
  "None in CLI but faster.",
  "Nothing changes in prod — login now needs 2FA",
  "None in the CLI; docs only.",
  "Nothing in checkout persists.",
  "Nothing in the cart.",
])("keeps qualified no-change prose unread: %s", (line) => {
  const body = `## Behaviour changes\n\n- ${line}`;
  assert.deepEqual(unreadBehaviourLines(body), [line]);
  assert.equal(declaresNoBehaviourChange(body), false);
});

test("a no behaviour change declaration needs a line that says so outside comments and beside no Given/When/Then line", () => {
  for (const content of [
    "",
    "- Behaviour change:",
    "<!-- Write None when nothing changes. -->\n<!--\nNone\n-->",
    "- None\n- Given a basket, when the shopper pays, then a receipt is shown.",
  ])
    assert.equal(
      declaresNoBehaviourChange(`## Behaviour changes\n\n${content}`),
      false,
      content,
    );

  assert.equal(declaresNoBehaviourChange("## Summary\n\nNone"), false);
  assert.equal(
    declaresNoBehaviourChange(
      "## Behaviour changes\n\n- Behaviour change: None. Docs only.\n\n## Proof\n\nGiven",
    ),
    true,
  );
});

test.each([
  "None. Given a basket, when the shopper pays, then a receipt is shown.",
  "Behaviour change: None — Given a basket, when the shopper pays, then a receipt is shown.",
])(
  "reads a Given/When/Then after a no-change opener as a declaration: %s",
  (line) => {
    const body = `## Behaviour changes\n\n- ${line}`;
    assert.deepEqual(parseBehaviourDeclarations(body), [
      {
        given: "a basket",
        when: "the shopper pays",
        then: ["a receipt is shown"],
      },
    ]);
    assert.deepEqual(unreadBehaviourLines(body), []);
    assert.equal(declaresNoBehaviourChange(body), false);
  },
);

test("says no behaviour change only when no other line in the section is left unread", () => {
  const body =
    "## Behaviour changes\n\n- None.\n- Retries now back off before the second attempt.";

  assert.deepEqual(unreadBehaviourLines(body), [
    "Retries now back off before the second attempt.",
  ]);
  assert.equal(declaresNoBehaviourChange(body), false);
});

test.each([
  "None:",
  "Nothing:",
  "No behaviour change:",
  "**No behavior changes:**",
])("ignores a no-change label with nothing after it: %s", (line) => {
  const body = `## Behaviour changes\n\n- ${line}`;
  assert.deepEqual(unreadBehaviourLines(body), []);
  assert.equal(declaresNoBehaviourChange(body), false);
});

test.each([
  "None for users of the action or CLI.",
  "None for CLI users; API requests now return 429.",
  "Behaviour change: None for CLI users; API requests now return 429.",
  "None of the API requests succeed.",
  "None-labelled buttons move.",
  "None -x",
  "None --x",
  "None ---",
])("keeps qualified None prose unread: %s", (line) => {
  const body = `## Behaviour changes\n\n- ${line}`;
  assert.deepEqual(parseBehaviourDeclarations(body), []);
  assert.deepEqual(unreadBehaviourLines(body), [line]);
});

test.each(["None for CLI users", "None"])(
  "reads a declaration labelled %s",
  (label) => {
    const body = `## Behaviour changes\n\n- ${label}: Given an API client, when its token expires, then access is refused.`;
    assert.deepEqual(parseBehaviourDeclarations(body), [
      {
        given: "an API client",
        when: "its token expires",
        then: ["access is refused"],
      },
    ]);
    assert.deepEqual(unreadBehaviourLines(body), []);
  },
);

test("keeps words that start with none as unread behaviour lines", () => {
  const line = "Nonetheless retries now back off.";
  const body = `## Behaviour changes\n\n- ${line}`;
  assert.deepEqual(parseBehaviourDeclarations(body), []);
  assert.deepEqual(unreadBehaviourLines(body), [line]);
});

test("reads Given/When/Then after a None line with a reason", () => {
  const body = `## Behaviour changes
None. Only the lint gates changed.
- Given a basket, when the shopper pays, then a receipt is shown.`;

  assert.deepEqual(parseBehaviourDeclarations(body), [
    {
      given: "a basket",
      when: "the shopper pays",
      then: ["a receipt is shown"],
    },
  ]);
  assert.deepEqual(unreadBehaviourLines(body), []);
});

test("keeps a bare declaration already read inside a comment", () => {
  assert.deepEqual(
    parseBehaviourDeclarations(`## Behaviour changes
<!--
Given a basket, when the shopper pays, then a receipt is shown.
-->`),
    [
      {
        given: "a basket",
        when: "the shopper pays",
        then: ["a receipt is shown"],
      },
    ],
  );
});

test("reads explicit E2E support-file changes separately from behaviours", () => {
  const body = `
## Behaviour changes

None

## E2E support changes

- \`tests/session-fixture.ts\` adds shared Playwright support for session proof.
  `;

  assert.deepEqual(parseE2ESupportChanges(body), [
    "`tests/session-fixture.ts` adds shared Playwright support for session proof.",
  ]);
});

test("stating proof keeps the matching clause as written", () => {
  const parsed = parseBehaviourDeclarations(
    "## Behaviour changes\nGiven a guest, when they join, then access is refused. Proof: manual review.",
  );

  assert.deepEqual(parsed[0]?.then, [
    "access is refused. Proof: manual review",
  ]);
});
