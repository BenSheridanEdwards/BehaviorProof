import { type ProvenBy } from "./deterministic-reviewer.js";
import { type ResultOutcomes } from "./fact-proof.js";
import type { Failure } from "./failure-reasons.js";
import type { BehaviourReport, CaptureArtifact, ChangeRecord, CoverageGap, ReportBehaviour, TestChange, TestFact } from "./types.js";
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
export declare function uncataloguedBehaviours(behaviours: readonly ReportBehaviour[], accepted: ReadonlySet<string>, idOf: (behaviour: ReportBehaviour) => string): UncataloguedBehaviour[];
/**
 * The catalogue's hard-failure reasons, which come after the pull request's
 * own findings. With no catalogue entries, a suite with nothing that can enter
 * the catalogue yet (`catalogueable` false: every test waits for results) is
 * not asked for one.
 */
export declare function catalogueFailures(capture: CaptureArtifact, uncatalogued: UncataloguedBehaviour[], catalogueable: boolean): Failure[];
/**
 * What an accepted entry's missing test IDs say: hard reasons, each with what
 * it found, and gaps. A gone ID leaves the entry's proof unverified; an ID in
 * an unread test file leaves the record incomplete.
 */
export type MissingTestIds = {
    hard: Failure[];
    stale: CoverageGap[];
};
/**
 * The reasons for an accepted entry's test IDs the head lacks (#605). With
 * head tests left out past a cap, the cap's own reason says it. An ID in a
 * test file capture could not read is unread. An ID beside a head test that
 * still proves the entry is stale, like a retitled one: a sign-off gap, never
 * a hard failure. Any other is gone.
 */
export declare function missingTestReasons(key: string, missing: string[], capture: CaptureArtifact, provenBy: ProvenBy): MissingTestIds;
/**
 * A deleted test's record field naming the head test that proves its
 * behaviour now, by the rule the review and the headline use (`keptBy`), or
 * saying what the test lacked to prove at base (#605, #620, #678).
 */
export declare function stillPinnedField(capture: CaptureArtifact, change: TestChange, baseId: string | undefined, outcomes: ResultOutcomes): Pick<ChangeRecord, "stillProvenBy" | "provedNothing" | "waitsFor" | "acceptedEntries">;
/**
 * The report.json field that keeps every uncatalogued behaviour's ID, with
 * the test ID and place of the test that proves it. A head catalogue capture
 * could not read may hold them, so it lists none.
 */
export declare function uncataloguedField(capture: CaptureArtifact, uncatalogued: UncataloguedBehaviour[]): Pick<BehaviourReport, "uncatalogued">;
/** Whether a reason asks only for acceptance of proven wording. */
export declare function isAcceptanceReason(reason: string): boolean;
/** Count wordings across the separate and grouped acceptance reasons. */
export declare function acceptanceCount(reasons: readonly string[]): number;
