import type { BehaviourReport, ChangeRecord } from "./types.js";
export declare function quietRecord(record: ChangeRecord): boolean;
export declare function answerHeadline(report: BehaviourReport, tail: string, checks?: {
    details: string;
    unsupported: boolean;
}): string | undefined;
export declare const READ_NOT_RUN_NOTE = "_Proof is read from the test code. BehaviorProof did not run the tests: check that your own test run passes._";
export declare function readNotRunNote(report: BehaviourReport): string;
export declare const NO_DESCRIPTION_NOTE = "No pull request description was given, so nothing was checked against one. To check the changes against a description, run capture with `--pr-body-file <file>`.";
export declare function noDescriptionNote(report: BehaviourReport): string;
export declare function headlineCounts(report: BehaviourReport, counts: string): string;
export type ReportEnforcement = "advisory" | "blocking";
export declare function modeTail(report: BehaviourReport, enforcement: ReportEnforcement): string;
