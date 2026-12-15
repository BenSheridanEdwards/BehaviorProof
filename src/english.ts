// Shared English helpers so policy, report, and inventory phrase behaviour
// statements identically.

import type { UnconfiguredImport, ReportBehaviour } from "./types.js";

// A quoted text that ends its own sentence already carries the stop, so the
// statement adds none after the closing quote.
const QUOTE_ENDS_SENTENCE = /[.!?]["”'’]$/;

export function statement(given: string, when: string, then: string[]): string {
  const text = `Given ${given}, when ${when}, then ${then.join(" and ")}`;

  return QUOTE_ENDS_SENTENCE.test(text) ? text : `${text}.`;
}

// The Then for a test whose outcomes capture cannot describe: it asserts
// nothing, asserts with node:assert, or asserts what capture cannot put in
// English. It never says the test's assertions pass.
export const UNDESCRIBED_OUTCOME =
  "capture cannot describe an asserted outcome";

// Deterministic filler ("Given the test preconditions are satisfied…") is
// honest but wordy; compress it rather than presenting it as product wording.
// Quote the title so its own words are not read as the outcome.
const FILLER_GIVEN = "Given the test preconditions are satisfied, when ";
const FILLER_THEN = `, then ${UNDESCRIBED_OUTCOME}.`;

export function plain(statementText: string): string {
  return statementText.startsWith(FILLER_GIVEN) &&
    statementText.endsWith(FILLER_THEN)
    ? `When “${statementText.slice(FILLER_GIVEN.length, -FILLER_THEN.length)}”, ${UNDESCRIBED_OUTCOME}.`
    : statementText;
}

export function number(value: number): string {
  return value.toLocaleString("en-GB");
}

export function count(
  value: number,
  noun: string,
  plural = `${noun}s`,
): string {
  return `${value} ${value === 1 ? noun : plural}`;
}

export function unconfiguredImportNote(imports: UnconfiguredImport[]): string {
  return imports
    .map(({ library, files }) => {
      const pronoun = files === 1 ? "it" : "them";

      return `${count(files, "test file")} ${files === 1 ? "imports" : "import"} \`${library}\`, which \`playwrightImports\` does not list, so capture read no tests from ${pronoun}. Add \`${library}\` to \`playwrightImports\` in \`.behaviorproof/config.json\` to read ${pronoun}.`;
    })
    .join("\n\n");
}

// One spelling for comparing two statements that should mean the same thing.
export function canonical(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export const duplicateBehaviourKeys = (list: ReportBehaviour[]) => {
  const seen = new Set<string>();
  const repeated = new Set<string>();

  for (const { key } of list)
    if (seen.has(key)) repeated.add(key);
    else seen.add(key);

  return [...repeated];
};

export function duplicateKeyReason(
  key: string,
  behaviours: ReportBehaviour[],
): string {
  const tests = behaviours
    .filter((behaviour) => behaviour.key === key)
    .flatMap((behaviour) => behaviour.testEvidence);

  const names = tests.map((fact) => {
    const method = /def (\w+)/.exec(fact.source ?? "")?.[1];

    return `"${fact.title}"${method ? ` (${method})` : ""} at ${fact.path}:${fact.line}`;
  });

  return `Duplicate behaviour key ${key} belongs to tests ${names.join(" and ")}. Give these tests distinct titles, then regenerate the report before accepting the catalogue.`;
}

export function byCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
