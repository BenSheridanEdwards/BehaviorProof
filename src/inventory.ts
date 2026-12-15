import { byCodeUnit } from "./english.js";
import { actionStatement, englishFromFact } from "./deterministic-reviewer.js";
import { count, plain, statement, unconfiguredImportNote } from "./english.js";
import {
  inlineCode,
  markdownText,
  markdownTextWithCode,
  statementLine,
  testLanguage,
} from "./markdown.js";
import type { CatalogueEntry, Deduction, SuiteRef, TestFact } from "./types.js";

const FLAG_THRESHOLD = 70;

function mean(values: number[]): number {
  if (!values.length) return 100;

  return Math.round(
    values.reduce((sum, value) => sum + value, 0) / values.length,
  );
}

function principleOf(deduction: Deduction): string {
  return deduction.principle ?? "P?";
}

function principles(fact: TestFact): string[] {
  return [
    ...new Set(
      [...fact.readability.deductions, ...fact.orientation.deductions].map(
        principleOf,
      ),
    ),
  ].sort();
}

type EnglishForResult = { statement: string; accepted?: string };

function englishFor(
  fact: TestFact,
  entryByTestId: Map<string, CatalogueEntry>,
): EnglishForResult {
  const entry = entryByTestId.get(fact.id);

  if (entry)
    return {
      statement: statement(entry.given, entry.when, entry.then),
      accepted: entry.key,
    };
  const english = englishFromFact(fact);
  const derived = statement(english.given, english.when, english.then);

  return { statement: actionStatement(fact, derived) ?? plain(derived) };
}

function renderTest(
  fact: TestFact,
  entryByTestId: Map<string, CatalogueEntry>,
  options: { showPath: boolean; showSource: boolean },
): string {
  const english = englishFor(fact, entryByTestId);
  const breached = principles(fact);

  const where = options.showPath
    ? `\`${inlineCode(fact.path)}:${fact.line}\``
    : `line ${fact.line}`;

  // A test that does not run is not graded, so its entry shows no grade and
  // no principle claim.
  const graded = !fact.skipped;

  const meta = [
    where,
    ...(fact.skipped
      ? [`**does not run** (${markdownText(fact.skipped, 80)})`]
      : []),
    ...(fact.skipUnknown
      ? [`**may not run** (${markdownText(fact.skipUnknown, 80)})`]
      : []),
    ...(graded
      ? [
          `readability ${fact.readability.score}`,
          `orientation ${fact.orientation.score}`,
        ]
      : []),
    english.accepted
      ? `accepted as \`${inlineCode(english.accepted)}\``
      : "wording derived from the test",
    ...(graded
      ? [breached.length ? `⚠ ${breached.join(", ")}` : "✓ all principles"]
      : []),
  ].join(" · ");

  const deductions = (
    graded
      ? [...fact.readability.deductions, ...fact.orientation.deductions]
      : []
  ).map(
    (deduction) =>
      `  - ${principleOf(deduction)}: ${markdownText(deduction.reason, 160)} (−${deduction.points})`,
  );

  const source =
    options.showSource && fact.source
      ? [
          "",
          "  <details><summary>Show test</summary>",
          "",
          `  \`\`\`\`${testLanguage(fact.path)}`,
          ...fact.source
            .replace(/````+/g, "```")
            .split("\n")
            .map((line) => `  ${line}`),
          "  ````",
          "",
          "  </details>",
        ]
      : [];

  return [
    `- **${markdownText(fact.title, 140)}** · ${meta}`,
    `  ${/\.(?:py|swift)$/i.test(fact.path) ? statementLine(english.statement, fact.path) : markdownTextWithCode(english.statement, 400)}`,
    ...deductions,
    ...source,
  ].join("\n");
}

function principleTally(tests: TestFact[]): string {
  const tally = new Map<string, number>();

  for (const fact of tests)
    for (const deduction of [
      ...fact.readability.deductions,
      ...fact.orientation.deductions,
    ])
      tally.set(
        principleOf(deduction),
        (tally.get(principleOf(deduction)) ?? 0) + 1,
      );

  if (!tally.size) return "No principle is breached anywhere in the suite.";

  return `Principle breaches: ${[...tally.entries()]
    .sort(([a], [b]) => byCodeUnit(a, b))
    .map(([principle, times]) => `${principle} ×${times}`)
    .join(" · ")} — see \`docs/PRINCIPLES.md\`.`;
}

// The showcase: every captured E2E test, in English, with its grades and the
// principles it breaches. Files are listed alphabetically and tests in source
// order so the document is stable across runs and readable as an index.
// Each test's source appears once, under its file, so the summary sections do
// not repeat the suite.
export function renderInventory(captured: SuiteRef): string {
  const heading = `# E2E behaviour inventory — \`${inlineCode(captured.ref)}\``;

  const hint = captured.unconfiguredImports?.length
    ? `\n${unconfiguredImportNote(captured.unconfiguredImports)}\n`
    : "";

  // A changed test file with no tests is a fact about the diff, and the suite
  // capture never names one, so the inventory leaves it out. One that
  // does not parse the suite capture names too, so it stays.
  const unparsed = (captured.unparsed ?? []).filter(
    (entry) => !entry.changed || entry.inSuite,
  );

  const unread = unparsed.length
    ? `\n## Unread entries — ${unparsed.length}\n\nThese test entries cannot be read statically, so they are not graded.\n\n${unparsed
        .map(
          (entry) =>
            `- \`${inlineCode(`${entry.path}:${entry.line}`)}\` — ${markdownText(entry.reason)}`,
        )
        .join("\n")}\n`
    : "";

  if (!captured.tests.length) {
    const summary = unparsed.length
      ? `**No E2E tests were captured at this ref** · ${count(unparsed.length, "entry", "entries")} unread`
      : "**No E2E tests were captured at this ref.**";

    return `${heading}\n\n${summary}\n${hint}${unread}`;
  }

  const tests = [...captured.tests].sort(
    (a, b) => byCodeUnit(a.path, b.path) || a.line - b.line,
  );

  const entryByTestId = new Map<string, CatalogueEntry>();

  for (const entry of captured.catalogue ?? [])
    for (const id of entry.testIds) entryByTestId.set(id, entry);
  const files = new Map<string, TestFact[]>();

  for (const fact of tests)
    files.set(fact.path, [...(files.get(fact.path) ?? []), fact]);
  // Grades describe tests that run; skipped tests are counted separately.
  const graded = tests.filter((fact) => !fact.skipped);
  const skipped = tests.filter((fact) => fact.skipped);

  const flagged = graded.filter(
    (fact) =>
      fact.readability.score < FLAG_THRESHOLD ||
      fact.orientation.score < FLAG_THRESHOLD,
  );

  const accepted = tests.filter((fact) => entryByTestId.has(fact.id)).length;

  // A grade is an average over tests that run, so with none it says so
  // instead of claiming 100%.
  const summary = [
    `**${count(tests.length, "E2E test")} across ${count(files.size, "file")}**`,
    ...(graded.length
      ? [
          `${mean(graded.map((fact) => fact.readability.score))}% test readability`,
          `${mean(graded.map((fact) => fact.orientation.score))}% behaviour orientation`,
        ]
      : [`${count(skipped.length, "test")} not running, so none is graded`]),
    `${accepted}/${tests.length} with accepted wording`,
    ...(graded.length
      ? [`${count(flagged.length, "test")} below ${FLAG_THRESHOLD}`]
      : []),
    ...(skipped.length && graded.length
      ? [`${count(skipped.length, "test")} not running`]
      : []),
    ...(unparsed.length
      ? [`${count(unparsed.length, "entry", "entries")} unread`]
      : []),
  ].join(" · ");

  const notRunning = skipped.length
    ? `\n## Does not run — ${skipped.length}\n\nThese tests are captured but never execute, so they prove nothing. Each test's source is shown under its file below.\n\n${skipped
        .map((fact) =>
          renderTest(fact, entryByTestId, {
            showPath: true,
            showSource: false,
          }),
        )
        .join("\n")}\n`
    : "";

  const attention = flagged.length
    ? `\n## Needs attention — ${flagged.length}\n\nTests scoring below ${FLAG_THRESHOLD} on readability or behaviour orientation. Each test's source is shown under its file below.\n\n${[
        ...flagged,
      ]
        .sort(
          (a, b) =>
            Math.min(a.readability.score, a.orientation.score) -
            Math.min(b.readability.score, b.orientation.score),
        )
        .map((fact) =>
          renderTest(fact, entryByTestId, {
            showPath: true,
            showSource: false,
          }),
        )
        .join("\n")}\n`
    : "";

  const byFile = [...files.entries()]
    .map(
      ([path, facts]) =>
        `\n## \`${inlineCode(path)}\` — ${count(facts.length, "test")}\n\n${facts
          .map((fact) =>
            renderTest(fact, entryByTestId, {
              showPath: false,
              showSource: true,
            }),
          )
          .join("\n")}\n`,
    )
    .join("");

  return `${heading}

${summary}
${hint}
${graded.length ? principleTally(graded) : "No test runs, so no principle is graded."}
${notRunning}${attention}${byFile}${unread}
---
_Grades are deterministic. Each deduction names the principle it enforces; see \`docs/PRINCIPLES.md\`._
`;
}
