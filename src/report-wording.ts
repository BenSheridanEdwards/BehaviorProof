import { fewerCallsOf } from "./contract.js";
import { inlineCode, markdownText, truncateMarkdown } from "./markdown.js";
import type { BehaviourReport, ChangeRecord, ContractDelta } from "./types.js";

// Capture's own closing clauses, as report.json stores them, and as the
// comment words them. Capture ends the sentence with one of these clauses and
// a fixed ending, after any path it names, so only a clause followed by
// exactly that ending changes and a path is always shown as it is.
const HELPER_CLAUSES: readonly (readonly [string, string])[] = [
  [
    "could not tell whether it is an E2E support file",
    "could not tell whether it is a test helper",
  ],
  [
    "could not tell whether they are E2E support files",
    "could not tell whether they are test helpers",
  ],
  [
    "could not tell E2E support files from production code",
    "could not tell test helpers from production code",
  ],
];

const CAPTURE_ENDINGS = [
  "; this record may miss E2E changes.",
  "; this record may miss E2E changes. Split the pull request, or add generated or vendored folders to ignore in .behaviorproof/config.json.",
];

function helperWording(reason: string): string {
  for (const [stored, shown] of HELPER_CLAUSES)
    for (const ending of CAPTURE_ENDINGS)
      if (reason.endsWith(stored + ending))
        return (
          reason.slice(0, reason.length - stored.length - ending.length) +
          shown +
          ending
        );

  return reason;
}

/**
 * A saved reason that names a declared behaviour only by its ID names it by
 * its statement when the report holds that behaviour. Otherwise the ID stays,
 * so the line still says which behaviour it is about.
 */
export function namedReason(reason: string, report: BehaviourReport): string {
  return reason.replace(
    /^Declared behaviour (BP-[A-Fa-f0-9]+) has no complete E2E proof\.$/,
    (line, id: string) => {
      const found = report.behaviours.find((behaviour) => behaviour.id === id);

      return found
        ? `Declared behaviour “${truncateMarkdown(found.statement, 200)}” has no complete E2E proof.`
        : line;
    },
  );
}

/** Adapt stored reasons for the wording used in the comment. */
export function visibleReason(reason: string): string {
  return helperWording(reason)
    .replace(
      /^The reach map in (\.behaviorproof\/config\.json) at the (base|head) ref is past its caps \((.*)\), so capture left it out and this record cannot place changed code under behaviours\.$/,
      (_, path: string, version: string, reason: string) =>
        `The ${version === "base" ? "original" : "PR's"} ${path} exceeds the limit for links between app code and behaviours (${reason.replace(/^reach has/, "the file has")}). BehaviorProof skipped those links, so this record can't show which behaviours the changed code is under.`,
    )
    .replace(
      /^Declared behaviour (.+) is mapped to E2E evidence that does not match its wording\.$/,
      "Declared behaviour $1 has an E2E test linked to it, but the test does not match the wording.",
    )
    .replace(
      /^Please accept the regenerated catalogue to add BP-[A-Fa-f0-9]+\.$/,
      "Please accept the new behaviour wording.",
    )
    .replace(
      / — BP-[A-Fa-f0-9]+(?: \(agent: BP-[A-Fa-f0-9]+\))?(?=\.?(?:$| The PR says: ))/,
      "",
    )
    .replace(/ \(agent: BP-[A-Fa-f0-9]+\)(?=\.?$)/, "")
    .replace(/to add BP-[A-Fa-f0-9]+/g, "to add it");
}

export function lostEdgeTail(record: ChangeRecord): string {
  if (!record.edges) return "";
  const { lost, kept } = record.edges;

  return ` · no longer pinned from ${lost.join(", ")}${kept.length ? ` · still pinned from ${kept.join(", ")}` : ""}`;
}

const captureCheckLabels = new Map([
  ["toBeVisible", "visibility"],
  ["toBeHidden", "hidden-state"],
  ["toBeAttached", "attachment-state"],
]);

export function renderAssertionCounts(
  contract: ContractDelta | undefined,
  limit: number,
): string[] {
  const counts = contract?.assertionCountChanges ?? [];

  const lines = counts
    .slice(0, limit)
    .map(
      ({ name, before, after }) =>
        `  - Captured ${captureCheckLabels.get(name) ?? `\`${inlineCode(name)}\``} checks went from ${before} to ${after}.`,
    );

  if (counts.length > limit)
    lines.push(`  - …and ${counts.length - limit} more in \`report.json\`.`);

  return lines;
}

// A new outcome beside a falling count still widens, but the record must
// not say only that the test proves more (#626).
export function widenedVerdictSentence(
  contract: ContractDelta,
  scope: string,
): string {
  const counts = contract.assertionCountChanges ?? [];

  return counts.some(({ before, after }) => after < before)
    ? `  - The test now proves more${scope}, but it has ${fewerCallsOf(counts)}.`
    : `  - The test now proves more${scope}.`;
}

export function keptVerdictSentence(contract: ContractDelta): string {
  return contract.summary.startsWith("This is a formatting-only change.") ||
    contract.summary === "The file moved; the test did not change."
    ? `  - ${contract.summary}`
    : contract.helperChanged
      ? "  - Only a helper this test calls in its own file changed, in code the capture does not read; preservation is not proven."
      : "  - Only code the capture does not read changed; preservation is not proven.";
}

/**
 * Whether the pull request declared a change, as the entry's badge says.
 * `unread` means the PR description could not be read, so nobody can say.
 */
export type ChangeDeclaration = "declared" | "undeclared" | "unread";

// A test that proves something else under its old title reads in product
// words, never a rule number. A declared change is the author's own, so the
// sentence says nothing about the title; an undeclared one says the pull
// request does not say so. report.json keeps `breaksContract`.
type ContractWords = { proves: string; scope: string; tail: string };

function contractWords(
  contract: ContractDelta,
  declaration: ChangeDeclaration,
): ContractWords {
  if (!contract.breaksContract || contract.titleChanged)
    return {
      proves: "now proves",
      scope: contract.titleChanged
        ? ` under a new title (was "${markdownText(contract.previousTitle, 140)}")`
        : " under the same title",
      tail: "",
    };

  if (declaration === "declared")
    return { proves: "now proves", scope: "", tail: "" };

  return declaration === "undeclared"
    ? {
        proves: "proves",
        scope: " under the same title",
        tail: ", and the pull request does not say so",
      }
    : { proves: "now proves", scope: " under the same title", tail: "" };
}

// One plain sentence per verdict, after the exact lines that moved.
export function verdictSentence(
  contract: ContractDelta,
  declaration: ChangeDeclaration,
): string {
  const words = contractWords(contract, declaration);

  switch (contract.verdict) {
    case "code-changed":
      return "  - Code changed that capture does not read, so preservation is not proven.";
    case "retitled":
      return `  - Same proof under a new name; was "${markdownText(contract.previousTitle, 140)}".`;
    case "kept":
      return keptVerdictSentence(contract);
    case "journey-changed":
      if (contract.steps.added.length || contract.steps.removed.length)
        return "  - The steps changed; the asserted outcomes did not.";

      return contract.stepCountChanges?.length
        ? "  - The written step counts changed; the asserted outcomes did not."
        : "  - The same steps are written in a different order; the asserted outcomes did not change.";
    case "widened":
      return widenedVerdictSentence(contract, words.scope);
    case "narrowed":
      return `  - The test ${words.proves} less${words.scope}${words.tail}.`;
    case "changed":
      return changedSentence(contract, words);
  }
}

// A test that does not run, or whose outcomes capture cannot read, proves
// nothing the record can compare, so its sentence claims no proof.
function changedSentence(
  contract: ContractDelta,
  { proves, scope, tail }: ContractWords,
): string {
  if (contract.notRunning)
    return `  - The test ${contract.mayNotRun ? "may not run" : "still does not run"}, so its changed checks prove nothing${scope}.`;

  if (contract.didNotRun)
    return `  - The test did not run, so its changed checks prove nothing${scope}${tail}.`;

  if (contract.outcomesUnreadable)
    return "  - Neither version asserts an outcome capture can read, so the outcome cannot be compared.";

  return `  - The test ${proves} something different${scope}${tail}.`;
}

/**
 * The changed verdict's sentence when it adds no words of its own: under a
 * `−` line and a `+` line it only repeats them, so the record leaves it out.
 */
export const BARE_CHANGED_SENTENCE =
  "  - The test now proves something different.";
