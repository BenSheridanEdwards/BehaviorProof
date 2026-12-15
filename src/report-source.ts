import { testLanguage } from "./markdown.js";
import { count } from "./english.js";
import type { SuiteSummary } from "./types.js";
import { lineDiff } from "./diff.js";
import { scriptDetails } from "./script-record.js";
import type { ChangeRecord } from "./types.js";

// Four backticks so a test that itself contains a fenced block cannot break
// out of the code block.
const FENCE = "````";

function codeBlock(language: string, code: string, indent: string): string {
  const safe = code.replace(/\r\n/g, "\n").replace(/````+/g, "```");

  return [
    `${indent}${FENCE}${language}`,
    ...safe.split("\n").map((line) => `${indent}${line}`),
    `${indent}${FENCE}`,
  ].join("\n");
}

// The English comes first; the code it came from sits collapsed beneath it,
// as a diff when the test changed, so a reader can check the derivation
// without leaving the comment.
export function renderSource(
  record: ChangeRecord,
  shown: Set<ChangeRecord>,
  indent = "  ",
): string {
  if (record.testKind === "script") {
    if (!shown.has(record)) return "";

    const diff =
      record.contract?.verdict === "code-changed" && record.scriptDiff
        ? `\n${indent}<details><summary>Script code diff (up to 40 lines)</summary>\n\n${codeBlock("diff", record.scriptDiff, indent)}\n\n${indent}</details>\n`
        : "";

    return diff + scriptDetails(record);
  }

  const source = record.source;

  if (!source || !shown.has(record)) return "";
  let summary: string;
  let block: string;

  if (source.base && source.head && source.base !== source.head) {
    summary = "Show test diff";
    block = codeBlock("diff", lineDiff(source.base, source.head), indent);
  } else if (source.head) {
    summary = "Show test";
    block = codeBlock(testLanguage(record.path), source.head, indent);
  } else if (source.base) {
    summary = "Show deleted test";
    block = codeBlock(testLanguage(record.path), source.base, indent);
  } else return "";

  return `\n${indent}<details><summary>${summary}</summary>\n\n${block}\n\n${indent}</details>`;
}

// How many entries may carry their test source inline. The source is worth
// its space when it is rare and close to the sentence; thirty blocks in one
// comment bury the record they were meant to support. Everything is always
// in report.json, whatever this budget allows.
const SOURCE_BUDGET = 10;
const FLAG_THRESHOLD = 70;

// When the budget bites, the entries whose code explains something come
// first: a low grade, a broken contract, a test that does not run.
function sourcePriority(record: ChangeRecord): number {
  const flagged =
    (record.readability && record.readability.score < FLAG_THRESHOLD) ||
    (record.orientation && record.orientation.score < FLAG_THRESHOLD);

  if (flagged) return 0;

  if (record.contract?.breaksContract) return 1;

  if (record.skipped) return 2;

  return 3;
}

export function budgetedSource(records: ChangeRecord[]): Set<ChangeRecord> {
  const withSource = records.filter(
    (record) => record.source || record.testKind === "script",
  );

  if (withSource.length <= SOURCE_BUDGET) return new Set(withSource);

  const files = [...new Set(withSource.map((record) => record.path))];

  const grade = (record: ChangeRecord) =>
    Math.min(
      record.readability?.score ?? 100,
      record.orientation?.score ?? 100,
    );

  const ordered: ChangeRecord[] = [];

  for (const priority of [0, 1, 2, 3]) {
    const queues = files.map((file) =>
      withSource
        .filter(
          (record) =>
            record.path === file && sourcePriority(record) === priority,
        )
        .sort((a, b) => grade(a) - grade(b) || (a.line ?? 0) - (b.line ?? 0)),
    );

    while (queues.some((queue) => queue.length)) {
      for (const queue of queues) {
        const record = queue.shift();

        if (record) ordered.push(record);
      }
    }
  }

  return new Set(ordered.slice(0, SOURCE_BUDGET));
}

export function suiteGrades(suite: SuiteSummary | undefined): string {
  // A grade is an average over tests that run, so with none it says so
  // instead of claiming 100%.
  return !suite
    ? ""
    : !suite.tests
      ? "no E2E tests were captured"
      : suite.skipped === suite.tests
        ? `${count(suite.tests, "test")} · ${suite.skipped} not running, so none is graded`
        : `${count(suite.tests, "test")}${suite.skipped ? ` · ${suite.skipped} not running` : ""}`;
}

export function heldBackNote(
  records: ChangeRecord[],
  shown: Set<ChangeRecord>,
): string {
  const held = records.filter(
    (record) =>
      (record.source || record.testKind === "script") && !shown.has(record),
  ).length;

  return held
    ? `\n_Test source is held back for ${held} of these entries to keep this comment short. Every block is in \`report.json\`._\n`
    : "";
}
