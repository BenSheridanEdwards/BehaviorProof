import type { BehaviourReport, ChangeRecord, TestFact } from "../src/types.js";

// The heading follows each added test's code-proven proof, and
// nothing the assessment says. This is an oracle of its own, written from
// .agents/ARCHITECTURE.md ("The section headings") and deliberately not built
// on `entryProof` or `proofVerifies`: for every added test it re-derives,
// from report.json alone, whether the test itself runs, acts, asserts and (when
// it needs them) has passing results, and checks which heading the record put
// it under. Mappings, gap keys and grouping are never read.

const PINNED = "### ✅ New behaviours proven by E2E";
const NOT_PINNED = "### ⭕ New behaviours not pinned";

type Heading = "pinned" | "not pinned" | "missing";

type Report = Pick<
  BehaviourReport,
  "behaviours" | "gaps" | "testChanges" | "changeRecords" | "results"
>;

/** The heading an added test's entry sits under in the record. */
export function headingOf(markdown: string, record: ChangeRecord): Heading {
  const lines = markdown.split("\n");
  const location = `\`${record.path}:${record.line}\` — "`;
  const plain = (text: string) => text.replace(/\\(.)/g, "$1");

  const at = lines.findIndex(
    (line) =>
      line.trimStart().startsWith(`<sub>${location}`) &&
      plain(line).includes(`${location}${record.title}"`),
  );

  if (at < 0) return "missing";

  for (let index = at; index >= 0; index -= 1) {
    if (lines[index]!.startsWith(PINNED)) return "pinned";

    if (lines[index]!.startsWith(NOT_PINNED)) return "not pinned";

    if (lines[index]!.startsWith("### ")) return "missing";
  }

  return "missing";
}

/**
 * Whether the added test itself is code-proven proof, from its own facts and
 * its own result outcome: `proof`, `waits` (it needs results that have not
 * arrived) or why it is not.
 */
function codeProof(
  report: Report,
  record: ChangeRecord,
):
  | "proof"
  | "waits"
  | "no facts"
  | "does not run"
  | "never acts"
  | "asserts nothing"
  | "results took proof" {
  const testId =
    report.testChanges[report.changeRecords.indexOf(record)]?.testId;

  // Its facts on a shown behaviour, or on its own record when none holds it.
  // SAFETY: ChangeRecord declares facts as an optional TestFact.
  const fact =
    report.behaviours
      .flatMap((behaviour) => behaviour.testEvidence)
      .find((evidence) => evidence.id === testId) ??
    (record as { facts?: TestFact }).facts;

  if (!fact) return "no facts";

  if (fact.skipped) return "does not run";

  if (!fact.interactions.length) return "never acts";

  if (!fact.assertions.length) return "asserts nothing";

  if (!fact.needsResults) return "proof";

  const entry = report.results?.readable
    ? report.results.joined.find(
        (joined) => joined.testId === testId && joined.readByPolicy,
      )
    : undefined;

  const outcome = entry?.outcome ?? "no-results";

  if (outcome === "passed") return "proof";

  return outcome === "no-results" ? "waits" : "results took proof";
}

/**
 * Every gap that names an added test's entry, by its sentence or by the key
 * of a behaviour its test backs, whoever filed it. Descriptive only: the
 * heading never reads these.
 */
export function listedAgainst(report: Report, record: ChangeRecord): string[] {
  const testId =
    report.testChanges[report.changeRecords.indexOf(record)]?.testId;

  const keys = new Set(
    report.behaviours
      .filter((behaviour) =>
        behaviour.testEvidence.some((fact) => fact.id === testId),
      )
      .map((behaviour) => behaviour.key),
  );

  return report.gaps
    .filter(
      (gap) =>
        gap.description.startsWith(
          `Test "${record.title}" (${record.path}) `,
        ) ||
        (gap.behaviourKey !== undefined && keys.has(gap.behaviourKey)),
    )
    .map((gap) => gap.description);
}

// Policy's own per-test gaps: the skipped sentence and the timeout and
// failure sentences. No assessment can file a `capture` or `results` gap.
function policyGapsAgainst(report: Report, record: ChangeRecord): string[] {
  return report.gaps
    .filter(
      (gap) =>
        (gap.source === "capture" || gap.source === "results") &&
        gap.description.startsWith(`Test "${record.title}" (${record.path}) `),
    )
    .map((gap) => gap.description);
}

/**
 * Every added test whose heading disagrees with its code-proven proof, or
 * that sits under pinned beside one of policy's own per-test gaps. Empty when
 * the record and report.json agree.
 */
export function headingDisagreements(
  report: Report,
  markdown: string,
): string[] {
  const problems: string[] = [];

  for (const record of report.changeRecords) {
    if (record.kind !== "test" || record.status !== "added") continue;
    const proof = codeProof(report, record);
    const heading = headingOf(markdown, record);
    const ownGaps = policyGapsAgainst(report, record);
    const name = `"${record.title}" (${record.path}:${record.line})`;

    if (heading === "missing")
      problems.push(`${name} is under neither new-behaviour heading`);
    else if (proof === "proof" && heading !== "pinned")
      problems.push(`${name} is code-proven proof but is headed not pinned`);
    else if (proof !== "proof" && heading !== "not pinned")
      problems.push(`${name} is headed pinned but ${proof}`);

    if (heading === "pinned" && ownGaps.length)
      problems.push(
        `${name} is headed pinned beside policy's own gap: ${ownGaps.join(" | ")}`,
      );
  }

  return problems;
}
