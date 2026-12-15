import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { test } from "vitest";
import { marked } from "marked";
import { REACH_SETUP_SENTENCE } from "../src/markdown.js";
import { assessmentRecord } from "./assessment-record-case.js";

const expectedSection = `### 🧭 Assessment — 2

Assessment, not proof. openai gpt-5.4 read the diff and the PR description. It never changes the status.

- not sure · 65% · “Payment is confirmed.” — The payment service could not be seen. \`pay.ts:1\`
- no · 90% · The description does not say this change. — Payment now completes. \`pay.ts:1\`

1 finding dropped because its citation did not resolve.`;

test("assessment follows proof, precedes details and leaves the summary and off record alone", (t) => {
  const { on, off, section } = assessmentRecord(t);
  assert.equal(section, expectedSection);
  assert.match(off, /^\*\*Behaviour change is not established.*$/m);
  assert.equal(
    createHash("sha256").update(off).digest("hex"),
    "5c3616609b5254903fdacf201ea20cd855750866e1e7ecf56fbc868c509be31a",
  );
  assert.ok(
    on.indexOf("### ✅ New behaviours proven by E2E") <
      on.indexOf("### 🧭 Assessment"),
  );
  assert.ok(on.indexOf("### 🧭 Assessment") < on.indexOf("<details>"));
  assert.equal(
    on.match(/^\*\*Behaviour change is not established.*$/m)?.[0],
    off.match(/^\*\*Behaviour change is not established.*$/m)?.[0],
  );
});

test("Anthropic chosen for the assessment names its own default model", (t) => {
  assert.match(
    assessmentRecord(t, { provider: "anthropic" }).section,
    /Assessment, not proof\. anthropic claude-opus-5-5 read the diff/,
  );
});

test("the one-line record keeps findings only in assessment.json", (t) => {
  const { on, off, assessment } = assessmentRecord(t, { empty: true });
  assert.equal(on, off);
  assert.equal(
    on.replace(/<!--.*?-->\n/g, ""),
    `Production code changed; no E2E proof changed. \`pay.ts\`.\n${REACH_SETUP_SENTENCE}\n`,
  );
  assert.equal(assessment.findings.length, 2);
});

test("assessment quotes render Markdown and mentions inert", (t) => {
  const { section } = assessmentRecord(t, {
    quote: "## Heading @someone [x](http://e)",
  });

  assert.ok(
    section.includes("“## Heading @\u200bsomeone \\[x\\](http\\://e)”"),
  );
  assert.ok(
    section.includes("— ## Heading @\u200bsomeone \\[x\\](http\\://e)"),
  );
});

for (const state of ["not run", "unavailable"])
  test(`assessment explains ${state} without findings`, (t) => {
    const { section, assessment } = assessmentRecord(t, { state });
    assert.equal(assessment.state, state);
    assert.equal(
      section,
      `### 🧭 Assessment\n\nAssessment, not proof. openai gpt-5.4 read the diff and the PR description. It never changes the status.\n\n${state}: ${assessment.reason}.`,
    );
    assert.doesNotMatch(section, /^- /m);
  });

test("assessment keeps backticked links and HTML inert", (t) => {
  const { section } = assessmentRecord(t, {
    quote:
      "`[approve](https://example.invalid)` `<img src=x onerror=alert(1)>` www.example.invalid 2www.example.org ftp://example.invalid ~~strike~~ See #551, GH-551 and 4eb111d6",
  });

  const html = marked.parse(section, { async: false });

  assert.doesNotMatch(html, /<a\b|<img\b|<script\b|<del\b/i);
  assert.doesNotMatch(section, /#551/);
  assert.doesNotMatch(section, /GH-551|4eb111d6/);
  assert.match(html, /&lt;img/);
  assert.ok(section.includes("\\[approve\\]"));
});
