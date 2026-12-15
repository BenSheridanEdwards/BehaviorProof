import type { BehaviourReport } from "./types.js";
export type StatusOptions = {
    enforcement: "advisory" | "blocking";
    approved: boolean;
    approval?: string;
    green: boolean;
};
/**
 * The BehaviorProof commit status description (.agents/ARCHITECTURE.md,
 * "The commit status"). It restates the verdict the gate already decided and
 * never changes it. When the summary line counts anything that needs a look,
 * the description ends with the same segment, so a reader of the status is
 * never told nothing changed while the record lists entries to look at. A
 * description that would say nothing changed drops that phrase instead and
 * keeps only the mode and the count ("Advisory: 8 need a look"). An approval
 * keeps its own words: a re-run restates the approval the gate accepted, so the
 * next run accepts it again. In blocking mode a report waiting for test results
 * says so, after a hard failure
 * and before any approval, which it ignores: nobody can sign off a record
 * whose results have not been read.
 */
export declare function commitStatusDescription(report: Pick<BehaviourReport, "hardFailure" | "reviewRequired" | "changeRecords" | "code" | "waiting" | "testChanges"> & Partial<Pick<BehaviourReport, "unparsed" | "literalFindings">>, options: StatusOptions): string;
export declare function paginateReport(markdown: string, limit?: number): string[];
