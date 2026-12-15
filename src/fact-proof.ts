import { joinResults, type JoinedOutcome } from "./results.js";
import type {
  BehaviourReport,
  CaptureArtifact,
  TestFact,
  SuiteRef,
  ChangeRecord,
  ProvedNothing,
} from "./types.js";

// A script run supplies its action. Only asserted outcomes count as proof;
// guard-only and exported-root facts stay visible without proof (ADR 0019).
export function actsAndAsserts(fact: TestFact): boolean {
  return (
    !fact.guardOutcomesOnly &&
    fact.assertions.length > 0 &&
    (fact.kind === "script" || fact.interactions.length > 0)
  );
}

// A change record's test, as `entryProof` (src/policy.ts) judges it: its
// evidence on a shown behaviour, or else the record's own facts.
export function entryFact(
  report: Pick<BehaviourReport, "behaviours" | "testChanges" | "changeRecords">,
  record: ChangeRecord,
): TestFact | undefined {
  const testId =
    report.testChanges[report.changeRecords.indexOf(record)]?.testId;

  return testId === undefined
    ? undefined
    : (report.behaviours
        .flatMap((behaviour) => behaviour.testEvidence)
        .find((evidence) => evidence.id === testId) ?? record.facts);
}

// The static rule: a test that runs, acts on the product and asserts the
// outcome. A test that does not run, or may not, proves nothing.
export function staticProof(fact: TestFact): boolean {
  return missingProof(fact) === undefined;
}

/**
 * Why a test cannot prove at base, as the evidence shows it, without
 * guessing the cause (#678). Undefined when it passes the static rule.
 */
export function missingProof(fact: TestFact): ProvedNothing | undefined {
  if (fact.skipped) return "skipped";

  if (fact.skipUnknown) return "skip-unknown";

  // With no assertion at all, it never checked a result, guard or not.
  if (fact.guardOutcomesOnly && fact.assertions.length)
    return fact.assertions.every((name) => name === "failure guard")
      ? "failure-guards"
      : "uncalled-exports";
  const acts = fact.kind === "script" || fact.interactions.length > 0;
  const checks = fact.assertions.length > 0;

  if (acts && checks) return undefined;

  return acts ? "no-check" : checks ? "no-action" : "no-action-or-check";
}

export type ProofAnswer = "proof" | "not-proof" | "not-proven-yet";

/** Each captured test ID that needs results, with its joined outcome. */
export type ResultOutcomes = ReadonlyMap<string, JoinedOutcome>;

// A behaviour is proven when a test passes the static rule and, if it needs
// results, its results show it passed; with no results it is not proven yet
// (.agents/ARCHITECTURE.md, "Not proven yet"). One rule, read by the gate,
// the `compare` command and the reviewer's ranking of matching tests, so
// the record and the terminal can never disagree about which behaviours
// are proven.
export function proofVerifies(
  evidence: TestFact[],
  outcomes?: ResultOutcomes,
): ProofAnswer {
  let pending = false;

  for (const fact of evidence) {
    if (!staticProof(fact)) continue;

    if (!fact.needsResults) return "proof";
    const outcome = outcomes?.get(fact.id) ?? "no-results";

    if (outcome === "passed") return "proof";

    if (outcome === "no-results") pending = true;
  }

  return pending ? "not-proven-yet" : "not-proof";
}

/** Test results as policy reads them, when there are any. */
export type TestResults = Parameters<typeof joinResults>[1] | undefined;

// The joined outcome of each test that needs results: what the gate reads.
export function resultOutcomes(
  tests: readonly TestFact[],
  results: TestResults,
): ResultOutcomes {
  return new Map(
    joinResults(tests, results ?? { readable: false })
      .joined.filter((entry) => entry.readByPolicy)
      .map((entry) => [entry.testId, entry.outcome]),
  );
}

export function factEdges(fact: TestFact): ("UI" | "Event" | "API")[] {
  if (fact.path.endsWith(".feature")) return fact.edges ?? [];

  if (fact.kind === "script" || fact.path.endsWith(".py")) return [];

  return ["UI"];
}

export function lostEdges(
  id: string | undefined,
  baseRef: SuiteRef,
  headTests: TestFact[],
  headProof: TestFact[],
): ChangeRecord["edges"] {
  const entry = baseRef.catalogue?.find((item) =>
    item.testIds.includes(id ?? ""),
  );

  if (!entry) return undefined;

  const base = baseRef.tests.filter((fact) => entry.testIds.includes(fact.id));

  if (!base.some((fact) => fact.path.endsWith(".feature"))) return undefined;

  const kept = [
    ...new Set(
      headProof
        .filter((fact) => entry.testIds.includes(fact.id))
        .flatMap(factEdges),
    ),
  ];

  const declared = headTests
    .filter((fact) => entry.testIds.includes(fact.id))
    .flatMap(factEdges);

  const lost = [...new Set(base.flatMap(factEdges))].filter(
    (edge) => !declared.includes(edge),
  );

  return lost.length ? { lost, kept } : undefined;
}

// Each test fact field, decided once: true when it is evidence of what the
// test does or checks, so an identical test must match it. Identity,
// location, display and grading fields stay out, and so does run state
// (skipped, skipUnknown, needsResults), which `survives` checks. tsc fails
// when a field is added to TestFact without a decision here.
const PROOF_FIELDS: Record<keyof TestFact, boolean> = {
  kind: true,
  preferredOutcomes: true,
  preconditions: true,
  productionModules: true,
  importedModules: true,
  outcomeChecks: true,
  guardOutcomesOnly: true,
  id: false,
  path: false,
  line: false,
  title: false,
  suite: false,
  testClass: false,
  interactions: true,
  assertions: true,
  assertionCounts: true,
  semanticLocators: true,
  steps: true,
  setup: true,
  stepCounts: true,
  stepHelpers: false,
  expectations: true,
  literalLines: false,
  unphrasedOutcomes: true,
  orientation: false,
  readability: false,
  sourceHash: false,
  skipped: false,
  skipUnknown: false,
  source: false,
  edges: true,
  needsResults: false,
  keyTag: false,
  proposedKey: false,
  wording: false,
  keyTagIgnored: false,
};

function isProofField(field: string): field is keyof TestFact {
  return Object.hasOwn(PROOF_FIELDS, field);
}

const PROOF_KEYS = Object.keys(PROOF_FIELDS)
  .filter(isProofField)
  .filter((field) => PROOF_FIELDS[field]);

// Compare the evidence before treating a missing test as a lost behaviour.
// Capture may omit a field or write it empty (`productionModules: []` for a
// test whose only import is an empty helper); both say the same.
export function proofSignature(fact: TestFact): string {
  return JSON.stringify(PROOF_KEYS.map((field) => evidence(fact[field])));
}

function evidence(value: TestFact[keyof TestFact]) {
  if (value === undefined) return null;

  if (Array.isArray(value)) return value.length ? value : null;

  return value;
}

// What every deleted test is judged against, built once per capture and
// shared by the review, policy and the record (#678): head tests by ID and
// by proof signature, and every test ID an accepted entry names.
type HeadIndex = {
  byId: Map<string, TestFact>;
  bySignature: Map<string, TestFact[]>;
  accepted: Set<string>;
};

const headIndexes = new WeakMap<CaptureArtifact, HeadIndex>();

export function headIndex(capture: CaptureArtifact): HeadIndex {
  const known = headIndexes.get(capture);

  if (known) return known;
  const byId = new Map<string, TestFact>();
  const bySignature = new Map<string, TestFact[]>();

  for (const fact of capture.head.tests) {
    if (!byId.has(fact.id)) byId.set(fact.id, fact);
    const signature = proofSignature(fact);
    const group = bySignature.get(signature);

    if (group) group.push(fact);
    else bySignature.set(signature, [fact]);
  }

  const accepted = new Set(
    [
      ...(capture.base.catalogue ?? []),
      ...(capture.head.catalogue ?? []),
    ].flatMap((entry) => entry.testIds),
  );

  const index = { byId, bySignature, accepted };

  headIndexes.set(capture, index);

  return index;
}
