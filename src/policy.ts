import {
  carryingDeclaration,
  declarationEvidenceFields,
  declarationGaps,
  declarationStatement,
  declarationRule,
  readableGaps,
  unprovenWording,
} from "./declaration-proof.js";
import * as unreadOf from "./unread-evidence.js";
import {
  changedFileFields,
  noBehaviourChangeField,
} from "./record-metadata.js";
import { negativeOutcome, overlapRefusalReason } from "./outcome-polarity.js";
import {
  acceptedProofFailures,
  declarationFailure,
  declarationQualifier,
  failureFields,
  incompleteFailure,
  undeclaredDetail,
  unreadFileFailures,
  undeclaredEvidence,
  withQualification,
  type Failure,
} from "./failure-reasons.js";
import { unbuiltEvidence } from "./unbuilt.js";
import { mean, summariseSuite } from "./suite-summary.js";
import {
  entryFact,
  lostEdges,
  proofVerifies,
  staticProof,
  type ProofAnswer,
  type ResultOutcomes,
} from "./fact-proof.js";
import { createHash } from "node:crypto";

import {
  readableCatalogue,
  testFileShell,
  knownEvidence,
} from "./test-evidence.js";
import {
  changeContract as contractOf,
  isQuietVerdict,
  withRunResult,
} from "./contract.js";
import {
  statementFromFact,
  declarationMatches,
  negativeOutcomeTests,
  reviewDeterministically,
  removedBehaviourIds,
  headSurvivors,
  lostProof,
  withOwnRationales,
} from "./deterministic-reviewer.js";
import {
  canonical,
  statement,
  duplicateBehaviourKeys,
  duplicateKeyReason,
} from "./english.js";
import { truncateMarkdown } from "./markdown.js";
import { parseBehaviourDeclarations, unreadBehaviourLines } from "./pr-body.js";
import { captureFailureReasons } from "./caps.js";
import { placeReach } from "./reach.js";
import { entryWording } from "./proposed-catalogue.js";
import {
  catalogueFailures,
  isAcceptanceReason,
  uncataloguedBehaviours,
  missingTestReasons,
  stillPinnedField,
  uncataloguedField,
} from "./catalogue-reasons.js";
import {
  findRemovedLiteralAssertions,
  literalReportFields,
} from "./literal-findings.js";
import { joinResults, type JoinedResult, type ResultRow } from "./results.js";
import { compareHeadSpec } from "./spec.js";
import type {
  AgentAssessment,
  BehaviourDeclaration,
  BehaviourReport,
  CaptureArtifact,
  CatalogueEntry,
  ChangeRecord,
  CoverageGap,
  IntentReview,
  ReportBehaviour,
  ReportResults,
  TestChange,
  TestFact,
} from "./types.js";

// The proof rule lives with the facts, so the reviewer ranks matching tests
// by it too. Policy still exports it to the `compare` command and tests.
export {
  proofVerifies,
  type ProofAnswer,
  type ResultOutcomes,
} from "./fact-proof.js";

// The id hashes the sentence as it read before a quoted text's own stop
// ended it, with a full stop after the closing quote, so no id moves with
// that wording.
function behaviourId(key: string, text: string): string {
  const hashed = text.endsWith(".") ? text : `${text}.`;

  return `BP-${createHash("sha256").update(`${key}\0${hashed}`).digest("hex").slice(0, 8).toUpperCase()}`;
}

// Keyed on statement + evidence so same-titled tests in different files
// cannot collide; both parts are stable across runs. Eight hex digits keep
// the key's entropy under secret scanners' threshold (gitleaks flags a
// `"key": "bp-<16 hex>"` line as a generic API key in every catalogue).
function statementKey(text: string, evidenceIds: string[]): string {
  return `bp-${createHash("sha256")
    .update(`${canonical(text)}\0${[...evidenceIds].sort().join("\0")}`)
    .digest("hex")
    .slice(0, 8)}`;
}

// Results took proof away: the static rule alone would call it proof, and
// results say otherwise.
function resultsTookProof(
  evidence: TestFact[],
  outcomes: ResultOutcomes | undefined,
): boolean {
  return (
    proofVerifies(evidence, outcomes) === "not-proof" &&
    evidence.some(staticProof)
  );
}

function effectiveMapping(
  mapping: AgentAssessment["behaviours"][number]["mapping"],
  evidence: TestFact[],
  outcomes: ResultOutcomes | undefined,
): ReportBehaviour["mapping"] {
  if (mapping !== "complete") return mapping;

  if (!evidence.length) return "missing";
  const answer = proofVerifies(evidence, outcomes);

  if (answer === "proof") return "complete";

  return answer === "not-proven-yet" ? "not-proven-yet" : "partial";
}

// Whether test results took a behaviour's proof away, for one the assessment
// called complete: the flag `report.json` carries, and the proposed catalogue
// reads (.agents/ARCHITECTURE.md, "Results that exist").
function tookProof(
  mapping: AgentAssessment["behaviours"][number]["mapping"],
  evidence: TestFact[],
  outcomes: ResultOutcomes,
): { resultsTookProof?: true } {
  return mapping === "complete" &&
    evidence.length > 0 &&
    resultsTookProof(evidence, outcomes)
    ? { resultsTookProof: true }
    : {};
}

/**
 * Why a test that needs results is not proof, when its results say it timed
 * out or failed (.agents/ARCHITECTURE.md, "Timeout and failure sentences").
 * The duration shows only on a timeout; the message is the pull request's own
 * words, so it is quoted. Passed and did not run have no sentence.
 */
export function resultSentence(
  fact: Pick<TestFact, "title" | "path">,
  result: Pick<JoinedResult, "outcome" | "message" | "durationMs">,
): string | undefined {
  const name = `Test "${fact.title}" (${fact.path})`;
  const quoted = result.message === undefined ? "" : `: "${result.message}"`;

  if (result.outcome === "failed") return `${name} failed${quoted}.`;

  if (result.outcome !== "timed-out") return undefined;

  const after =
    result.durationMs === undefined
      ? ""
      : ` after ${(result.durationMs / 1000).toFixed(1)}s`;

  return `${name} timed out${after}${quoted}.`;
}

function unassertedSentence(
  fact: TestFact,
  result: JoinedResult,
): string | undefined {
  const lines =
    result.steps
      ?.filter(
        (part) =>
          part.keyword === "Then" &&
          part.outcome === "passed" &&
          !part.asserted,
      )
      .map((part) => part.line) ?? [];

  if (!lines.length) return undefined;
  const shown = lines.slice(0, 5);

  const locations =
    shown.length === 1
      ? `${shown[0]}`
      : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`;

  const more = lines.length > 5 ? `, and ${lines.length - 5} more` : "";

  return `Test "${fact.title}" (${fact.path}) ran ${lines.length === 1 ? "a Then step at line" : "Then steps at lines"} ${locations}${more} with no assertion behind ${lines.length === 1 ? "it" : "them"}.`;
}

function gapsForResult(fact: TestFact, entry: JoinedResult): CoverageGap[] {
  const gaps: CoverageGap[] = [];
  const sentence = resultSentence(fact, entry);
  const unasserted = unassertedSentence(fact, entry);

  if (sentence)
    gaps.push({ severity: "high", description: sentence, source: "results" });

  if (unasserted)
    gaps.push({
      severity: "medium",
      description: unasserted,
      source: "results",
    });

  return gaps;
}

/**
 * Why a test that does not run, or may not, is not proof, when code skips
 * it: the gap every such changed test gets.
 */
function skippedSentence(fact: TestFact): string | undefined {
  return fact.skipped
    ? `Test "${fact.title}" (${fact.path}) does not run — it is ${fact.skipped} — so it proves nothing.`
    : fact.skipUnknown &&
        `Test "${fact.title}" (${fact.path}) may not run — it is ${fact.skipUnknown} — so it does not count as proof.`;
}

/**
 * Whether an added test is code-proven proof on its own (see
 * .agents/ARCHITECTURE.md, "The section headings"): `proofVerifies` over that
 * test's own facts and its own result outcome, and nothing else. No mapping,
 * gap or grouping the assessment chose is read, so the assessment can never
 * move the heading (ADR 0002, ADR 0008). The entry's test is
 * `testChanges[i].testId` for `changeRecords[i]`; its facts are its evidence
 * as policy copied it from the capture, and its outcome is the one policy
 * wrote on the record. When no shown behaviour holds the test, its facts are
 * the record's own `facts`. A test whose facts are nowhere cannot be
 * judged and is not proof; policy hard-fails it.
 */
export function entryProof(
  report: Pick<BehaviourReport, "behaviours" | "testChanges" | "changeRecords">,
  record: ChangeRecord,
): ProofAnswer {
  const fact = entryFact(report, record);

  if (!fact) return "not-proof";

  return proofVerifies(
    [fact],
    new Map(record.results ? [[fact.id, record.results]] : []),
  );
}

/**
 * Results as policy reads them: readable rows, or none (with a reason). Read
 * from an artifact they carry its run; read from a file, only the commit.
 */
export type PolicyResults =
  | {
      readable: true;
      rows: readonly ResultRow[];
      runId?: number;
      runUrl?: string;
      attempt?: number;
      workflowPath?: string;
      artifactSha256?: string;
      commitSha?: string;
    }
  | { readable: false; reason?: string };

// The report.json results block (.agents/ARCHITECTURE.md, "The
// `results` block"), in its fixed key order.
function resultsBlock(
  results: PolicyResults,
  join: ReturnType<typeof joinResults>,
  workflowChanged: boolean,
): ReportResults {
  if (!results.readable)
    return {
      readable: false,
      ...(results.reason === undefined ? {} : { reason: results.reason }),
    };

  // SAFETY: the object is empty or contains only key K with its supplied value V.
  const optional = <K extends string, V>(key: K, value: V | undefined) =>
    (value === undefined ? {} : { [key]: value }) as Partial<Record<K, V>>;

  return {
    readable: true,
    ...optional("runId", results.runId),
    ...optional("runUrl", results.runUrl),
    ...optional("attempt", results.attempt),
    ...optional("workflowPath", results.workflowPath),
    ...optional(
      "workflowChanged",
      results.workflowPath === undefined ? undefined : workflowChanged,
    ),
    ...optional("artifactSha256", results.artifactSha256),
    ...optional("commitSha", results.commitSha),
    joined: join.joined,
    unmatched: join.unmatched,
  };
}

// Each changed test's intent review, by its path and test ID; when a list
// reviews one test twice, its first review answers.
function intentReviewLookup(
  reviews: IntentReview[],
): (change: {
  path: string;
  testId?: string | null;
}) => IntentReview | undefined {
  const reviewKey = (path: string, testId: string | null) =>
    JSON.stringify([path, testId]);

  const byChange = new Map<string, IntentReview>();

  for (const review of reviews) {
    const key = reviewKey(review.path, review.testId);

    if (!byChange.has(key)) byChange.set(key, review);
  }

  return (change) =>
    byChange.get(reviewKey(change.path, change.testId ?? null));
}

// Each entry's position once for every test ID it names, after followId, so
// an entry's overlap with a behaviour is how often the behaviour's IDs hit it.
type CatalogueIndex = {
  entries: CatalogueEntry[];
  byTestId: Map<string, number[]>;
};

function indexCatalogue(
  entries: CatalogueEntry[],
  followId: (id: string) => string = (id) => id,
): CatalogueIndex {
  const byTestId = new Map<string, number[]>();
  entries.forEach((entry, index) => {
    for (const id of entry.testIds) {
      const followed = followId(id);
      const indexes = byTestId.get(followed);

      if (indexes) indexes.push(index);
      else byTestId.set(followed, [index]);
    }
  });

  return { entries, byTestId };
}

// Catalogue identity is code-owned: an assessed behaviour adopts the key and
// accepted wording of the committed entry whose approved test IDs it maps, so
// model wording drift can never invalidate accepted behaviour.
function claimEntry(
  catalogue: CatalogueIndex,
  claimed: Set<string>,
  testIds: string[],
  wording?: string,
): CatalogueEntry | undefined {
  const overlaps = new Map<number, number>();

  for (const id of new Set(testIds))
    for (const index of catalogue.byTestId.get(id) ?? [])
      overlaps.set(index, (overlaps.get(index) ?? 0) + 1);
  let best: CatalogueEntry | undefined;
  let bestOverlap = 0;
  let bestExact = false;

  for (const [index, overlap] of [...overlaps].sort(([a], [b]) => a - b)) {
    const entry = catalogue.entries[index]!;

    if (claimed.has(entry.key)) continue;

    // An entry that carries the assessed wording outranks one that merely
    // shares evidence, so two entries proven by overlapping tests resolve to
    // the one the author meant.
    const exact =
      wording !== undefined &&
      canonical(statement(entry.given, entry.when, entry.then)) === wording;

    if (
      (exact && !bestExact) ||
      (exact === bestExact && overlap > bestOverlap)
    ) {
      best = entry;
      bestOverlap = overlap;
      bestExact = exact;
    }
  }

  if (best) claimed.add(best.key);

  return best;
}

// One record per changed E2E entry, carrying everything the reader needs:
// the accepted "was" wording, the proven "now" wording, and whether the PR
// declared the change. This is the substance of the three-section report.
function buildChangeRecords(
  capture: CaptureArtifact,
  assessment: AgentAssessment,
  behaviours: ReportBehaviour[],
  headTestsById: Map<string, TestFact>,
  base: { tests: Map<string, TestFact>; removed: Set<string> },
): ChangeRecord[] {
  const baseCatalogue = capture.base.catalogue ?? [];

  const headCatalogueKeys = new Set(
    (capture.head.catalogue ?? []).map((entry) => entry.key),
  );

  const behaviourByEvidence = new Map<string, ReportBehaviour>();

  for (const behaviour of behaviours)
    for (const fact of behaviour.testEvidence)
      if (!behaviourByEvidence.has(fact.id))
        behaviourByEvidence.set(fact.id, behaviour);
  const baseEntryByTestId = new Map<string, CatalogueEntry>();

  for (const entry of baseCatalogue)
    for (const id of entry.testIds) baseEntryByTestId.set(id, entry);

  const intentReviewOf = intentReviewLookup(assessment.intentReviews);

  return capture.testChanges.map((change): ChangeRecord => {
    const headFact = change.testId
      ? headTestsById.get(change.testId)
      : undefined;

    const baseId = change.previousTestId ?? change.testId;
    const baseFact = baseId ? base.tests.get(baseId) : undefined;
    const intent = intentReviewOf(change);

    const headBehaviour = headFact
      ? behaviourByEvidence.get(headFact.id)
      : undefined;

    const baseEntry = baseId ? baseEntryByTestId.get(baseId) : undefined;

    const was =
      change.status === "added"
        ? undefined
        : baseEntry
          ? {
              statement: statement(
                baseEntry.given,
                baseEntry.when,
                baseEntry.then,
              ),
              source: "catalogue" as const,
            }
          : baseFact
            ? {
                statement: statementFromFact(baseFact),
                source: "base-test" as const,
              }
            : undefined;

    const contract = contractOf(change, headTestsById, base.tests, capture);

    // Derive Now again when accepted wording would hide changed proof.
    const capturedProofUnchanged =
      contract !== undefined && isQuietVerdict(contract.verdict);

    const staleAcceptedWording =
      Boolean(
        baseEntry &&
          headBehaviour &&
          headBehaviour.statement ===
            statement(baseEntry.given, baseEntry.when, baseEntry.then),
      ) && !capturedProofUnchanged;

    const now =
      change.status === "deleted"
        ? undefined
        : headBehaviour && !staleAcceptedWording
          ? {
              statement: headBehaviour.statement,
              source: headCatalogueKeys.has(headBehaviour.key)
                ? ("catalogue" as const)
                : ("assessment" as const),
            }
          : headFact
            ? {
                statement: statementFromFact(headFact),
                source: "head-test" as const,
              }
            : headBehaviour
              ? {
                  statement: headBehaviour.statement,
                  source: "assessment" as const,
                }
              : undefined;

    const fact = headFact ?? baseFact;

    return {
      path: change.path,
      ...(fact ? { line: fact.line } : {}),
      status: change.status,
      kind: change.testId?.startsWith("file:") ? "support" : "test",
      ...(fact?.kind === "script" ? { testKind: "script", facts: fact } : {}),
      title: change.title ?? change.previousTitle ?? change.path,
      ...(was ? { was } : {}),
      ...(now ? { now } : {}),
      declared:
        Boolean(intent?.prMatches) || Boolean(headBehaviour?.declaredInPr),
      ...(intent ? { intent: intent.classification } : {}),
      ...(unreadOf.deletionMayBeUnread(capture, change)
        ? { headUnread: true }
        : {}),
      ...(change.status === "deleted" && baseFact
        ? {
            ...(base.removed.has(baseFact.id)
              ? { removedBehaviour: true as const }
              : {}),
            replacementFound: capture.head.tests.some(
              (test) => test.title === baseFact.title,
            ),
          }
        : {}),
      ...(headFact
        ? {
            orientation: headFact.orientation,
            readability: headFact.readability,
          }
        : {}),
      ...(contract ? { contract } : {}),
      ...(change.scriptDiff ? { scriptDiff: change.scriptDiff } : {}),
      ...(headFact?.skipped ? { skipped: headFact.skipped } : {}),
      ...(headFact?.skipUnknown ? { skipUnknown: headFact.skipUnknown } : {}),
      ...(headFact?.source || baseFact?.source
        ? {
            source: {
              ...(baseFact?.source && change.status !== "added"
                ? { base: baseFact.source }
                : {}),
              ...(headFact?.source && change.status !== "deleted"
                ? { head: headFact.source }
                : {}),
            },
          }
        : {}),
    };
  });
}

function derivedGaps(
  behaviours: ReportBehaviour[],
  originalKey: Map<ReportBehaviour, string>,
  supplied: CoverageGap[],
  {
    outcomes,
    unread,
  }: { outcomes: ResultOutcomes; unread: unreadOf.UnreadEvidence },
): CoverageGap[] {
  // A gap follows its assessed behaviour to the report key, so it joins to
  // the behaviour and is not derived again.
  const keys = new Set(behaviours.map((behaviour) => behaviour.key));

  const reportKey = new Map(
    behaviours.flatMap((behaviour) => {
      const born = originalKey.get(behaviour);

      return born === undefined ? [] : [[born, behaviour.key] as const];
    }),
  );

  const rekeyed = supplied.map((gap) =>
    gap.behaviourKey !== undefined &&
    !keys.has(gap.behaviourKey) &&
    reportKey.has(gap.behaviourKey)
      ? { ...gap, behaviourKey: reportKey.get(gap.behaviourKey)! }
      : gap,
  );

  const covered = new Set(rekeyed.flatMap((gap) => gap.behaviourKey ?? []));

  return readableGaps(behaviours, unread, [
    ...rekeyed,
    ...behaviours.flatMap((behaviour) => {
      // Not proven yet is never a gap (.agents/ARCHITECTURE.md, "Not
      // proven yet").
      if (
        unbuiltEvidence(behaviour, outcomes) ||
        behaviour.mapping === "complete" ||
        behaviour.mapping === "not-proven-yet" ||
        covered.has(behaviour.key)
      )
        return [];

      return [
        {
          severity: behaviour.declaredInPr
            ? ("high" as const)
            : ("medium" as const),
          description:
            behaviour.change === "removed"
              ? `${behaviour.id} lost its proof: the test that proved it was deleted and nothing replaces it.`
              : `${behaviour.id} has no complete E2E proof (mapping: ${behaviour.mapping}).`,
          behaviourKey: behaviour.key,
          source: behaviour.declaredInPr
            ? ("declared" as const)
            : ("inferred" as const),
        },
      ];
    }),
  ]);
}

type BuildContext = {
  headTestsById: Map<string, TestFact>;
  baseTestsById: Map<string, TestFact>;
  headCatalogue: CatalogueEntry[];
  baseCatalogue: CatalogueEntry[];
  followId: (id: string) => string;
  outcomes: ResultOutcomes;
  declarationTexts: Set<string>;
  keyClashes: Set<string>;
};

type ReportBehavioursResult = {
  behaviours: ReportBehaviour[];
  keyProposals: ReportBehaviour[];
  originalKey: Map<ReportBehaviour, string>;
  invalid: string[];
};

// The report behaviours one assessment yields: each assessed behaviour
// reconciled to catalogue identity and to real captured evidence, with its
// mapping as code verifies it, then every accepted behaviour it did not
// restate, verified by code alone. Policy runs it for the assessment it was
// given and for the deterministic one.
function reportBehaviours(
  assessment: AgentAssessment,
  {
    headTestsById,
    baseTestsById,
    headCatalogue,
    baseCatalogue,
    followId,
    outcomes,
    declarationTexts,
    keyClashes,
  }: BuildContext,
): ReportBehavioursResult {
  const claimed = new Set<string>();
  const keyProposals: ReportBehaviour[] = [];
  const headIndex = indexCatalogue(headCatalogue, followId);
  const baseIndex = indexCatalogue(baseCatalogue);
  // The assessment key a report behaviour was born with, before catalogue
  // identity replaced it, so a declaration can be traced to its behaviour.
  const originalKey = new Map<ReportBehaviour, string>();
  const invalid: string[] = [];

  const behaviours: ReportBehaviour[] = assessment.behaviours.map(
    (behaviour) => {
      const unknownHead = behaviour.testIds.filter(
        (id) => !headTestsById.has(id),
      );

      const unknownBase = behaviour.baseTestIds.filter(
        (id) => !baseTestsById.has(id),
      );

      if (unknownHead.length)
        invalid.push(
          `Assessment ${behaviour.key} references unknown head test ID(s): ${unknownHead.join(", ")}.`,
        );

      if (unknownBase.length)
        invalid.push(
          `Assessment ${behaviour.key} references unknown base test ID(s): ${unknownBase.join(", ")}.`,
        );

      const wording = canonical(
        statement(behaviour.given, behaviour.when, behaviour.then),
      );

      const entry =
        claimEntry(headIndex, claimed, behaviour.testIds, wording) ??
        claimEntry(baseIndex, claimed, behaviour.baseTestIds, wording);

      const testEvidence = behaviour.testIds
        .map((id) => headTestsById.get(id))
        .filter((fact): fact is TestFact => Boolean(fact));

      const identity =
        entry ??
        (declarationTexts.has(wording)
          ? undefined
          : testEvidence[0]?.wording) ??
        behaviour;

      const text = statement(identity.given, identity.when, identity.then);
      const tag = testEvidence[0]?.keyTag;

      const sharedTag =
        tag && testEvidence.every((fact) => fact.keyTag === tag);

      const proposedKey =
        testEvidence.length === 1 ? testEvidence[0]?.proposedKey : undefined;

      const key =
        entry?.key ??
        (sharedTag
          ? tag
          : proposedKey && !keyClashes.has(proposedKey)
            ? proposedKey
            : statementKey(
                text,
                behaviour.testIds.length
                  ? behaviour.testIds
                  : behaviour.baseTestIds,
              ));

      const reportBehaviour: ReportBehaviour = {
        id: behaviourId(key, text),
        key,
        feature: identity.feature,
        given: identity.given,
        when: identity.when,
        then: identity.then,
        statement: text,
        mapping: effectiveMapping(behaviour.mapping, testEvidence, outcomes),
        confidence: behaviour.confidence,
        change: behaviour.change,
        declaredInPr: declarationTexts.has(canonical(text)),
        testEvidence,
        rationale: behaviour.rationale,
        ...tookProof(behaviour.mapping, testEvidence, outcomes),
      };

      if (!entry && !sharedTag && proposedKey === key)
        keyProposals.push(reportBehaviour);

      originalKey.set(reportBehaviour, behaviour.key);

      return reportBehaviour;
    },
  );

  // Accepted behaviours the model did not restate are verified by code alone,
  // so an established suite never depends on the model echoing its inventory.
  for (const entry of headCatalogue) {
    if (claimed.has(entry.key)) continue;
    const text = statement(entry.given, entry.when, entry.then);

    const testEvidence = entry.testIds
      .map((id) => headTestsById.get(followId(id)))
      .filter((fact): fact is TestFact => Boolean(fact));

    behaviours.push({
      id: behaviourId(entry.key, text),
      key: entry.key,
      feature: entry.feature,
      given: entry.given,
      when: entry.when,
      then: entry.then,
      statement: text,
      mapping:
        testEvidence.length === entry.testIds.length
          ? effectiveMapping("complete", testEvidence, outcomes)
          : "missing",
      confidence: "high",
      change: "unchanged",
      declaredInPr: declarationTexts.has(canonical(text)),
      testEvidence,
      rationale:
        "Accepted catalogue behaviour verified deterministically against its approved test IDs.",
      ...(testEvidence.length === entry.testIds.length
        ? tookProof("complete", testEvidence, outcomes)
        : {}),
    });
  }

  return { behaviours, keyProposals, originalKey, invalid };
}

// Undefined means results are not configured. `changedPaths` are the paths
// Git named for the results run's workflow between the exact refs;
// a path counts only when it is exactly that workflow's path.
export function createBehaviourReport(
  capture: CaptureArtifact,
  assessment: AgentAssessment,
  results?: PolicyResults,
  changedPaths?: readonly string[],
): BehaviourReport {
  // One join feeds both the gate decisions below and the results block, so
  // the block lists exactly the outcomes policy decided from.
  const join = joinResults(capture.head.tests, results ?? { readable: false });

  const workflowChanged =
    results?.readable === true &&
    results.workflowPath !== undefined &&
    (changedPaths ?? []).includes(results.workflowPath);

  const block =
    results === undefined
      ? undefined
      : resultsBlock(results, join, workflowChanged);

  const joined = new Map(
    join.joined
      .filter((entry) => entry.readByPolicy)
      .map((entry) => [entry.testId, entry]),
  );

  const outcomes: ResultOutcomes = new Map(
    [...joined].map(([testId, entry]) => [testId, entry.outcome]),
  );

  // The head test that proves a test ID now: one rule for the catalogue
  // check, the review and the deleted-test sections (#605, #678).
  const survives = headSurvivors(capture, outcomes);

  // Evidence capture did not read: no reason below claims what it holds.
  const unread = unreadOf.unreadEvidence(capture);
  const declarations = parseBehaviourDeclarations(capture.prBody);
  const unreadDeclarations = unreadBehaviourLines(capture.prBody);

  const declarationTexts = new Set(
    declarations.map((declaration) =>
      canonical(declarationStatement(declaration)),
    ),
  );

  const headTestsById = new Map<string, TestFact>(
    capture.head.tests.map((fact) => [fact.id, fact]),
  );

  const baseTestsById = new Map<string, TestFact>(
    capture.base.tests.map((fact) => [fact.id, fact]),
  );

  const undeclaredRead = undeclaredEvidence(capture, {
    declarations: declarations.length,
    unreadLines: unreadDeclarations,
    tests: [headTestsById, baseTestsById],
  });

  const baseCatalogue = capture.base.catalogue ?? [];
  const headCatalogue = capture.head.catalogue ?? [];
  const invalidEvidenceReasons: string[] = [];

  // Capture pairs a retitled or renamed test with its base version. An
  // accepted entry that still names the old ID is stale, not broken: its
  // proof is the paired head test, and updating the ID is a sign-off gap
  // rather than a hard failure. The regenerated catalogue carries the new ID.
  const retitledTo = new Map<string, TestFact>();

  for (const change of capture.testChanges)
    if (
      change.previousTestId &&
      change.testId &&
      change.previousTestId !== change.testId &&
      headTestsById.has(change.testId)
    )
      retitledTo.set(change.previousTestId, headTestsById.get(change.testId)!);

  const followId = (id: string): string =>
    headTestsById.has(id) ? id : (retitledTo.get(id)?.id ?? id);

  // Stale test IDs: retitled ones here, deleted ones in the loop below.
  const retitleGaps: CoverageGap[] = headCatalogue.flatMap((entry) =>
    entry.testIds
      .filter((id) => !headTestsById.has(id) && retitledTo.has(id))
      .map((id) => ({
        severity: "medium" as const,
        description: `Accepted behaviour ${entry.key} references test ID ${id}, which this PR retitled to "${retitledTo.get(id)!.title}"; accept the regenerated catalogue to update the ID.`,
        behaviourKey: entry.key,
        source: "base" as const,
      })),
  );

  const captureNotes: CoverageGap[] = [];

  for (const fact of capture.head.tests) {
    const holder = headCatalogue.find((entry) =>
      entry.testIds.some((id) => followId(id) === fact.id),
    );

    const scenario = `Scenario "${fact.title}" (${fact.path}:${fact.line})`;

    if (fact.keyTag && holder && holder.key !== fact.keyTag)
      captureNotes.push({
        severity: "low",
        source: "capture",
        behaviourKey: holder.key,
        description: `${scenario} is tagged @key:${fact.keyTag}, but the accepted entry ${holder.key} holds it, so it keeps the key ${holder.key}. Rename a key through the accept step.`,
      });

    if (fact.keyTagIgnored)
      captureNotes.push({
        severity: "low",
        source: "capture",
        description: `${scenario} ${fact.keyTagIgnored}.`,
      });
  }

  const keyClashes = new Set([
    ...headCatalogue.map((entry) => entry.key),
    ...(capture.head.specs ?? []).map((entry) => entry.key),
  ]);

  const proposals = new Set<string>();

  for (const fact of capture.head.tests) {
    if (fact.keyTag) keyClashes.add(fact.keyTag);

    if (fact.proposedKey) {
      if (proposals.has(fact.proposedKey)) keyClashes.add(fact.proposedKey);
      proposals.add(fact.proposedKey);
    }
  }

  const context: BuildContext = {
    headTestsById,
    baseTestsById,
    headCatalogue,
    baseCatalogue,
    followId,
    outcomes,
    declarationTexts,
    keyClashes,
  };

  // The deterministic assessment of the same capture: every hard failure
  // that depends on which behaviour a test backs, or on a changed test's
  // intent, reads this, never a model's (ADR 0002, ADR 0008;
  // .agents/ARCHITECTURE.md, "The grouping the gate reads"). With
  // `agent: none` it is the assessment policy was given.
  const deterministic = reviewDeterministically(capture, results);
  const gate = reportBehaviours(deterministic, context);

  for (const behaviour of gate.behaviours) {
    const fact = behaviour.testEvidence[0];

    const spec = capture.head.specs?.find(
      (entry) => entry.key === behaviour.key,
    );

    if (
      fact?.wording &&
      spec &&
      !declarationTexts.has(canonical(behaviour.statement)) &&
      !headCatalogue.some((entry) => entry.key === behaviour.key) &&
      canonical(behaviour.statement) ===
        canonical(
          statement(fact.wording.given, fact.wording.when, fact.wording.then),
        ) &&
      canonical(behaviour.statement) !==
        canonical(statement(spec.given, spec.when, spec.then))
    )
      captureNotes.push({
        severity: "low",
        source: "capture",
        behaviourKey: behaviour.key,
        description: `Spec entry ${spec.key} (${spec.path}:${spec.line}) and scenario "${fact.title}" (${fact.path}:${fact.line}) word this behaviour differently. Neither wins until one is accepted.`,
      });
  }

  for (const behaviour of gate.keyProposals) {
    const fact = behaviour.testEvidence[0]!;

    if (capture.testChanges.some((change) => change.testId === fact.id))
      captureNotes.push({
        severity: "low",
        source: "capture",
        behaviourKey: behaviour.key,
        description: `Scenario "${fact.title}" (${fact.path}:${fact.line}) proposes the key ${behaviour.key}. Tag it @key:${behaviour.key} to keep that key if its title changes.`,
      });
  }

  // An invalid claim fails only where code itself makes it.
  invalidEvidenceReasons.push(...gate.invalid);
  // A claim the capture does not support is dropped and noted, never failed
  // (.agents/ARCHITECTURE.md, "Intent and the claims the capture does not
  // support").
  const notes: CoverageGap[] = [];

  const note = (description: string) =>
    notes.push({ severity: "medium", description, source: "assessment" });

  // The assessment it was given: the report's behaviours, which the record,
  // the derived gaps and the summary read (advisory when it is a model's).
  // Test IDs the capture does not have are dropped from it first.
  const assessed = reportBehaviours(assessment, context);

  const unsupported = assessed.invalid.filter(
    (reason) => !gate.invalid.includes(reason),
  );

  for (const reason of unsupported)
    note(reason.replace(/\.$/, "; policy dropped them."));

  const reconciled = unsupported.length
    ? knownEvidence(assessment, { head: headTestsById, base: baseTestsById })
    : assessment;

  const { behaviours, originalKey } = unsupported.length
    ? reportBehaviours(reconciled, context)
    : assessed;

  const codeDuplicates = duplicateBehaviourKeys(gate.behaviours);

  invalidEvidenceReasons.push(
    ...codeDuplicates.map((key) => duplicateKeyReason(key, gate.behaviours)),
  );

  // A key only the assessment repeats keeps its first behaviour.
  const repeated = duplicateBehaviourKeys(behaviours).filter(
    (key) => !codeDuplicates.includes(key),
  );

  if (repeated.length) {
    const kept = new Set<string>();

    for (let index = 0; index < behaviours.length; ) {
      const key = behaviours[index]!.key;

      if (repeated.includes(key) && kept.has(key)) behaviours.splice(index, 1);
      else {
        kept.add(key);
        index += 1;
      }
    }

    note(
      `Assessment contains duplicate behaviour key(s): ${repeated.join(", ")}; policy kept the first of each.`,
    );
  }

  // A real head test the assessment left off every behaviour falls back to
  // the deterministic behaviour that holds it, after the assessment's own,
  // so the record lists it and the headings judge it from its own facts. A
  // key the assessment already holds is not repeated.
  const shown = new Set(
    behaviours.flatMap((behaviour) =>
      behaviour.testEvidence.map((fact) => fact.id),
    ),
  );

  const shownKeys = new Set(behaviours.map((behaviour) => behaviour.key));

  for (const fallback of gate.behaviours) {
    if (
      shownKeys.has(fallback.key) ||
      fallback.testEvidence.every((fact) => shown.has(fact.id))
    )
      continue;
    behaviours.push(fallback);
    originalKey.set(fallback, gate.originalKey.get(fallback)!);
    shownKeys.add(fallback.key);

    for (const fact of fallback.testEvidence) shown.add(fact.id);
  }

  // The undeclared test and support changes, for noBehaviourChangeField.
  const undeclaredChanges: TestChange[] = [];

  // Capture's own reasons come first, so the caution, which shows ten
  // reasons, always says why the record is incomplete
  // (.agents/ARCHITECTURE.md, "What capture can only count after reading").
  // Past the read cap an unread file may be an E2E support file capture
  // could not see ("The read bound").
  const hardFailureReasons: Failure[] = [
    ...captureFailureReasons(capture).map(incompleteFailure),
    ...invalidEvidenceReasons.map((reason): Failure => [reason]),
  ];

  // A test that needs results proves nothing until they pass, so the
  // regenerated catalogue cannot hold it yet, and it never asks for one.
  const catalogueable = capture.head.tests.some(
    (fact) => !fact.needsResults || proofVerifies([fact], outcomes) === "proof",
  );

  // A scenario the pull request adds or changes: results that take its proof
  // away leave it not pinned, never a hard failure.
  const changedTestIds = new Set(
    capture.testChanges
      .filter((change) => change.status !== "deleted")
      .flatMap((change) => change.testId ?? []),
  );

  const touched = (evidence: TestFact[]) =>
    evidence.some((fact) => changedTestIds.has(fact.id));

  for (const entry of readableCatalogue(
    capture.head,
    headCatalogue,
    followId,
    capture.base,
  )) {
    const missing = entry.testIds.filter(
      (id) => !headTestsById.has(followId(id)),
    );

    if (missing.length) {
      const reasons = missingTestReasons(entry.key, missing, capture, survives);
      hardFailureReasons.push(...reasons.hard);
      retitleGaps.push(...reasons.stale);
      continue;
    }

    const evidence = entry.testIds.map(
      (id) => headTestsById.get(followId(id))!,
    );

    hardFailureReasons.push(
      ...acceptedProofFailures(
        entry.key,
        evidence,
        proofVerifies(evidence, outcomes) === "not-proof" &&
          !(touched(evidence) && resultsTookProof(evidence, outcomes)),
      ),
    );
  }

  // Deleting an entry from the committed catalogue is an explicit,
  // code-visible behaviour-map change: it requires sign-off, not a dead end.
  const headKeys = new Set(headCatalogue.map((entry) => entry.key));

  const catalogued = new Set([
    ...headKeys,
    ...baseCatalogue.map((entry) => entry.key),
  ]);

  // An unread head catalogue removed nothing anyone could see.
  const removalGaps: CoverageGap[] = baseCatalogue
    .filter((entry) => !unread.headCatalogue && !headKeys.has(entry.key))
    .map((entry) => ({
      severity: "high" as const,
      description: `Accepted behaviour ${entry.key} was removed from the committed catalogue; this behaviour-map change requires sign-off.`,
      behaviourKey: entry.key,
      source: "base" as const,
    }));

  // Which tests a behaviour holds is the deterministic grouping's.
  const referencedHeadIds = new Set(
    deterministic.behaviours.flatMap((item) => item.testIds),
  );

  const referencedBaseIds = new Set(
    deterministic.behaviours.flatMap((item) => item.baseTestIds),
  );

  const catalogueHeadIds = new Set(
    headCatalogue.flatMap((entry) => entry.testIds.map(followId)),
  );

  const catalogueBaseIds = new Set(
    baseCatalogue.flatMap((entry) => entry.testIds),
  );

  // What the assessment itself referenced, after its unknown IDs dropped.
  const assessedHeadIds = new Set(
    reconciled.behaviours.flatMap((item) => item.testIds),
  );

  const assessedBaseIds = new Set(
    reconciled.behaviours.flatMap((item) => item.baseTestIds),
  );

  for (const test of capture.head.tests) {
    if (catalogueHeadIds.has(test.id)) continue;

    if (!referencedHeadIds.has(test.id))
      hardFailureReasons.push([
        `Head E2E test ${test.id} was not mapped to any behaviour.`,
      ]);
    else if (!assessedHeadIds.has(test.id))
      note(
        `The assessment left head E2E test ${test.id} off every behaviour; it is shown as code groups it.`,
      );
  }

  // A base test the head may still hold, unread, is not missing from it,
  // and nor is a deleted one that lost no proof (#620).
  const baseTests = capture.base.tests.filter(
    (test) =>
      !unreadOf.testMayBeUnread(capture, followId(test.id), test) &&
      (headTestsById.has(test.id) || lostProof(capture, test, survives)),
  );

  for (const test of baseTests) {
    if (catalogueBaseIds.has(test.id)) continue;

    if (!referencedBaseIds.has(test.id))
      hardFailureReasons.push([
        `Accepted base E2E test ${test.id} was omitted from the behaviour review.`,
      ]);
    else if (!assessedBaseIds.has(test.id))
      note(
        `The assessment left accepted base E2E test ${test.id} out of its review; policy reviewed it from code.`,
      );
  }

  const assessedIntentOf = intentReviewLookup(assessment.intentReviews);
  const intentOf = intentReviewLookup(deterministic.intentReviews);
  // One rule for the gate's undeclared check and the record's badge.
  const declaredRule = declarationRule(capture, deterministic.behaviours);

  for (const change of capture.testChanges) {
    // The assessment's intent review is a classification it may make, shown
    // on the record; whether the change has matching intent reads the
    // deterministic review (ADR 0002).
    const assessedIntent = assessedIntentOf(change);
    const intent = intentOf(change);

    const label = change.title
      ? `"${change.title}" (${change.path})`
      : (change.testId ?? change.path);

    // The quiet-label gate fix (ADR 0002): a change whose deterministic
    // contract verdict moved no captured proof (renamed or tidied) is not a
    // hard failure merely because the PR does not declare it. It still needs
    // sign-off, because reviewRequired holds for every test change below.
    // Keyed on the verdict computed in code, never on the reviewer's output.
    const contract = contractOf(change, headTestsById, baseTestsById, capture);
    const quiet = contract !== undefined && isQuietVerdict(contract.verdict);

    if (!assessedIntent && intent)
      note(
        `The assessment has no intent review for changed E2E test ${label}; policy judged its intent from code.`,
      );

    if (!intent)
      hardFailureReasons.push([
        `Changed E2E test ${label} has no intent review.`,
      ]);
    else if (
      !quiet &&
      !unread.description &&
      !unread.noDescription &&
      !unreadOf.deletionMayBeUnread(capture, change) &&
      !testFileShell(capture.head.tests, change) &&
      (!declaredRule.declared(change, intent.prMatches) ||
        intent.classification === "undeclared-change")
    ) {
      undeclaredChanges.push(change);
      hardFailureReasons.push([
        `Changed E2E test ${label} has no explicit matching intent in the PR description.`,
        undeclaredDetail(change, undeclaredRead),
      ]);
    }
  }

  hardFailureReasons.push(...unreadFileFailures(capture));

  let provenDeclarations = 0;

  const qualify = declarationQualifier(capture, followId);
  // The tests negative outcomes match, for display: matched once, and only
  // when a negative declaration has no proof.
  let negativeTests: ReturnType<typeof negativeOutcomeTests> | undefined;

  const negativeTest = (declaration: BehaviourDeclaration) => {
    if (!negativeOutcome(declaration)) return undefined;

    negativeTests ??= negativeOutcomeTests(capture, results);

    return negativeTests(declaration);
  };

  for (const declaration of declarations) {
    const carrying = (
      list: ReportBehaviour[],
      keys: Map<ReportBehaviour, string>,
    ) =>
      carryingDeclaration(declaration, list, keys, {
        catalogue: headCatalogue,
        followId,
      });

    // The record marks the declared behaviour it shows, as before.
    const shownDeclared = carrying(behaviours, originalKey);

    if (shownDeclared && !shownDeclared.declaredInPr)
      shownDeclared.declaredInPr = true;
    // Whether the declaration is proven reads the deterministic build only.
    const mapped = carrying(gate.behaviours, gate.originalKey);

    if (mapped && !mapped.declaredInPr) mapped.declaredInPr = true;

    if (mapped && !shownDeclared)
      note(
        `The assessment left out PR-declared behaviour “${declarationStatement(declaration)}”; policy checked it from code.`,
      );

    // The code-based ID, then the one the assessment shows when it differs.
    const named = (behaviour: ReportBehaviour) =>
      shownDeclared && shownDeclared.id !== behaviour.id
        ? `${behaviour.id} (agent: ${shownDeclared.id})`
        : behaviour.id;

    if (!mapped) {
      hardFailureReasons.push([
        `PR-declared behaviour “${declarationStatement(declaration)}” was omitted from the assessment.`,
      ]);
    } else if (
      mapped.mapping !== "complete" &&
      mapped.mapping !== "not-proven-yet" &&
      !(
        touched(mapped.testEvidence) &&
        resultsTookProof(mapped.testEvidence, outcomes)
      )
    ) {
      const proof = unprovenWording(mapped, unread);

      if (proof)
        hardFailureReasons.push(
          declarationFailure(declaration, mapped.mapping, {
            proof,
            refusal:
              mapped.mapping === "missing"
                ? overlapRefusalReason(
                    declaration,
                    capture.head.tests,
                    negativeTest(declaration),
                  )
                : "",
            id: named(mapped),
            qualification: qualify(declaration),
          }),
        );
    } else if (
      !mapped.testEvidence.some((fact) =>
        declarationMatches(declaration, fact, headCatalogue, followId),
      )
    ) {
      // Evidence a reviewer attached must itself speak to the declaration;
      // a complete but unrelated test is not proof of it.
      hardFailureReasons.push([
        `Declared behaviour “${truncateMarkdown(declarationStatement(declaration), 200)}” is mapped to E2E evidence that does not match its wording.`,
        withQualification({ kind: "disagreement" }, qualify(declaration)),
      ]);
    } else if (mapped.mapping === "complete") {
      provenDeclarations++;
    }
  }

  // Only completely proved behaviours belong in the accepted catalogue;
  // partial ones surface as sign-off-able gaps instead of permanent red.
  // These reasons come last, so the pull request's own findings lead.
  const uncatalogued = uncataloguedBehaviours(
    gate.behaviours,
    headKeys,
    (behaviour) =>
      entryWording(behaviour, gate.behaviours, behaviours, catalogued).id,
  );

  hardFailureReasons.push(
    ...catalogueFailures(capture, uncatalogued, catalogueable),
  );

  const headUnparsed = new Set(
    (capture.head.unparsed ?? []).map(
      (entry) => `${entry.path}\0${entry.line}`,
    ),
  );

  const unparsed = [
    ...(capture.head.unparsed ?? []),
    ...(capture.base.unparsed ?? []).filter(
      (entry) => !headUnparsed.has(`${entry.path}\0${entry.line}`),
    ),
  ];

  const captureGaps: CoverageGap[] = unparsed.length
    ? [
        {
          severity: "high",
          description: `Capture could not read ${unparsed.length} test entr${unparsed.length === 1 ? "y" : "ies"} statically; this record may under-count behaviours.`,
          source: "capture",
        },
      ]
    : [];

  // A changed test that does not run is worth saying out loud, whatever its
  // code proves on paper.
  const anyChangedTestIds = new Set(
    capture.testChanges.flatMap((change) => change.testId ?? []),
  );

  const skippedGaps: CoverageGap[] = capture.head.tests
    .filter((fact) => skippedSentence(fact) && anyChangedTestIds.has(fact.id))
    .map((fact) => ({
      severity: "high" as const,
      description: skippedSentence(fact)!,
      source: "capture" as const,
    }));

  // A test whose results say it timed out or failed: one sentence each, a
  // gap and never a hard-failure reason, whether or not
  // the pull request touches it.
  const resultGaps = capture.head.tests.flatMap((fact) => {
    const entry = joined.get(fact.id);

    return entry ? gapsForResult(fact, entry) : [];
  });

  const newlyIgnored = capture.base.newlyIgnored ?? [];

  const ignoredGaps: CoverageGap[] = newlyIgnored.length
    ? [
        {
          severity: "medium",
          description: `This PR's .behaviorproof/config.json newly ignores ${newlyIgnored.length} E2E file${newlyIgnored.length === 1 ? "" : "s"} holding ${newlyIgnored.reduce((sum, item) => sum + item.tests, 0)} test entr${newlyIgnored.reduce((sum, item) => sum + item.tests, 0) === 1 ? "y" : "ies"}; they leave the record by this config change: ${newlyIgnored
            .slice(0, 5)
            .map((item) => item.path)
            .join(", ")}${newlyIgnored.length > 5 ? ", …" : ""}.`,
          source: "capture",
        },
      ]
    : [];

  const codeGaps = [
    ...removalGaps,
    ...retitleGaps,
    ...skippedGaps,
    ...resultGaps,
    ...captureGaps,
    ...ignoredGaps,
  ];

  // Sign-off reads these, never the assessment's gaps, so a gap
  // code finds that the assessment leaves out is listed too: a record that
  // waits always says why. The notes come after every other gap, so the gaps
  // shown before them do not move.
  const deterministicGaps = derivedGaps(
    gate.behaviours,
    gate.originalKey,
    [...deterministic.gaps, ...codeGaps],
    { outcomes, unread },
  );

  const assessedGaps = derivedGaps(
    behaviours,
    originalKey,
    [...assessment.gaps, ...codeGaps],
    { outcomes, unread },
  );

  const listed = new Set(assessedGaps.map((gap) => gap.description));

  const gaps = [
    ...declarationGaps(unreadDeclarations),
    ...assessedGaps,
    ...deterministicGaps.filter((gap) => !listed.has(gap.description)),
    ...notes,
    ...captureNotes,
  ];

  const suite = summariseSuite(capture.head);

  // The summary reads the deterministic build, so the mapping score is the
  // code's figure.
  const complete = gate.behaviours.filter(
    (behaviour) => behaviour.mapping === "complete",
  ).length;

  const partial = gate.behaviours.filter(
    (behaviour) => behaviour.mapping === "partial",
  ).length;

  const missing = gate.behaviours.filter(
    (behaviour) =>
      behaviour.mapping === "missing" || behaviour.mapping === "contradictory",
  ).length;

  const evidence = [
    ...new Map(
      gate.behaviours
        .flatMap((behaviour) => behaviour.testEvidence)
        .map((fact) => [fact.id, fact]),
    ).values(),
  ];

  // Stated intent measured against proven behaviour. Computed after every
  // gate decision above and read by none of them, so a spec can never change
  // a commit status. Absent when the repository states nothing.
  const spec = compareHeadSpec(
    capture.head,
    behaviours
      .filter((behaviour) => headKeys.has(behaviour.key))
      .map((behaviour) => ({
        key: behaviour.key,
        feature: behaviour.feature,
        statement: behaviour.statement,
        complete: behaviour.mapping === "complete",
        tests: behaviour.testEvidence.map(({ path, line, title }) => ({
          path,
          line,
          title,
        })),
      })),
    unreadOf.specNotCompared(capture, (id) => headTestsById.has(followId(id))),
  );

  const fields = failureFields(hardFailureReasons, isAcceptanceReason);
  const failures = fields.hardFailureReasons;

  // The waiting flag (.agents/ARCHITECTURE.md, "While a report waits"): only
  // when results are configured, none are readable, the pull request adds or
  // changes a test that needs results, and nothing hard-fails.
  const waiting =
    results !== undefined &&
    !results.readable &&
    capture.testChanges.some(
      (change) =>
        change.status !== "deleted" &&
        change.testId !== undefined &&
        headTestsById.get(change.testId)?.needsResults === true,
    ) &&
    failures.length === 0;

  const catalogueChanged =
    JSON.stringify(baseCatalogue) !== JSON.stringify(headCatalogue);

  const expectedInventory = Math.max(
    gate.behaviours.length,
    capture.head.tests.length,
    headCatalogue.length,
    declarations.length,
  );

  // Sign-off reads only code facts and the deterministic build, so an
  // agent's behaviours, gaps, intent reviews and notes never ask for it
  // (.agents/ARCHITECTURE.md, "What asks for sign-off"). The
  // deterministic intent reviews cover only test changes, which already ask.
  const literalFindings = findRemovedLiteralAssertions(capture);

  const reviewRequired =
    capture.testChanges.length > 0 ||
    catalogueChanged ||
    gate.behaviours.some((behaviour) => behaviour.change !== "unchanged") ||
    deterministicGaps.length + literalFindings.length > 0 ||
    failures.length > 0 ||
    workflowChanged;

  // Reach is placed after every gate decision above and read by none of
  // them, so a reach map can never change a commit status.
  const reach = placeReach(capture);

  // The record shows the assessment's intent review, or the deterministic one
  // for a change it left out. A changed head test no shown behaviour
  // holds carries its own facts, so the headings still judge it.
  const recordedIntent: AgentAssessment = {
    ...assessment,
    intentReviews: [
      ...assessment.intentReviews,
      ...deterministic.intentReviews.filter((code) => !assessedIntentOf(code)),
    ],
  };

  const idsOf = (list: typeof behaviours) =>
    new Set(list.flatMap((entry) => entry.testEvidence.map((fact) => fact.id)));

  const shownIds = idsOf(behaviours);
  const gateIds = idsOf(gate.behaviours);

  return {
    schemaVersion: 1,
    ...declarationEvidenceFields(capture, {
      declared: declarations.length,
      proven: provenDeclarations,
      unread: unreadDeclarations.length,
    }),
    reviewRequired,
    hardFailure: failures.length > 0,
    ...fields,
    ...noBehaviourChangeField(undeclaredChanges, capture.prBody),
    ...(capture.base.newlyIgnored?.some((item) => item.scriptScope)
      ? {
          scriptsLeftRecord: capture.base.newlyIgnored
            .filter((item) => item.scriptScope)
            .map((item) => item.path),
        }
      : {}),
    ...uncataloguedField(capture, uncatalogued),
    ...literalReportFields(literalFindings),
    ...(waiting ? { waiting: true as const } : {}),
    ...(block ? { results: block } : {}),
    summary: {
      behaviours: expectedInventory,
      complete,
      partial,
      missing: Math.max(missing, expectedInventory - complete - partial),
      changedTests: capture.testChanges.length,
      behaviourOrientation: mean(
        evidence.map((fact) => fact.orientation.score),
      ),
      testReadability: mean(evidence.map((fact) => fact.readability.score)),
      mappingCompleteness: expectedInventory
        ? Math.round((complete / expectedInventory) * 100)
        : 100,
      suite,
    },
    behaviours,
    gaps,
    ...(deterministicGaps.length
      ? { signOffGaps: deterministicGaps.length }
      : {}),
    testChanges: capture.testChanges,
    changeRecords: buildChangeRecords(
      capture,
      recordedIntent,
      behaviours,
      headTestsById,
      {
        tests: baseTestsById,
        // The one rule for a lost behaviour, which the review and the
        // record's sections share (#620).
        removed: removedBehaviourIds(deterministic, capture, survives),
      },
    ).map((record, index) => {
      const codeChanged = reach.codeChanged[index];
      const change = capture.testChanges[index]!;

      const headFact =
        change.status !== "deleted" && change.testId
          ? headTestsById.get(change.testId)
          : undefined;

      const id = change.previousTestId ?? change.testId;

      const edges = lostEdges(
        id,
        capture.base,
        capture.head.tests,
        capture.head.tests.filter(
          (fact) => proofVerifies([fact], outcomes) === "proof",
        ),
      );

      return withRunResult({
        ...record,
        ...declaredRule.record(record, change, intentOf(change)),
        ...stillPinnedField(capture, change, id, outcomes),
        ...(edges ? { edges } : {}),
        ...(codeChanged ? { codeChanged } : {}),
        ...(headFact?.needsResults
          ? { results: outcomes.get(headFact.id) ?? ("no-results" as const) }
          : {}),
        ...(headFact && !shownIds.has(headFact.id) && gateIds.has(headFact.id)
          ? { facts: headFact }
          : {}),
      });
    }),
    intentReviews: withOwnRationales(
      assessment.intentReviews,
      deterministic.intentReviews,
    ),
    unparsed,
    ...(spec ? { spec } : {}),
    // Copied after every gate decision above and read by none of them, so
    // changed code or a changed spec can never change a commit status.
    ...(reach.code ? { code: reach.code } : {}),
    ...changedFileFields(capture),
  };
}
