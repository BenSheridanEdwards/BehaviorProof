import {
  actsAndAsserts,
  proofVerifies,
  resultOutcomes,
  headIndex,
  proofSignature,
  staticProof,
  type ProofAnswer,
  type ResultOutcomes,
  type TestResults,
} from "./fact-proof.js";
import {
  DECLARATION_MATCH_PERCENT,
  declaredOutcome,
  negativeOutcome,
  negativeOverlap,
  overlap,
  wordScore,
} from "./outcome-polarity.js";
import { scriptWording } from "./script-wording.js";
import { createHash } from "node:crypto";

import { compareTestContract as verdictOf, withRunResult } from "./contract.js";
import { UNDESCRIBED_OUTCOME, count, statement } from "./english.js";
import {
  parseBehaviourDeclarations,
  parseE2ESupportChanges,
} from "./pr-body.js";
import type {
  AgentAssessment,
  AssessedBehaviour,
  BehaviourDeclaration,
  CaptureArtifact,
  CatalogueEntry,
  ContractDelta,
  IntentReview,
  TestFact,
} from "./types.js";
import { testMayBeUnread } from "./unread-evidence.js";

export { DECLARATION_MATCH_PERCENT } from "./outcome-polarity.js";

function canonicalStatement(
  given: string,
  when: string,
  then: string[],
): string {
  return `given ${given} when ${when} then ${then.join(" and ")}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// Code-owned mapping: when the head catalogue carries an entry whose accepted
// wording equals the PR declaration, its approved test IDs are the proof, no
// title-word guessing needed. Word overlap remains the fallback for
// declarations the catalogue does not know yet.
export function declaredTestIds(
  declaration: BehaviourDeclaration,
  headCatalogue: CatalogueEntry[],
  followId: (id: string) => string = (id) => id,
): Set<string> {
  // The PR's Proof note is not part of the accepted wording.
  const expected = canonicalStatement(declaration.given, declaration.when, [
    declaredOutcome(declaration),
  ]);

  return new Set(
    headCatalogue
      .filter(
        (entry) =>
          canonicalStatement(entry.given, entry.when, entry.then) === expected,
      )
      .flatMap((entry) => entry.testIds.map(followId)),
  );
}

export function declarationMatches(
  declaration: BehaviourDeclaration,
  test: TestFact,
  headCatalogue: CatalogueEntry[],
  followId: (id: string) => string = (id) => id,
): boolean {
  return (
    declaredTestIds(declaration, headCatalogue, followId).has(test.id) ||
    overlap(declaration, test) >= DECLARATION_MATCH_PERCENT / 100
  );
}

// Exported so policy can recognise the behaviour a declaration produced
// after catalogue identity has replaced its key and wording.
export function declarationKey(declaration: BehaviourDeclaration): string {
  return createHash("sha256")
    .update(
      `${declaration.given}\0${declaration.when}\0${declaration.then.join("\0")}`,
    )
    .digest("hex")
    .slice(0, 16);
}

// A matching test that proves the declaration outranks one still waiting
// for results, which outranks one that cannot prove it: a skipped test, or
// one whose results failed.
const PROOF_RANK = { proof: 2, "not-proven-yet": 1, "not-proof": 0 } as const;

// `score` is how well a declaration's words match a test: `overlap` for
// proof, and the record's display-only score for a negative outcome.
function matchDeclarations(
  declarations: BehaviourDeclaration[],
  capture: CaptureArtifact,
  followId: (id: string) => string,
  results: TestResults,
  score: typeof overlap = overlap,
): { ids: string[]; shared: boolean }[] {
  const headTests = capture.head.tests;
  const headCatalogue = capture.head.catalogue ?? [];
  const outcomes = resultOutcomes(headTests, results);

  const exact = declarations.map((declaration) => [
    ...declaredTestIds(declaration, headCatalogue, followId),
  ]);

  const candidates = declarations.map((declaration, index) =>
    exact[index]?.length
      ? []
      : headTests
          .flatMap((test) => {
            const words = score(declaration, test);

            return words >= DECLARATION_MATCH_PERCENT / 100
              ? [
                  {
                    test,
                    score: words,
                    verifies: PROOF_RANK[proofVerifies([test], outcomes)],
                    title: wordScore(declaration, {
                      ...test,
                      suite: [],
                      steps: [],
                      expectations: [],
                    }),
                  },
                ]
              : [];
          })
          // Ranked by the gate's proof rule first, so partial proof is
          // reported only when no matching test verifies the declaration.
          .sort(
            (a, b) =>
              b.verifies - a.verifies ||
              b.score - a.score ||
              b.title - a.title ||
              a.test.path.localeCompare(b.test.path) ||
              a.test.line - b.test.line,
          ),
  );

  const owners = new Map<string, number>();
  const locked = new Set<string>();
  let verifyingOnly = true;

  // The candidates this pass may use: in the first pass only those that
  // verify, and never a test the first pass gave a declaration.
  const usable = (index: number) =>
    (candidates[index] ?? []).filter(
      ({ test, verifies }) =>
        !locked.has(test.id) &&
        (!verifyingOnly || verifies === PROOF_RANK.proof),
    );

  const assign = (index: number, seen: Set<string>): boolean => {
    const free = usable(index).find(
      ({ test }) => !owners.has(test.id) && !seen.has(test.id),
    );

    if (free) {
      seen.add(free.test.id);
      owners.set(free.test.id, index);

      return true;
    }

    for (const { test } of usable(index)) {
      if (seen.has(test.id)) continue;

      seen.add(test.id);

      const owner = owners.get(test.id);

      if (owner === undefined || assign(owner, seen)) {
        owners.set(test.id, index);

        return true;
      }
    }

    return false;
  };

  // The best score, wherever verification ranked that candidate.
  const best = (index: number): number =>
    Math.max(0, ...(candidates[index] ?? []).map(({ score }) => score));

  const order = declarations
    .map((_, index) => index)
    .sort((a, b) => best(b) - best(a) || a - b);

  // First every declaration that can gets a test that verifies it; then
  // the rest share out what is left, so a skipped or failed test never
  // takes the place of a verifying one another declaration needed.
  for (const index of order) assign(index, new Set());

  for (const id of owners.keys()) locked.add(id);
  verifyingOnly = false;

  const assigned = new Set(owners.values());

  for (const index of order) if (!assigned.has(index)) assign(index, new Set());

  return exact.map((ids, index) => {
    if (ids.length) return { ids, shared: false };

    const own = [...owners].find(([, owner]) => owner === index);

    const id = own?.[0] ?? candidates[index]?.[0]?.test.id;

    return { ids: id ? [id] : [], shared: !own && !!id };
  });
}

// For the record's line only, never proof: the head test each declaration
// with a negative outcome would match if its words could prove it. Main's
// ranking (#613) and one-to-one assignment choose it, with every other
// declaration matched as for proof. A declaration the catalogue links, or
// whose matching test is skipped or failed, names none.
export function negativeOutcomeTests(
  capture: CaptureArtifact,
  results?: TestResults,
): (declaration: BehaviourDeclaration) => TestFact | undefined {
  const declarations = parseBehaviourDeclarations(capture.prBody);
  const headCatalogue = capture.head.catalogue ?? [];
  const followId = followRetitles(capture);
  const outcomes = resultOutcomes(capture.head.tests, results);

  const matched = matchDeclarations(
    declarations,
    capture,
    followId,
    results,
    (declaration, test) =>
      negativeOutcome(declaration)
        ? negativeOverlap(declaration, test)
        : overlap(declaration, test),
  );

  const named = new Map<string, TestFact>();

  for (const [index, declaration] of declarations.entries()) {
    if (
      !negativeOutcome(declaration) ||
      declaredTestIds(declaration, headCatalogue, followId).size
    )
      continue;

    const id = matched[index]?.ids[0];
    const test = capture.head.tests.find((fact) => fact.id === id);
    const key = declarationKey(declaration);

    if (
      test &&
      !named.has(key) &&
      proofVerifies([test], outcomes) !== "not-proof"
    )
      named.set(key, test);
  }

  return (declaration) => named.get(declarationKey(declaration));
}

function fromDeclaration(
  declaration: BehaviourDeclaration,
  headTests: TestFact[],
  baseTests: TestFact[],
  headCatalogue: CatalogueEntry[],
  followId: (id: string) => string,
): AssessedBehaviour {
  const baseMatches = baseTests.filter((baseTest) =>
    headTests.some(
      (headTest) =>
        headTest.path === baseTest.path && headTest.title === baseTest.title,
    ),
  );

  const complete = headTests.some(actsAndAsserts);

  return {
    key: declarationKey(declaration),
    feature: "PR-declared behaviour",
    given: declaration.given,
    when: declaration.when,
    then: declaration.then,
    baseTestIds: baseMatches.map((test) => test.id),
    testIds: headTests.map((test) => test.id),
    mapping: complete ? "complete" : headTests.length ? "partial" : "missing",
    confidence: complete ? "medium" : "high",
    change: "added",
    declaredInPr: true,
    rationale: complete
      ? headTests.some((test) =>
          declaredTestIds(declaration, headCatalogue, followId).has(test.id),
        )
        ? "The committed catalogue maps this declared wording to approved test IDs with interaction and assertion evidence."
        : "A deterministic title match found interaction and assertion evidence; agent review can refine the mapping."
      : "No deterministic evidence completely proves this PR-declared behaviour.",
  };
}

type EnglishFromFactResult = {
  given: string;
  when: string;
  then: string[];
};

// The default English comes from what the test actually does — its opening
// navigation, its title, and its asserted outcomes — never from invented
// product wording. Accepted catalogue wording supersedes this when present.
export function englishFromFact(test: TestFact): EnglishFromFactResult {
  if (test.kind === "script") return scriptWording(test);

  const opens = test.steps.find(
    (step) =>
      step.startsWith('opens "') ||
      step.startsWith("opens a page computed from "),
  );

  const clauses: string[] = [];

  if (test.setup?.length)
    clauses.push(
      `the ${/\.(?:py|swift)$/i.test(test.path) ? "app" : "page"} is set up by ${test.setup.map((name) => (name.includes("`") ? name : `\`${name}\``)).join(" and ")}`,
    );

  if (opens) clauses.push(`the user starts at ${opens.slice("opens ".length)}`);
  const given = clauses.join(" and ") || "the test preconditions are satisfied";

  const then = test.expectations.length
    ? test.expectations
    : [UNDESCRIBED_OUTCOME];

  return { given, when: test.title, then };
}

function inferredFromHead(
  test: TestFact,
  baseTest: TestFact | undefined,
): AssessedBehaviour {
  const mapped = actsAndAsserts(test);
  const english = test.wording ?? englishFromFact(test);

  return {
    key: `test:${test.path}:${test.title}`,
    feature: test.suite.at(-1) ?? "E2E journey",
    ...english,
    baseTestIds: baseTest ? [baseTest.id] : [],
    testIds: [test.id],
    mapping: mapped ? "complete" : "partial",
    confidence: "low",
    change: baseTest
      ? baseTest.title === test.title
        ? "unchanged"
        : "modified"
      : "added",
    declaredInPr: false,
    rationale: test.wording
      ? "Wording is the scenario’s own text, proposed until accepted."
      : test.expectations.length
        ? "Wording derived from the test's own actions and assertions; accept it into the catalogue to make it durable."
        : "Deterministic fallback derived this candidate from the test title; agent review is needed for product wording.",
  };
}

function scriptProofReason(test: TestFact): string {
  return test.assertions.some((name) => name !== "failure guard")
    ? "only exposes exported functions, with no call from the script"
    : "is not proof because it only has failure guards, no asserted outcome";
}

function assertsWithNodeAssert(test: TestFact): boolean {
  return test.orientation.deductions.some(
    (deduction) =>
      deduction.principle === "P3" && deduction.reason.includes("node:assert"),
  );
}

function proofGap(test: TestFact, title: string): string {
  if (
    test.interactions.length > 0 &&
    test.assertions.length === 0 &&
    assertsWithNodeAssert(test)
  ) {
    return `BehaviorProof can't read the node:assert checks in test “${title}” yet, so it can't say which outcome the test proves.`;
  }

  return `Test “${title}” ${missingHalf(test)}, so it does not prove a behaviour yet.`;
}

function missingHalf(test: TestFact): string {
  if (test.guardOutcomesOnly) return scriptProofReason(test);

  if (test.kind === "script") return "has no asserted outcome";
  const action = test.interactions.length > 0;
  const outcome = test.assertions.length > 0;

  const unread = assertsWithNodeAssert(test)
    ? " (it asserts with node:assert, which capture does not read)"
    : "";

  if (unread)
    return action ? unread.trim() : `never does anything as the user${unread}`;

  if (!action && !outcome)
    return `never does anything as the user and never checks a result${unread}`;

  return action
    ? `never checks a result${unread}`
    : "never does anything as the user";
}

function removedFromBase(test: TestFact): AssessedBehaviour {
  return {
    key: `test:${test.path}:${test.title}`,
    feature: test.suite.at(-1) ?? "E2E journey",
    given: "the accepted base test preconditions are satisfied",
    when: test.title,
    then: test.expectations.length ? test.expectations : [UNDESCRIBED_OUTCOME],
    baseTestIds: [test.id],
    testIds: [],
    mapping: "missing",
    confidence: "high",
    change: "removed",
    declaredInPr: false,
    rationale:
      "The accepted base test has no matching head test; deterministic review cannot prove that its behaviour was preserved elsewhere.",
  };
}

function isSupportOnlyChange(change: CaptureArtifact["testChanges"][number]) {
  return (
    change.testId?.startsWith("file:") ||
    /(?:^|\/)capture(?:[-.])/.test(change.path)
  );
}

function groupTests(
  tests: TestFact[],
  field: (test: TestFact) => string,
): (value: string | undefined) => TestFact[] {
  const groups = new Map<string, TestFact[]>();

  for (const test of tests) {
    const key = field(test);
    const group = groups.get(key);

    if (group) group.push(test);
    else groups.set(key, [test]);
  }

  return (value) => (value === undefined ? [] : (groups.get(value) ?? []));
}

/** The head test a catalogue test ID resolves to, when it proves. */
export type ProvenBy = (id: string) => TestFact | undefined;

/**
 * The head test that still proves the accepted entry `key`, or every entry
 * without one, after its test `baseId` left the head (#605). The entries are
 * the ones that name `baseId` in the base or the head catalogue, so a pull
 * request that also accepts the regenerated catalogue, dropping the ID, still
 * finds them. Under each key, another test the head entry names must be one
 * `proves` returns. Undefined when an entry has none left, or none at head.
 */
export function stillProvenBy(
  capture: CaptureArtifact,
  baseId: string,
  proves: ProvenBy,
  key?: string,
): TestFact | undefined {
  const head = capture.head.catalogue ?? [];

  const keys = acceptedKeys(capture, baseId).filter(
    (each) => key === undefined || each === key,
  );

  const survivors = keys.map((each) =>
    head
      .find((entry) => entry.key === each)
      ?.testIds.filter((id) => id !== baseId)
      .map(proves)
      .find(Boolean),
  );

  return survivors.every(Boolean) ? survivors[0] : undefined;
}

/**
 * The keys of the accepted entries, base first, that name `baseId` in the
 * base or the head catalogue (#605). Each is decided on its own (#678).
 */
export function acceptedKeys(
  capture: CaptureArtifact,
  baseId: string,
): string[] {
  return [
    ...new Set(
      [
        ...(capture.base.catalogue ?? []),
        ...(capture.head.catalogue ?? []),
      ].flatMap((entry) => (entry.testIds.includes(baseId) ? [entry.key] : [])),
    ),
  ];
}

/**
 * Policy's rule for a head test that keeps a behaviour proven now: it proves
 * statically and, when it needs results, they passed. A test still waiting
 * for results proves nothing yet, as the catalogue check rules (#605, #678).
 * `answer` "not-proven-yet" finds only a test still waiting, to name what
 * the record waits on. Retitled IDs follow capture.
 */
export function headSurvivors(
  capture: CaptureArtifact,
  outcomes: ResultOutcomes,
  answer: ProofAnswer = "proof",
): ProvenBy {
  const followId = followRetitles(capture);
  const { byId } = headIndex(capture);

  return (id) => {
    const fact = byId.get(followId(id));

    return fact && proofVerifies([fact], outcomes) === answer
      ? fact
      : undefined;
  };
}

/**
 * The one rule for a base test that left the head (#620, #678): the head
 * test that proves its behaviour now, under its ID or a retitle; through its
 * accepted entries when it has any (#605); otherwise one with the same test
 * body, actions and outcomes: an equal proof signature and an equal
 * `sourceHash`, which covers the body and local helpers but not the title.
 * Without a hash on both sides a look-alike vouches for nothing, and neither
 * does a shared title alone. Undefined when none does. A test that could not
 * prove at base keeps nothing proven.
 */
export function keptBy(
  capture: CaptureArtifact,
  base: TestFact,
  survives: ProvenBy,
): TestFact | undefined {
  if (!staticProof(base)) return undefined;
  const index = headIndex(capture);

  if (index.accepted.has(base.id))
    return survives(base.id) ?? stillProvenBy(capture, base.id, survives);

  return (
    survives(base.id) ??
    index.bySignature
      .get(proofSignature(base))
      ?.find(
        (fact) =>
          survives(fact.id) === fact &&
          Boolean(base.sourceHash) &&
          fact.sourceHash === base.sourceHash,
      )
  );
}

/** Whether a base test the head no longer holds took its proof with it. */
export function lostProof(
  capture: CaptureArtifact,
  base: TestFact,
  survives: ProvenBy,
): boolean {
  return staticProof(base) && !keptBy(capture, base, survives);
}

function removedTests(
  capture: CaptureArtifact,
  paired: Set<string>,
  results: TestResults,
): AssessedBehaviour[] {
  const outcomes = resultOutcomes(capture.head.tests, results);
  const survives = headSurvivors(capture, outcomes);
  const headIds = new Set(capture.head.tests.map((test) => test.id));

  // A base test still at head is the same test, whatever it proves now. One
  // the head may still hold, unread, is not removed either.
  return capture.base.tests
    .filter(
      (fact) =>
        !headIds.has(fact.id) &&
        !testMayBeUnread(capture, fact.id, fact) &&
        !paired.has(fact.id) &&
        lostProof(capture, fact, survives),
    )
    .map(removedFromBase);
}

// The removed behaviours' base tests that lost their proof, by `lostProof`.
export function removedBehaviourIds(
  assessment: AgentAssessment,
  capture: CaptureArtifact,
  survives: ProvenBy,
): Set<string> {
  const baseById = new Map(capture.base.tests.map((fact) => [fact.id, fact]));

  const lost = (id: string) => {
    const fact = baseById.get(id);

    return fact !== undefined && lostProof(capture, fact, survives);
  };

  return new Set(
    assessment.behaviours
      .filter(({ change }) => change === "removed")
      .flatMap(({ baseTestIds }) => baseTestIds.filter(lost)),
  );
}

function orderSharedDeclarations(
  declarations: BehaviourDeclaration[],
  matched: ReturnType<typeof matchDeclarations>,
) {
  const ordered = declarations.map((declaration, index) => ({
    declaration,
    match: matched[index]!,
  }));

  return [
    ...ordered.filter(({ match }) => !match.shared),
    ...ordered.filter(({ match }) => match.shared),
  ];
}

// A catalogue entry may still name the base ID of a test this PR retitled;
// capture's pairing says which head test that now is.
export function followRetitles(
  capture: CaptureArtifact,
): (id: string) => string {
  const retitled = new Map<string, string>();

  for (const change of capture.testChanges)
    if (change.previousTestId && change.testId)
      retitled.set(change.previousTestId, change.testId);
  const headIds = new Set(capture.head.tests.map((test) => test.id));

  return (id) => (headIds.has(id) ? id : (retitled.get(id) ?? id));
}

// `results` are the test results policy reads, when there are any, so a
// matching test whose results failed never hides one that passed.
export function reviewDeterministically(
  capture: CaptureArtifact,
  results?: TestResults,
): AgentAssessment {
  const declarations = parseBehaviourDeclarations(capture.prBody);
  const supportChanges = parseE2ESupportChanges(capture.prBody);
  const headCatalogue = capture.head.catalogue ?? [];
  const followId = followRetitles(capture);

  const matched = matchDeclarations(declarations, capture, followId, results);

  const ordered = orderSharedDeclarations(declarations, matched);

  const declaredBehaviours = ordered.map(({ declaration, match }) =>
    fromDeclaration(
      declaration,
      capture.head.tests.filter((test) => match.ids.includes(test.id)),
      capture.base.tests,
      headCatalogue,
      followId,
    ),
  );

  const declaredTestIds = new Set(
    declaredBehaviours.flatMap((behaviour) => behaviour.testIds),
  );

  const headById = groupTests(capture.head.tests, (test) => test.id);
  const headByTitle = groupTests(capture.head.tests, (test) => test.title);
  const headByPath = groupTests(capture.head.tests, (test) => test.path);
  const baseById = groupTests(capture.base.tests, (test) => test.id);
  const baseByTitle = groupTests(capture.base.tests, (test) => test.title);
  const baseByPath = groupTests(capture.base.tests, (test) => test.path);

  // Paths never hold a NUL, so the first one splits path from title.
  const baseByPathTitle = groupTests(
    capture.base.tests,
    (test) => `${test.path}\0${test.title}`,
  );

  // Capture already paired retitled and renamed tests (previousTestId); the
  // reviewer honours that pairing so a retitle is one evolving behaviour,
  // never a lost one plus a new one.
  const pairedBaseId = new Map<string, string>();

  for (const change of capture.testChanges)
    if (change.testId && change.previousTestId)
      pairedBaseId.set(change.testId, change.previousTestId);

  const baseFor = (test: TestFact): TestFact | undefined => {
    const pairedId = pairedBaseId.get(test.id);

    return (
      (pairedId ? baseById(pairedId)[0] : undefined) ??
      baseByPathTitle(`${test.path}\0${test.title}`)[0]
    );
  };

  const undeclared = capture.head.tests.filter(
    (test) => !declaredTestIds.has(test.id),
  );

  const holder = (test: TestFact): CatalogueEntry | undefined =>
    headCatalogue.find((entry) =>
      entry.testIds.some((id) => followId(id) === test.id),
    );

  const tagGroups = new Map<string, TestFact[]>();

  for (const test of undeclared) {
    if (test.keyTag && (!holder(test) || holder(test)?.key === test.keyTag))
      tagGroups.set(test.keyTag, []);
  }

  const groupFor = new Map<string, string>();

  for (const test of undeclared) {
    const key = holder(test)?.key ?? test.keyTag;
    const group = key === undefined ? undefined : tagGroups.get(key);

    if (group && key !== undefined) {
      group.push(test);
      groupFor.set(test.id, key);
    }
  }

  const headBehaviours = [
    ...declaredBehaviours,
    ...undeclared.flatMap((test): AssessedBehaviour[] => {
      const key = groupFor.get(test.id);

      if (key === undefined) return [inferredFromHead(test, baseFor(test))];
      const members = tagGroups.get(key)!;

      if (members[0] !== test) return [];
      const bases = members.flatMap((member) => baseFor(member) ?? []);

      return [
        {
          ...inferredFromHead(test, baseFor(test)),
          key: `tag:${key}`,
          testIds: members.map((member) => member.id),
          baseTestIds: bases.map((base) => base.id),
          mapping: members.some(actsAndAsserts) ? "complete" : "partial",
          change: members.every(
            (member) => baseFor(member)?.title === member.title,
          )
            ? "unchanged"
            : bases.length === 0
              ? "added"
              : "modified",
          rationale: test.wording
            ? `The scenarios share the @key:${key} tag. Wording is the first scenario’s own text, proposed until accepted.`
            : `The scenarios share the @key:${key} tag.`,
        },
      ];
    }),
  ];

  const removedBehaviours = removedTests(
    capture,
    new Set(pairedBaseId.values()),
    results,
  );

  const behaviours = [...headBehaviours, ...removedBehaviours];

  const gaps = behaviours.flatMap((behaviour) => {
    if (behaviour.mapping === "complete") return [];

    const gap = {
      severity: behaviour.declaredInPr
        ? ("high" as const)
        : ("medium" as const),
      description: behaviour.declaredInPr
        ? `PR-declared behaviour “${behaviour.given} / ${behaviour.when}” lacks complete E2E evidence.`
        : behaviour.change === "removed"
          ? `Deleted test “${behaviour.when}” proved a behaviour that nothing in the head suite proves now.`
          : (() => {
              const fact = headById(behaviour.testIds[0])[0];

              return fact
                ? proofGap(fact, behaviour.when)
                : `Test “${behaviour.when}” never does anything as the user or never checks a result, so it does not prove a behaviour yet.`;
            })(),
      behaviourKey: behaviour.key,
      source: behaviour.declaredInPr
        ? ("declared" as const)
        : behaviour.change === "removed"
          ? ("base" as const)
          : ("inferred" as const),
    };

    return [gap];
  });

  // The results policy reads, so a test whose results say it did not run
  // gets the same contract here as on its change record.
  const outcomes = resultOutcomes(capture.head.tests, results);

  return {
    behaviours,
    gaps,
    intentReviews: capture.testChanges.map((change) => {
      const candidateTests = [
        ...headById(change.testId),
        ...headByTitle(change.title),
        ...(change.testId ? [] : headByPath(change.path)),
        ...baseById(change.previousTestId),
        ...baseById(change.testId),
        ...baseByTitle(change.previousTitle),
        ...(change.previousTestId
          ? []
          : baseByPath(change.previousPath ?? change.path)),
      ];

      const prMatches =
        candidateTests.some((test) =>
          declarations.some((declaration) =>
            declarationMatches(declaration, test, headCatalogue, followId),
          ),
        ) ||
        Boolean(
          isSupportOnlyChange(change) &&
            supportChanges.some((description) =>
              description.includes(change.path),
            ),
        );

      const before = baseById(change.previousTestId ?? change.testId)[0];
      const after = headById(change.testId)[0];

      const read =
        before &&
        after &&
        (change.status === "modified" || change.status === "renamed")
          ? verdictOf(before, after, change.scriptCodeChanged, capture)
          : undefined;

      const contract =
        read &&
        withRunResult({
          contract: read,
          ...(after?.needsResults
            ? { results: outcomes.get(after.id) ?? ("no-results" as const) }
            : {}),
        }).contract;

      return {
        path: change.path,
        testId: change.testId ?? null,
        // The contract check can prove that asserted outcomes changed; it
        // cannot prove preservation, so the verdict stays ambiguous and the
        // gate is unchanged. The rationale carries the proven facts.
        classification: "ambiguous" as const,
        prMatches,
        rationale: contractRationale(contract, prMatches),
        source: "deterministic" as const,
      };
    }),
  };
}

// A caller may pass this reviewer's review made without the results policy
// reads, whose rationale names the contract as capture read it. Policy
// restates each review marked `source: "deterministic"` from its review with
// the results, so a test that did not run reads `Contract changed`, also
// after the review was cloned or read back from JSON. A model's review has
// no source and is kept as it is. One map read per review.
export function withOwnRationales(
  reviews: IntentReview[],
  withResults: IntentReview[],
): IntentReview[] {
  const rationales = new Map<string, string>();

  for (const review of withResults) {
    const key = JSON.stringify([review.path, review.testId]);

    if (!rationales.has(key)) rationales.set(key, review.rationale);
  }

  return reviews.map((review) => {
    const rationale =
      review.source === "deterministic"
        ? rationales.get(JSON.stringify([review.path, review.testId]))
        : undefined;

    return rationale === undefined ? review : { ...review, rationale };
  });
}

function contractRationale(
  contract: ContractDelta | undefined,
  prMatches: boolean,
): string {
  const rationale = prMatches
    ? "The PR declares textually matching behaviour, but a deterministic scan cannot prove whether the changed test implements that intent."
    : "A deterministic scan cannot prove whether this changed test preserves or changes user behaviour.";

  return contract
    ? `Contract ${contract.verdict}: ${contract.summary} ${rationale}`
    : rationale;
}

export function statementFromFact(fact: TestFact): string {
  const english = englishFromFact(fact);

  return statement(english.given, english.when, english.then);
}

// A Playwright step that names one user action on a target found by role,
// label or text, such as `fills the "Email" field`. A step title, a
// conditional step, a skip, a locator variable and a CSS selector never
// match, so a test with one keeps its title.
const PLAIN_ACTION =
  /^(?:opens "[^"`]+"|(?:clicks|double-clicks|fills|types into|checks|unchecks|selects an option in|hovers over|taps) the "[^"`]+" [a-z]+)$/;

// Source that makes an action conditional, picks one of several matches, or
// finds it by test ID, none of which the step phrase says.
const HIDDEN_IN_SOURCE =
  /\b(?:if|else|for|while|switch|catch)\b|&&|\|\||\?(?![.?])|\.(?:nth|first|last|filter)\(|getByTestId\(/;

const SHOWN_ACTIONS = 3;

// The user actions of a Playwright test, when every one reads as plain
// English and none repeats.
function plainActions(fact: TestFact, opens: string | undefined) {
  if (
    fact.kind === "script" ||
    fact.wording ||
    !fact.expectations.length ||
    !fact.source ||
    !/\.[cm]?[jt]sx?$/i.test(fact.path) ||
    fact.stepCounts?.some((written) => written > 1) ||
    HIDDEN_IN_SOURCE.test(
      fact.source.replace(/(["'`])(?:\\.|(?!\1)[^\\])*\1/g, '""'),
    )
  )
    return undefined;

  const actions = fact.steps.filter((step) => step !== opens);

  return actions.length && actions.every((step) => PLAIN_ACTION.test(step))
    ? actions
    : undefined;
}

/**
 * Display only: the derived statement with the When said as the user's
 * actions, such as `the user fills the "Email" field and clicks the "Sign
 * in" button`. A title often restates the Then. It applies only while
 * `shown` is still the title-based derived statement, so accepted wording,
 * a declaration and a model's wording are never replaced. Keys, IDs,
 * report.json and the catalogue keep the title-based statement.
 */
export function actionStatement(
  fact: TestFact,
  shown: string,
): string | undefined {
  const english = englishFromFact(fact);

  if (shown !== statement(english.given, english.when, english.then))
    return undefined;

  const opens = fact.steps.find((step) => step.startsWith('opens "'));
  const actions = plainActions(fact, opens);

  if (!actions) return undefined;
  const named = actions.slice(0, SHOWN_ACTIONS);
  const rest = actions.length - named.length;
  const parts = rest ? [...named, count(rest, "more step")] : named;

  const when =
    parts.length > 1
      ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`
      : parts[0];

  return statement(english.given, `the user ${when}`, english.then);
}

export function catalogueMissing(capture: CaptureArtifact): boolean {
  return !capture.head.catalogue?.length;
}
