import assert from "node:assert/strict";
import { test } from "vitest";
import {
  isOneLineRecord,
  markdownText,
  markdownTextWithCode,
  oneLineText,
  truncateMarkdown,
} from "../src/markdown.js";

test("the comment-only sentence needs a flag for every production path", () => {
  const sentence =
    "Only comments or whitespace changed in production code; no E2E proof changed.";

  const change = {
    path: "src/a.ts",
    status: "modified" as const,
    commentOnly: true as const,
  };

  assert.equal(
    oneLineText([change.path], [change]),
    `${sentence} \`src/a.ts\`.`,
  );
  assert.equal(isOneLineRecord(sentence), true);
  assert.equal(isOneLineRecord(`${sentence} \`src/a.ts\`.`), true);
  assert.equal(isOneLineRecord(`${sentence}\nExtra content.`), false);
  assert.equal(
    isOneLineRecord(
      `${sentence} \`src/a.ts\`.\nChanged: docs, 1 file (\`README.md\`).`,
    ),
    true,
  );
  assert.equal(
    isOneLineRecord(`${sentence}\nChanged: docs.\nExtra content.`),
    false,
  );
  assert.equal(
    oneLineText([change.path, "src/b.ts"], [change]),
    "Production code changed; no E2E proof changed. `src/a.ts`, `src/b.ts`.",
  );
  assert.equal(oneLineText([], [change]), "No production code or E2E changes.");
});

test("a long line is cut at the last space before the limit", () => {
  const limit = 200;
  const result = truncateMarkdown("alpha ".repeat(40), limit);

  assert.equal(result, `${"alpha ".repeat(33).trimEnd()}…`);
  assert.ok(result.length <= limit);
});

test("a long word is cut at the limit when no space is nearby", () => {
  const limit = 200;

  const result = truncateMarkdown(
    `${"x".repeat(100)} ${"y".repeat(150)}`,
    limit,
  );

  assert.equal(result, `${"x".repeat(100)} ${"y".repeat(98)}…`);
  assert.ok(result.length <= limit);
});

test("a cut that lands on a space keeps the whole word", () => {
  const limit = 198;
  const result = truncateMarkdown("alpha ".repeat(40), limit);

  assert.equal(result, `${"alpha ".repeat(33).trimEnd()}…`);
  assert.ok(result.length <= limit);
});

test("a cut does not back up to a space inside a closed code span", () => {
  const limit = 200;

  const result = truncateMarkdown(
    `${"x".repeat(180)} \`a b\`${"y".repeat(100)}`,
    limit,
  );

  assert.equal(result, `${"x".repeat(180)} \`a b\`${"y".repeat(13)}…`);
  assert.ok(result.length <= limit);
});

test("a short line is returned unchanged", () => {
  assert.equal(truncateMarkdown("short words", 200), "short words");
});

test("markdownText leaves code spans unescaped and escapes the text around them", () => {
  const title = "rejects a missing `user_id` and renders `<Foo>`";
  assert.equal(markdownText(title), title);
  assert.equal(markdownText("a_b `c_d` <e>"), "a\\_b `c_d` \\<e\\>");
  const syntax = "\\ * _ [ ] < > |";
  assert.equal(markdownText(syntax), "\\\\ \\* \\_ \\[ \\] \\< \\> \\|");
  assert.equal(markdownText("``a`_b|<c>``"), "``a`_b|<c>``");
});

test("markdownText escapes stray backticks and keeps complete spans", () => {
  assert.equal(
    markdownText("it's `open <x> a_b"),
    "it's \\`open \\<x\\> a\\_b",
  );
  assert.equal(
    markdownText("`a_b` then `open <x>"),
    "`a_b` then \\`open \\<x\\>",
  );
});

test("markdownText keeps one line and its cut", () => {
  assert.equal(markdownText("  a_b\n `c_d`\t <e>  "), "a\\_b `c_d` \\<e\\>");
  assert.equal(markdownText("a_b `c_d` tail", 8), "a\\_b `c…`");
  assert.equal(markdownText("a_b plain tail", 8), "a\\_b…");
});

test("a cut keeps complete spans before it and closes the span it splits", () => {
  const text = "`user_id` then `second_value`";
  const expected = "`user_id` then `second…`";

  assert.equal(markdownText(text, 24), expected);
  assert.equal(markdownTextWithCode(text, 24), expected);
});

test("an escaped backtick before a code span stays literal", () => {
  const title = "prints \\` before `user_id`";

  assert.equal(markdownText(title), title);
});

test("a code span can start directly after an escaped backtick", () => {
  const title = "prints \\``user_id` followed by `end_id`";

  assert.equal(markdownText(title), title);
});

test("a long title keeps a code span that ends well before the cut", () => {
  const title = `\`user_id\` ${"is required on every request ".repeat(6)}`;
  const shown = markdownText(title, 140);

  assert.ok(shown.startsWith("`user_id` is required"), shown);
  assert.ok(shown.endsWith("…"), shown);
});

test("a cut cannot pair a stray backtick into a code span", () => {
  const title = `${"x".repeat(134)}\`a_b\`\` remains literal`;

  assert.equal(
    markdownText(title, 141),
    `${"x".repeat(134)}\\\`a\\_b\\\`\\\`…`,
  );
});

test("a cut keeps a private-use character the title already holds", () => {
  const title = `${"x".repeat(130)} \uE000 tail words`;

  assert.equal(markdownText(title, 140), `${"x".repeat(130)} \uE000 tail…`);
});

test("a backslash pair before a stray backtick reads the same cut or not", () => {
  const title = "prints \\\\` here";
  const long = `${title} ${"word ".repeat(40)}`;

  assert.ok(markdownText(long, 60).startsWith(markdownText(title)));
});

test("a title holding every private-use character is cut as prose", () => {
  let marks = "";

  for (let code = 0xe000; code <= 0xf8ff; code++)
    marks += String.fromCharCode(code);

  const title = `${"x".repeat(134)}\`a_b\` ${marks}`;

  assert.ok(markdownText(title, 141).includes("\\`a\\_b\\`"));
});
