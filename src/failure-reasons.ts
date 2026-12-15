// Each hard-failure reason with what it found, so the caution can put it
// under a heading that says so (.agents/ARCHITECTURE.md, "The caution").
// Policy decides what each reason found when it creates the reason; the
// record never sorts reasons by their wording.
import { declarationWithoutProof } from "./declaration-proof.js";
import { declaredTestIds } from "./deterministic-reviewer.js";
import { truncateMarkdown } from "./markdown.js";
import {
  namedTestAt,
  negativeOutcome,
  proseDeclares,
} from "./outcome-polarity.js";
import { parseE2ESupportChanges } from "./pr-body.js";
import {
  EMPTY_SCRIPT_TEST,
  testMayBeUnread,
  undeclaredUnreadFile,
  unreadEvidence,
} from "./unread-evidence.js";
import type {
  BehaviourDeclaration,
  BehaviourReport,
  CaptureArtifact,
  CautionDetail,
  TestChange,
  TestFact,
} from "./types.js";

export type Failure = readonly [reason: string, detail?: CautionDetail];

export const incompleteFailure = (reason: string): Failure => [
  reason,
  { kind: "incomplete" },
];

/**
 * The paths with a test entry capture could not read, at the head or also at
 * the base. A script test capture read whole and found checks nothing hides
 * no test.
 */
function unreadPaths(
  capture: CaptureArtifact,
  refs: readonly ("head" | "base")[],
): Set<string> {
  return new Set(
    refs.flatMap((ref) =>
      (capture[ref].unparsed ?? []).flatMap(({ path, reason }) =>
        reason === EMPTY_SCRIPT_TEST ? [] : [path],
      ),
    ),
  );
}

/**
 * What unread evidence could still declare a changed test, read once per
 * report. Whether a test is declared depends on its own words, the PR's
 * declarations and the catalogue, never on another test in its file.
 */
export type UndeclaredEvidence = {
  /** An unread Behaviour changes line may declare this test. */
  proseDeclares: (test: TestFact) => boolean;
  /** Some Behaviour changes line BehaviorProof could not read. */
  unreadProse: boolean;
  /** The PR declares a behaviour BehaviorProof read as Given/When/Then. */
  declares: boolean;
  /** The head catalogue, which links tests to declarations, is unread. */
  catalogueUnread: boolean;
  /** Files with an unread test at either ref, for changes named by path. */
  unreadPaths: ReadonlySet<string>;
  tests: readonly ReadonlyMap<string, TestFact>[];
};

export function undeclaredEvidence(
  capture: CaptureArtifact,
  read: {
    declarations: number;
    unreadLines: readonly string[];
    tests: readonly ReadonlyMap<string, TestFact>[];
  },
): UndeclaredEvidence {
  return {
    proseDeclares: proseDeclares(read.unreadLines),
    unreadProse: read.unreadLines.length > 0,
    declares: read.declarations > 0,
    catalogueUnread: unreadEvidence(capture).headCatalogue,
    unreadPaths: unreadPaths(capture, ["head", "base"]),
    tests: read.tests,
  };
}

/**
 * An undeclared test or test helper change. It is grouped into one count line
 * when the reason names it on one line. It rests on unread evidence only when
 * that evidence could declare it: an unread Behaviour changes line whose words
 * match it, an unread head catalogue that could link it to a declaration, or,
 * for a change named by path alone, an unread test in its file that a
 * declaration could match. A test helper is declared by path, which is read.
 */
export function undeclaredDetail(
  change: TestChange,
  evidence: UndeclaredEvidence,
): CautionDetail {
  const support = Boolean(change.testId?.startsWith("file:"));
  const { path, title } = change;

  return {
    kind: "disagreement",
    ...(title && !/[\r\n\u2028\u2029]/.test(title + path)
      ? {
          group: {
            of: support ? "support" : "test",
            label: support ? path : title,
          },
        }
      : {}),
    ...(!support && mayBeDeclared(change, evidence)
      ? { qualification: "incomplete" }
      : {}),
  };
}

function mayBeDeclared(
  { path, previousPath, testId }: TestChange,
  evidence: UndeclaredEvidence,
): boolean {
  const fact = testId
    ? evidence.tests.find((map) => map.has(testId))?.get(testId)
    : undefined;

  // Matched against every test in its file, read or not.
  const byPath =
    !testId &&
    (evidence.declares || evidence.unreadProse) &&
    [path, previousPath].some(
      (file) => file !== undefined && evidence.unreadPaths.has(file),
    );

  return (
    (fact ? evidence.proseDeclares(fact) : evidence.unreadProse) ||
    (evidence.declares && evidence.catalogueUnread) ||
    byPath
  );
}

/**
 * A changed test file capture reads no tests from is still a change to the
 * suite. Previously it was a support file, so it is declared the same way:
 * under "E2E support changes", by path. A changed test file that does not
 * parse never was one, and Playwright cannot load it, so it needs no
 * declaration. What an undeclared one tests is unknown, so it says the record
 * is incomplete. With the PR description unread, or none given, none is
 * called undeclared.
 */
export function unreadFileFailures(capture: CaptureArtifact): Failure[] {
  const unread = unreadEvidence(capture);

  if (unread.description || unread.noDescription) return [];

  const supportChanges = parseE2ESupportChanges(capture.prBody);

  return (capture.head.unparsed ?? []).flatMap(({ path, changed, inSuite }) =>
    changed && !inSuite && !supportChanges.some((line) => line.includes(path))
      ? [
          [
            undeclaredUnreadFile(path),
            {
              kind: "disagreement",
              group: { of: "unread", label: path },
              qualification: "incomplete",
            },
          ] as const,
        ]
      : [],
  );
}

/**
 * Whether a declaration's missing proof rests on unread evidence, that is,
 * whether evidence capture could not read could still prove it: the head
 * catalogue, which could link any test to it; a test its accepted entry
 * names that may be unread; or, for an outcome a test's words can prove, any
 * head test capture could not read. A negative outcome is proven only by a
 * catalogue link, so an unread test the catalogue does not name cannot
 * prove it.
 */
export function declarationQualifier(
  capture: CaptureArtifact,
  followId: (id: string) => string,
): (declaration: BehaviourDeclaration) => CautionDetail["qualification"] {
  const unread = unreadEvidence(capture);
  const headIds = new Set(capture.head.tests.map(({ id }) => id));

  const testsUnread =
    unread.headTests || unreadPaths(capture, ["head"]).size > 0;

  const linkUnread = (declaration: BehaviourDeclaration) =>
    [
      ...declaredTestIds(declaration, capture.head.catalogue ?? [], followId),
    ].some((id) => !headIds.has(id) && testMayBeUnread(capture, id));

  return (declaration) =>
    unread.headCatalogue ||
    linkUnread(declaration) ||
    (testsUnread && !negativeOutcome(declaration))
      ? "incomplete"
      : undefined;
}

/**
 * A declared behaviour without complete proof. `bare` is true when the
 * reason says only that it has no E2E proof, with nothing after it; `quoteAt`
 * is where the PR's own words about proof start.
 */
export function declarationDetail(
  mapping: "partial" | "missing" | "contradictory",
  options: {
    bare: boolean;
    quoteAt: number | undefined;
    matchAt?: number | undefined;
    qualification: CautionDetail["qualification"];
  },
): CautionDetail {
  const { bare, quoteAt, matchAt, qualification } = options;

  if (mapping === "contradictory")
    return withQualification({ kind: "disagreement" }, qualification);

  const noProof = mapping === "missing" && bare;

  return withQualification(
    {
      kind: "unproven",
      ...(noProof ? { noProof: true } : {}),
      ...(noProof && quoteAt !== undefined ? { quoteAt } : {}),
      ...(matchAt === undefined ? {} : { matchAt }),
      ...(matchAt !== undefined && quoteAt !== undefined ? { quoteAt } : {}),
    },
    qualification,
  );
}

/**
 * The reason for a declared behaviour without complete proof. `proof` says
 * what proof it has, `refusal` why a test whose words match does not count.
 * The PR's own words about proof follow when it has none.
 */
export function declarationFailure(
  declaration: BehaviourDeclaration,
  mapping: "partial" | "missing" | "contradictory",
  words: {
    proof: string;
    refusal: string;
    id: string;
    qualification: CautionDetail["qualification"];
  },
): Failure {
  const { proof, refusal, id, qualification } = words;
  const statement = truncateMarkdown(declarationWithoutProof(declaration), 200);
  const lead = `Declared behaviour “${statement}” ${proof}`;
  const summary = `${lead}${refusal} — ${id}.`;
  const named = namedTestAt(refusal);

  const quote =
    mapping === "missing" && declaration.statedProof
      ? ` The PR says: “${truncateMarkdown(declaration.statedProof, 200)}”.`
      : "";

  return [
    summary + quote,
    declarationDetail(mapping, {
      bare: !refusal,
      quoteAt: quote ? summary.length : undefined,
      matchAt: named === undefined ? undefined : lead.length + named,
      qualification,
    }),
  ];
}

/**
 * An accepted entry whose tests are all in the head: proved only by tests
 * that do not run, or, when `unproven`, no longer completely proved.
 */
export function acceptedProofFailures(
  key: string,
  evidence: readonly TestFact[],
  unproven: boolean,
): Failure[] {
  const prefix = `Accepted catalogue behaviour ${key}`;

  if (evidence.length && evidence.every((fact) => fact.skipped))
    return [
      [
        `${prefix} is proved only by ${evidence.length === 1 ? "a test that does not run" : "tests that do not run"}: ${evidence
          .map((fact) => `"${fact.title}" (${fact.skipped})`)
          .join(", ")}.`,
        { kind: "lost" },
      ],
    ];

  return unproven
    ? [[`${prefix} no longer has complete E2E proof.`, { kind: "lost" }]]
    : [];
}

export function withQualification(
  detail: CautionDetail,
  qualification: CautionDetail["qualification"],
): CautionDetail {
  return qualification ? { ...detail, qualification } : detail;
}

/**
 * The report's reasons, each once, in order, and what each found. A report
 * whose reasons are all quiet ones (`isQuiet`) has no caution, so it carries
 * no details and its report.json stays as before.
 */
export function failureFields(
  failures: readonly Failure[],
  isQuiet: (reason: string) => boolean,
): Pick<BehaviourReport, "hardFailureReasons" | "cautionDetails"> {
  const hardFailureReasons: string[] = [];
  const cautionDetails: Record<number, CautionDetail> = {};
  const seen = new Set<string>();

  for (const [reason, detail] of failures) {
    if (seen.has(reason)) continue;

    seen.add(reason);

    if (detail) cautionDetails[hardFailureReasons.length] = detail;

    hardFailureReasons.push(reason);
  }

  return hardFailureReasons.some((reason) => !isQuiet(reason))
    ? { hardFailureReasons, cautionDetails }
    : { hardFailureReasons };
}
