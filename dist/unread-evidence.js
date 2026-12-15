// What capture could not read. A claim that depends on evidence capture did
// not read is left out of the record, which says the evidence was not read
// instead (#605). Policy reads the capture; the headline and the summary line
// read the fields policy copies onto the report.
import { testIsUnread } from "./test-evidence.js";
export function unreadEvidence(capture) {
    const capped = (lists) => Boolean(capture.overCaps?.some(({ list }) => lists.includes(list)));
    return {
        headTests: capped(["headTestFiles", "headTests"]),
        description: capped(["prBody"]),
        noDescription: capture.noDescription === true,
        changedTest: Boolean(capture.head.unparsed?.some(({ changed }) => changed)),
        headCatalogue: catalogueRefused(capture, "head"),
        baseCatalogue: catalogueRefused(capture, "base"),
    };
}
function catalogueRefused(capture, at) {
    return Boolean(capture.refused?.some(({ ref, file }) => ref === at && file === "catalogue"));
}
/** Whether a deleted test change may be a test the head holds, unread. */
export function deletionMayBeUnread(capture, change) {
    return (change.status === "deleted" &&
        testMayBeUnread(capture, change.testId ?? change.path));
}
/**
 * The evidence the spec comparison rests on that capture did not read, if
 * any: the head tests, the head catalogue, or a test an accepted head entry
 * names that the head does not have (`inHead` says) and may hold unread.
 */
export function specNotCompared(capture, inHead) {
    const unread = unreadEvidence(capture);
    if (unread.headTests)
        return "head tests";
    if (unread.headCatalogue)
        return "head catalogue";
    const testUnread = (id) => !inHead(id) && testMayBeUnread(capture, id);
    return capture.head.catalogue?.some(({ testIds }) => testIds.some(testUnread))
        ? "catalogue tests"
        : undefined;
}
/**
 * Capture read this script test whole and found it checks nothing. Its entry
 * hides no test, so a test missing from its file is gone, not unread.
 */
export const EMPTY_SCRIPT_TEST = "script test reads no steps or outcomes";
/**
 * Whether a test missing from the head may be one capture could not read:
 * head tests left out past a cap, a native test inside an unread scope, or
 * a test file with an unread entry, such as a title that became dynamic. A
 * file the pull request renamed is looked for at its head path too.
 */
export function testMayBeUnread(capture, id, previous) {
    const paths = headPaths(capture, id.split("::")[0]);
    return (unreadEvidence(capture).headTests ||
        testIsUnread(capture.head, id, previous) ||
        Boolean(capture.head.unparsed?.some((entry) => !entry.scope &&
            paths.has(entry.path) &&
            entry.reason !== EMPTY_SCRIPT_TEST)));
}
// A base test file's path, and the head paths capture says it was renamed to.
function headPaths(capture, path) {
    return new Set([
        path,
        ...capture.testChanges.flatMap((change) => change.previousPath === path && change.status === "renamed"
            ? [change.path]
            : change.path === path && change.movedTo
                ? [change.movedTo]
                : []),
    ]);
}
/**
 * Whether the record could not read all the head's tests: capture left them
 * out past a cap, or the head may still hold a deleted test, unread.
 */
export function headTestsUnread(report) {
    return (report.headTestsUnread === true ||
        Boolean(report.changeRecords?.some(({ headUnread }) => headUnread)));
}
/** Whether the record could not read what the PR description declares. */
export function descriptionUnread(report) {
    return report.declarationProof?.descriptionUnread === true;
}
export function descriptionState(report) {
    if (descriptionUnread(report))
        return "unread";
    return report.declarationProof?.noDescription ? "not given" : "read";
}
/**
 * Whether a declared behaviour's proof may be in tests the record could not
 * read: head tests capture left out, or a changed test it could not read.
 * Then the record gives no proof count.
 */
export function proofMayBeUnread(report) {
    return (headTestsUnread(report) || report.unparsed.some(({ changed }) => changed));
}
// The hard failure for a changed test file that yields no tests and is not
// declared. The record groups these by matching the sentence.
export const UNDECLARED_UNREAD_FILE = /^Changed test file (.+) has no tests capture can read, and the PR description does not declare it under "E2E support changes"\.$/;
export function undeclaredUnreadFile(path) {
    return `Changed test file ${path} has no tests capture can read, and the PR description does not declare it under "E2E support changes".`;
}
// The gap for PR description lines BehaviorProof could not read as
// Given/When/Then; the record shows its code spans as code.
export const isUnreadDeclarationGap = (text) => /^\d+ lines? under Behaviour changes (is|are) not Given\/When\/Then\b/.test(text);
