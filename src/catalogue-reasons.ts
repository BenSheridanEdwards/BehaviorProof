// The hard-failure reasons for tested behaviours the accepted catalogue does
// not hold yet. They come after the pull request's own findings, and they stay
// short: a suite with no catalogue gets one line, not one per test. Each
// behaviour's ID stays in report.json and in the regenerated catalogue.

import { count, number, statement } from "./english.js";
import { truncateMarkdown } from "./markdown.js";
import {
  acceptedKeys,
  catalogueMissing,
  headSurvivors,
  keptBy,
  stillProvenBy,
  type ProvenBy,
} from "./deterministic-reviewer.js";
import { missingProof, type ResultOutcomes } from "./fact-proof.js";
import { testMayBeUnread, unreadEvidence } from "./unread-evidence.js";
import type { Failure } from "./failure-reasons.js";
import type {
  BehaviourReport,
  CaptureArtifact,
  ChangeRecord,
  CoverageGap,
  DeletedEntry,
  ReportBehaviour,
  TestChange,
  TestFact,
  TestPlace,
} from "./types.js";

/** A completely proven behaviour with no accepted catalogue entry. */
export type UncataloguedBehaviour = {
  /** The behaviour ID the regenerated catalogue adds. */
  id: string;
  /** The test the reason names: the behaviour's first proof. */
  test: TestFact;
};

/**
 * Why the head has no catalogue entries: none committed yet, the pull request
 * removed the base's entries, or capture refused the head file.
 */
export type CatalogueAbsence = "missing" | "removed" | "unreadable";

/**
 * The completely proven behaviours the head catalogue does not hold. Partial
 * ones surface as gaps a person can sign off instead.
 */
export function uncataloguedBehaviours(
  behaviours: readonly ReportBehaviour[],
  accepted: ReadonlySet<string>,
  idOf: (behaviour: ReportBehaviour) => string,
): UncataloguedBehaviour[] {
  return behaviours.flatMap((behaviour) =>
    behaviour.testEvidence.length > 0 &&
    behaviour.mapping === "complete" &&
    !accepted.has(behaviour.key)
      ? [{ id: idOf(behaviour), test: behaviour.testEvidence[0]! }]
      : [],
  );
}

/**
 * The catalogue's hard-failure reasons, which come after the pull request's
 * own findings. With no catalogue entries, a suite with nothing that can enter
 * the catalogue yet (`catalogueable` false: every test waits for results) is
 * not asked for one.
 */
export function catalogueFailures(
  capture: CaptureArtifact,
  uncatalogued: UncataloguedBehaviour[],
  catalogueable: boolean,
): Failure[] {
  const absence = catalogueAbsence(capture);

  return uncatalogued.length || (catalogueable && absence)
    ? catalogueReasons(absence, uncatalogued).map((reason) =>
        absence === "unreadable" ? [reason, { kind: "incomplete" }] : [reason],
      )
    : [];
}

function catalogueAbsence(
  capture: CaptureArtifact,
): CatalogueAbsence | undefined {
  if (!catalogueMissing(capture)) return undefined;

  if (unreadEvidence(capture).headCatalogue) return "unreadable";

  return capture.base.catalogue?.length ? "removed" : "missing";
}

/**
 * What an accepted entry's missing test IDs say: hard reasons, each with what
 * it found, and gaps. A gone ID leaves the entry's proof unverified; an ID in
 * an unread test file leaves the record incomplete.
 */
export type MissingTestIds = { hard: Failure[]; stale: CoverageGap[] };

/**
 * The reasons for an accepted entry's test IDs the head lacks (#605). With
 * head tests left out past a cap, the cap's own reason says it. An ID in a
 * test file capture could not read is unread. An ID beside a head test that
 * still proves the entry is stale, like a retitled one: a sign-off gap, never
 * a hard failure. Any other is gone.
 */
export function missingTestReasons(
  key: string,
  missing: string[],
  capture: CaptureArtifact,
  provenBy: ProvenBy,
): MissingTestIds {
  if (unreadEvidence(capture).headTests) return { hard: [], stale: [] };

  const unread = missing.filter((id) => testMayBeUnread(capture, id));
  const prefix = `Accepted catalogue behaviour ${key} references E2E test ID(s)`;
  const stale: CoverageGap[] = [];
  const gone: string[] = [];

  for (const id of missing.filter((item) => !unread.includes(item))) {
    const survivor = stillProvenBy(capture, id, provenBy, key);

    if (!survivor) {
      gone.push(id);
      continue;
    }

    const deleted = capture.testChanges.some(
      (change) => change.status === "deleted" && change.testId === id,
    );

    stale.push({
      severity: "medium",
      description: `Accepted behaviour ${key} references test ID ${id}, which ${deleted ? "this PR deleted" : "no longer exists"}; “${survivor.title}” still proves it, so accept the regenerated catalogue to drop the ID.`,
      behaviourKey: key,
      source: "base",
    });
  }

  const hard: Failure[] = [
    ...(gone.length
      ? [
          [
            `${prefix} that no longer exist: ${gone.join(", ")}.`,
            { kind: "lost" },
          ] as const,
        ]
      : []),
    ...(unread.length
      ? [
          [
            `${prefix} in test files BehaviorProof could not read: ${unread.join(", ")}.`,
            { kind: "incomplete" },
          ] as const,
        ]
      : []),
  ];

  return { hard, stale };
}

/**
 * A deleted test's record field naming the head test that proves its
 * behaviour now, by the rule the review and the headline use (`keptBy`), or
 * saying what the test lacked to prove at base (#605, #620, #678).
 */
export function stillPinnedField(
  capture: CaptureArtifact,
  change: TestChange,
  baseId: string | undefined,
  outcomes: ResultOutcomes,
): Pick<
  ChangeRecord,
  "stillProvenBy" | "provedNothing" | "waitsFor" | "acceptedEntries"
> {
  const base =
    change.status === "deleted"
      ? capture.base.tests.find((fact) => fact.id === baseId)
      : undefined;

  if (!base) return {};
  const missing = missingProof(base);

  if (missing) return { provedNothing: missing };
  const proves = headSurvivors(capture, outcomes);
  const waits = headSurvivors(capture, outcomes, "not-proven-yet");
  const keys = acceptedKeys(capture, base.id);

  // Each entry keeps its own wording and its own proof (#678).
  if (keys.length > 1)
    return {
      acceptedEntries: keys.map((key) =>
        entryProof(capture, base.id, key, { proves, waits }),
      ),
    };
  const survivor = keptBy(capture, base, proves);

  if (survivor) return { stillProvenBy: place(survivor) };

  // Lost for now: name the head test that would prove it once its results
  // pass, as the record waits on them (#678).
  const waiting = keptBy(capture, base, waits);

  return waiting ? { waitsFor: place(waiting) } : {};
}

function entryProof(
  capture: CaptureArtifact,
  baseId: string,
  key: string,
  { proves, waits }: { proves: ProvenBy; waits: ProvenBy },
): DeletedEntry {
  // The accepted wording at base, or at head for an entry the PR added.
  const entry = [
    ...(capture.base.catalogue ?? []),
    ...(capture.head.catalogue ?? []),
  ].find((each) => each.key === key)!;

  const by = stillProvenBy(capture, baseId, proves, key);
  const waiting = by ? undefined : stillProvenBy(capture, baseId, waits, key);

  return {
    key,
    statement: statement(entry.given, entry.when, entry.then),
    ...(by ? { stillProvenBy: place(by) } : {}),
    ...(waiting ? { waitsFor: place(waiting) } : {}),
  };
}

function place({ title, path, line }: TestFact): TestPlace {
  return { title, path, line };
}

/**
 * The report.json field that keeps every uncatalogued behaviour's ID, with
 * the test ID and place of the test that proves it. A head catalogue capture
 * could not read may hold them, so it lists none.
 */
export function uncataloguedField(
  capture: CaptureArtifact,
  uncatalogued: UncataloguedBehaviour[],
): Pick<BehaviourReport, "uncatalogued"> {
  return uncatalogued.length && !unreadEvidence(capture).headCatalogue
    ? {
        uncatalogued: uncatalogued.map(({ id, test }) => ({
          id,
          testId: test.id,
          title: test.title,
          path: test.path,
          line: test.line,
        })),
      }
    : {};
}

/** Up to this many uncatalogued behaviours keep one line each. */
const SEPARATE_LINES = 3;

/** How many titles the shared line names. */
const NAMED_TITLES = 3;

const TITLE_LIMIT = 120;

const ABSENCE: Record<CatalogueAbsence, [string, string]> = {
  missing: [
    "The behaviour catalogue is missing or empty",
    "Commit .behaviorproof/catalogue.json generated by this report.",
  ],
  removed: [
    "The accepted behaviour catalogue was removed or emptied by this pull request",
    "Restore .behaviorproof/catalogue.json, or commit the one generated by this report.",
  ],
  unreadable: [
    "The accepted behaviour catalogue could not be read",
    "Fix .behaviorproof/catalogue.json, or commit the one generated by this report.",
  ],
};

function catalogueReasons(
  absence: CatalogueAbsence | undefined,
  uncatalogued: UncataloguedBehaviour[],
): string[] {
  if (absence) {
    const [problem, action] = ABSENCE[absence];

    // A catalogue nobody could read has no entries to count against.
    const behaviours =
      uncatalogued.length && absence !== "unreadable"
        ? `: ${count(uncatalogued.length, "tested behaviour")} ${uncatalogued.length === 1 ? "has" : "have"} no entry`
        : "";

    return [`${problem}${behaviours}. ${action}`];
  }

  const tests = uncatalogued.map((behaviour) => behaviour.test);

  if (uncatalogued.length <= SEPARATE_LINES)
    return uncatalogued.map(
      (behaviour) =>
        `Test ${label(behaviour.test, tests, true)} has no accepted catalogue entry; accept the regenerated catalogue to add ${behaviour.id}.`,
    );

  const named = tests
    .slice(0, NAMED_TITLES)
    .map((test) => label(test, tests, false))
    .join(", ");

  return [
    `${number(tests.length)} tested behaviours have no accepted catalogue entry (${named} and ${number(tests.length - NAMED_TITLES)} more); accept the regenerated catalogue to add them.`,
  ];
}

const cutTitle = (test: TestFact) =>
  `"${truncateMarkdown(test.title, TITLE_LIMIT)}"`;

const suiteOf = (test: TestFact) => test.testClass ?? test.suite.join(" › ");

// A test's title as it is shown, with its path, and then its suite or line,
// only as far as needed to tell it from another listed test that shows the
// same title once cut.
function label(test: TestFact, tests: TestFact[], withPath: boolean): string {
  const title = cutTitle(test);

  const sameTitle = tests.filter(
    (other) => other !== test && cutTitle(other) === title,
  );

  const samePath = sameTitle.filter((other) => other.path === test.path);

  if (!withPath && !sameTitle.length) return title;

  if (!samePath.length) return `${title} (${test.path})`;

  const suite = suiteOf(test);

  const suiteShared = samePath.some((other) => suiteOf(other) === suite);

  return suite && !suiteShared
    ? `${title} (${test.path}, in "${suite}")`
    : `${title} (${test.path}:${test.line})`;
}

/** Whether a reason asks only for acceptance of proven wording. */
export function isAcceptanceReason(reason: string): boolean {
  return /^(?:Test .* has no accepted catalogue entry; accept the regenerated catalogue to add BP-[A-Fa-f0-9]+\.|[\d,]+ tested behaviours have no accepted catalogue entry \(.*\); accept the regenerated catalogue to add them\.)$/.test(
    reason,
  );
}

/** Count wordings across the separate and grouped acceptance reasons. */
export function acceptanceCount(reasons: readonly string[]): number {
  return reasons.filter(isAcceptanceReason).reduce((total, reason) => {
    const grouped = /^([\d,]+) tested behaviours/.exec(reason);

    return total + (grouped ? Number(grouped[1]!.replaceAll(",", "")) : 1);
  }, 0);
}
