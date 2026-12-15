import { captureFailureReasons } from "./caps.js";
import { catalogueEvidence } from "./catalogue-change.js";
import { truncateMarkdownQuote } from "./markdown.js";
import { actionWords, sharedWords } from "./outcome-polarity.js";
import {
  declaresNoBehaviourChange,
  parseBehaviourDeclarations,
} from "./pr-body.js";
import { unreadEvidence, type UnreadEvidence } from "./unread-evidence.js";
import { canonical, statement } from "./english.js";
import {
  declarationKey,
  declarationMatches,
  followRetitles,
} from "./deterministic-reviewer.js";
import type {
  AssessedBehaviour,
  BehaviourDeclaration,
  BehaviourReport,
  CaptureArtifact,
  ChangeRecord,
  CatalogueEntry,
  CoverageGap,
  IntentReview,
  ReportBehaviour,
  TestChange,
  TestFact,
} from "./types.js";

export const declarationStatement = (
  declaration: BehaviourDeclaration,
): string => statement(declaration.given, declaration.when, declaration.then);

// Changed head tests a declaration in the PR reaches: each changed test the
// gate's own match takes as a candidate for it (enough of its words), unless
// another changed candidate says every declaration word this one says, and
// more, and one of those more words is in what the sentence says the user
// does or sees (its When or Then). Then the declaration is about that other
// test. So "pays by paypal" reaches only the PayPal test, while "pays by card
// or by paypal" and "pays" reach both, and a word only the Given has, such as
// "checkout", never decides. An untouched test never competes: word sets
// cannot tell "paypal against card" from "checkout against nothing", and a
// false "declared" is the safer mistake (ADR 0025). A catalogue link counts
// through the gate's own assignment.
function reachedTests(capture: CaptureArtifact): Set<string> {
  const catalogue = capture.head.catalogue ?? [];
  const followId = followRetitles(capture);
  const reached = new Set<string>();

  const changed = new Set(
    capture.testChanges.flatMap((change) =>
      change.status !== "deleted" && change.testId ? [change.testId] : [],
    ),
  );

  const tests = capture.head.tests.filter((test) => changed.has(test.id));

  for (const declaration of parseBehaviourDeclarations(capture.prBody)) {
    const acting = actionWords(declaration);

    const candidates = tests
      .filter((test) =>
        declarationMatches(declaration, test, catalogue, followId),
      )
      .map((test) => ({ test, said: sharedWords(declaration, test) }));

    const outmatched = (said: Set<string>) =>
      candidates.some(
        (other) =>
          other.said.size > said.size &&
          [...said].every((word) => other.said.has(word)) &&
          [...other.said].some((word) => !said.has(word) && acting.has(word)),
      );

    for (const { test, said } of candidates)
      if (!outmatched(said)) reached.add(test.id);
  }

  return reached;
}

/**
 * The one rule for whether the PR declares a test change. The gate's
 * undeclared check and the record's badge both read it, so they cannot
 * disagree. `matches` is the deterministic intent review's word match. A
 * change with a head test is declared only when the gate gave the test a
 * declaration, or a declaration reaches it. A deleted test or a test helper
 * keeps the word match. `assessed` is the gate's deterministic assessment.
 */
export function declarationRule(
  capture: CaptureArtifact,
  assessed: AssessedBehaviour[],
) {
  const reached = reachedTests(capture);
  const headIds = new Set(capture.head.tests.map((test) => test.id));

  const given = (testId: string) =>
    assessed.find(
      (behaviour) =>
        behaviour.declaredInPr && behaviour.testIds.includes(testId),
    );

  const headTestOf = (change: TestChange) =>
    change.status !== "deleted" && change.testId && headIds.has(change.testId)
      ? change.testId
      : undefined;

  const declared = (change: TestChange, matches: boolean) => {
    const testId = headTestOf(change);

    return testId === undefined
      ? matches
      : matches && (Boolean(given(testId)) || reached.has(testId));
  };

  return {
    declared,
    // The record's badge, and the declared Now: with no accepted wording
    // that fits, the sentence the gate gave this test (#694).
    record(
      record: ChangeRecord,
      change: TestChange,
      intent: Pick<IntentReview, "prMatches"> | undefined,
    ) {
      const testId = headTestOf(change);
      const sentence = testId === undefined ? undefined : given(testId);
      const isDeclared = declared(change, intent?.prMatches ?? false);

      return {
        declared: isDeclared,
        ...(isDeclared && sentence && record.now?.source === "head-test"
          ? {
              now: {
                statement: statement(
                  sentence.given,
                  sentence.when,
                  sentence.then,
                ),
                source: "assessment" as const,
              },
            }
          : {}),
      };
    },
  };
}

export function declarationWithoutProof(
  declaration: BehaviourDeclaration,
): string {
  const statement = declarationStatement(declaration);

  if (!declaration.statedProof) return statement;

  const end = statement.length - declaration.statedProof.length - 1;

  return statement
    .slice(0, statement.toLowerCase().lastIndexOf("proof", end))
    .trim();
}

// Preserve the gate's declaration lookup for the record and its proof count.
export function carryingDeclaration(
  declaration: BehaviourDeclaration,
  list: ReportBehaviour[],
  keys: Map<ReportBehaviour, string>,
  options: { catalogue: CatalogueEntry[]; followId: (id: string) => string },
): ReportBehaviour | undefined {
  const expected = canonical(
    statement(declaration.given, declaration.when, declaration.then),
  );

  const key = declarationKey(declaration);

  return (
    list.find((behaviour) => canonical(behaviour.statement) === expected) ??
    list.find(
      (behaviour) =>
        keys.get(behaviour) === key &&
        behaviour.testEvidence.some((fact) =>
          declarationMatches(
            declaration,
            fact,
            options.catalogue,
            options.followId,
          ),
        ),
    )
  );
}

function recordedChangedPaths(capture: CaptureArtifact): Set<string> {
  return new Set([
    ...capture.testChanges.flatMap(({ path, previousPath }) => [
      path,
      previousPath ?? path,
    ]),
    ...(capture.codeChanges ?? []).flatMap(({ path, previousPath }) => [
      path,
      previousPath ?? path,
    ]),
    ...(capture.specChanges ?? []).map(({ path }) => path),
    ...(capture.githubChanges ?? []).map(({ path }) => path),
  ]);
}

function scopeUncertain(capture: CaptureArtifact): boolean {
  if (
    capture.changedE2EFile === true ||
    capture.narrowedTestScope ||
    capture.base.newlyIgnored?.length
  )
    return true;

  const headIds = new Set(capture.head.tests.map(({ id }) => id));

  for (const { testId, previousTestId } of capture.testChanges)
    if (previousTestId && testId && headIds.has(testId))
      headIds.add(previousTestId);

  return (
    (capture.changedE2EFile === undefined &&
      declaresNoBehaviourChange(capture.prBody)) ||
    capture.base.tests.some(({ id }) => !headIds.has(id))
  );
}

export function declarationEvidenceFields(
  capture: CaptureArtifact,
  {
    declared,
    proven,
    unread,
  }: { declared: number; proven: number; unread: number },
): Pick<
  BehaviourReport,
  | "declarationProof"
  | "captureIncomplete"
  | "changedEvidenceUnread"
  | "headTestsUnread"
  | "testScopeChanged"
  | "testScopeNarrowed"
  | "catalogueEvidence"
> {
  const changedPaths = recordedChangedPaths(capture);
  const notRead = unreadEvidence(capture);

  const changedUnread =
    notRead.changedTest ||
    [capture.base, capture.head].some((ref) =>
      [...(ref.unparsed ?? []), ...(ref.unreadSpecs ?? [])].some(({ path }) =>
        changedPaths.has(path),
      ),
    );

  return {
    declarationProof: {
      ...(notRead.description
        ? { descriptionUnread: true as const }
        : { declared, proven }),
      ...(unread ? { unread } : {}),
      ...(declaresNoBehaviourChange(capture.prBody) ? { none: true } : {}),
      ...(notRead.noDescription ? { noDescription: true as const } : {}),
    },
    ...(captureFailureReasons(capture).length ||
    capture.changedEvidenceIncomplete
      ? { captureIncomplete: true }
      : {}),
    ...(capture.changedEvidenceUnread || changedUnread
      ? { changedEvidenceUnread: true }
      : {}),
    ...(notRead.headTests ? { headTestsUnread: true } : {}),
    ...(scopeUncertain(capture) ? { testScopeChanged: true } : {}),
    ...(capture.narrowedTestScope ? { testScopeNarrowed: true } : {}),
    ...catalogueEvidenceField(capture, changedPaths, notRead),
  };
}

// A catalogue capture could not read, at either ref, records no change
// against it.
function catalogueEvidenceField(
  capture: CaptureArtifact,
  changedPaths: ReadonlySet<string>,
  unread: UnreadEvidence,
): Pick<BehaviourReport, "catalogueEvidence"> {
  if (unread.headCatalogue || unread.baseCatalogue) return {};

  const catalogue =
    capture.catalogueEvidence ??
    catalogueEvidence(capture.base, capture.head, changedPaths);

  return catalogue.changed || catalogue.newKeys.length
    ? { catalogueEvidence: catalogue }
    : {};
}

const UNPROVEN = {
  partial: "has only partial E2E proof",
  missing: "has no E2E proof",
  contradictory: "has contradictory E2E proof",
} as const;

/**
 * How a declared behaviour without complete proof reads. With no proof found,
 * a changed test capture could not read may hold it, and head tests capture
 * left out may too, so then the record makes no claim at all. With part of
 * the proof found, it names the tests that check that part and the tests
 * capture did not read, which may check the rest, and gives no verdict
 * (#605).
 */
export function unprovenWording(
  {
    mapping,
    testEvidence,
  }: {
    mapping: keyof typeof UNPROVEN | "complete" | "not-proven-yet";
    testEvidence: readonly Pick<TestFact, "title">[];
  },
  unread: UnreadEvidence,
): string | undefined {
  if (mapping === "complete" || mapping === "not-proven-yet") return undefined;

  if (mapping === "contradictory") return UNPROVEN[mapping];

  if (mapping === "partial")
    return unread.headTests || unread.changedTest
      ? partlyChecked(testEvidence, unread)
      : UNPROVEN.partial;

  if (unread.headTests) return undefined;

  return unread.changedTest
    ? `${UNPROVEN.missing} BehaviorProof could read`
    : UNPROVEN.missing;
}

function partlyChecked(
  tests: readonly Pick<TestFact, "title">[],
  unread: UnreadEvidence,
): string {
  const [first] = tests;

  const checkedBy = first
    ? `“${truncateMarkdownQuote(first.title, 120)}”${tests.length > 1 ? ` and ${tests.length - 1} more` : ""}`
    : "the tests BehaviorProof could read";

  const rest = unread.headTests ? "all the head tests" : "another changed test";

  return `is partly checked by ${checkedBy}, and BehaviorProof could not read ${rest}, which may check the rest`;
}

/**
 * A behaviour with no proof found may be proven by tests capture did not
 * read. Its gap then claims no more than the reasons do (#605): with head
 * tests left out, no missing-proof gap at all; with a changed test unread, a
 * declared behaviour has no proof BehaviorProof could read.
 */
export function readableGaps(
  behaviours: ReportBehaviour[],
  unread: UnreadEvidence,
  gaps: CoverageGap[],
): CoverageGap[] {
  if (!unread.headTests && !unread.changedTest) return gaps;

  const unproven = new Map(
    behaviours.flatMap(({ mapping, ...behaviour }) =>
      mapping === "missing" || mapping === "partial"
        ? [[behaviour.key, { ...behaviour, mapping }] as const]
        : [],
    ),
  );

  return gaps.flatMap((gap) => {
    const behaviour =
      gap.behaviourKey === undefined
        ? undefined
        : unproven.get(gap.behaviourKey);

    if (!behaviour) return [gap];

    const proof = unprovenWording(behaviour, unread);

    if (!proof) return [];

    return behaviour.declaredInPr && gap.source === "declared"
      ? [
          {
            ...gap,
            description: `PR-declared behaviour “${behaviour.given} / ${behaviour.when}” ${proof}.`,
          },
        ]
      : [gap];
  });
}

export function declarationGaps(unreadDeclarations: string[]): CoverageGap[] {
  // Unread prose must stay visible without asking for sign-off on its own.
  return unreadDeclarations.length
    ? [
        {
          severity: "medium",
          source: "declared",
          description: `${unreadDeclarations.length} ${unreadDeclarations.length === 1 ? "line under Behaviour changes is" : "lines under Behaviour changes are"} not Given/When/Then and ${unreadDeclarations.length === 1 ? "was not read as a declaration" : "were not read as declarations"}: ${unreadDeclarations
            .slice(0, 5)
            .map((line) => `“${truncateMarkdownQuote(line, 200)}”`)
            .join("; ")}${unreadDeclarations.length > 5 ? "; …" : ""}.`,
        },
      ]
    : [];
}
