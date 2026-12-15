import type { BehaviourReport, CaptureArtifact, SpecNotCompared, TestChange, TestFact } from "./types.js";
export type UnreadEvidence = {
    /** Capture left out some or all of the head's tests, past a cap. */
    headTests: boolean;
    /** Capture left out the pull request description, past its cap. */
    description: boolean;
    /**
     * No pull request description was given at all, as on a local run. It is
     * not unread, since there was none to read, but as with an unread one no
     * change is called undeclared.
     */
    noDescription: boolean;
    /** A changed head test file has a test capture could not read. */
    changedTest: boolean;
    /** The committed head catalogue is not a valid catalogue. */
    headCatalogue: boolean;
    /** The committed base catalogue is not a valid catalogue. */
    baseCatalogue: boolean;
};
export declare function unreadEvidence(capture: CaptureArtifact): UnreadEvidence;
/** Whether a deleted test change may be a test the head holds, unread. */
export declare function deletionMayBeUnread(capture: CaptureArtifact, change: TestChange): boolean;
/**
 * The evidence the spec comparison rests on that capture did not read, if
 * any: the head tests, the head catalogue, or a test an accepted head entry
 * names that the head does not have (`inHead` says) and may hold unread.
 */
export declare function specNotCompared(capture: CaptureArtifact, inHead: (id: string) => boolean): SpecNotCompared | undefined;
/**
 * Capture read this script test whole and found it checks nothing. Its entry
 * hides no test, so a test missing from its file is gone, not unread.
 */
export declare const EMPTY_SCRIPT_TEST = "script test reads no steps or outcomes";
/**
 * Whether a test missing from the head may be one capture could not read:
 * head tests left out past a cap, a native test inside an unread scope, or
 * a test file with an unread entry, such as a title that became dynamic. A
 * file the pull request renamed is looked for at its head path too.
 */
export declare function testMayBeUnread(capture: CaptureArtifact, id: string, previous?: TestFact): boolean;
/**
 * Whether the record could not read all the head's tests: capture left them
 * out past a cap, or the head may still hold a deleted test, unread.
 */
export declare function headTestsUnread(report: Pick<BehaviourReport, "headTestsUnread" | "changeRecords">): boolean;
/** Whether the record could not read what the PR description declares. */
export declare function descriptionUnread(report: Pick<BehaviourReport, "declarationProof">): boolean;
/**
 * What the record can say about each change's declaration: the description
 * was read, could not be read, or was never given. Only a read description
 * can leave a change undeclared.
 */
export type DescriptionState = "read" | "unread" | "not given";
export declare function descriptionState(report: Pick<BehaviourReport, "declarationProof">): DescriptionState;
/**
 * Whether a declared behaviour's proof may be in tests the record could not
 * read: head tests capture left out, or a changed test it could not read.
 * Then the record gives no proof count.
 */
export declare function proofMayBeUnread(report: Pick<BehaviourReport, "headTestsUnread" | "changeRecords" | "unparsed">): boolean;
export declare const UNDECLARED_UNREAD_FILE: RegExp;
export declare function undeclaredUnreadFile(path: string): string;
export declare const isUnreadDeclarationGap: (text: string) => boolean;
