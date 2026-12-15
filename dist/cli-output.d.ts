import { parseConfig } from "./artifact.js";
import type { BehaviourReport } from "./types.js";
export declare function writeRecord(file: string, record: string, reason?: string): void;
export declare function writeReportSummary(report: BehaviourReport, out: string): void;
export declare function reportDigest(reportJson: string): string;
export declare function chooseSetupAssessment(configPath: string): Promise<ReturnType<typeof parseConfig>>;
/** The commits a record links to: the head, and the base for a deleted test. */
export type RecordRefs = {
    headSha?: string;
    baseRef?: string;
};
/**
 * The record's commits: the head SHA as given, and the commit capture read
 * the base tests at, so a deleted test's link names it (#678). The base
 * needs --repository, --base and --head; without them, or when Git cannot
 * resolve it, the record links no base commit.
 */
export declare function recordRefs(opts: {
    "head-sha"?: string | undefined;
    repository?: string | undefined;
    base?: string | undefined;
    head?: string | undefined;
}): RecordRefs;
