import type { ChangedHeadPath } from "./capture.js";
import type { BehaviourReport, CaptureArtifact, CodeBehaviour, TestFact } from "./types.js";
import { z } from "zod";
import { type ResultsBindingInput, type ResultsBinding } from "./results.js";
export declare const COVERAGE_LIMITS: {
    readonly bytes: 10485760;
    readonly entries: 20000;
};
declare const COVERAGE_OMISSIONS: readonly ["tests-cap", "files-cap", "lines-cap", "byte-budget", "no-source-map", "not-classified", "not-in-head", "execution-missing", "browser-incomplete", "server-unavailable"];
export type CoverageOmission = (typeof COVERAGE_OMISSIONS)[number];
declare const coverageFileSchema: z.ZodObject<{
    schemaVersion: z.ZodLiteral<1>;
    commitSha: z.ZodString;
    complete: z.ZodBoolean;
    executions: z.ZodArray<z.ZodObject<{
        project: z.ZodString;
        shard: z.ZodString;
        reported: z.ZodBoolean;
    }, z.core.$strict>>;
    recorded: z.ZodArray<z.ZodObject<{
        path: z.ZodString;
        executable: z.ZodArray<z.ZodTuple<[z.ZodNumber, z.ZodNumber], null>>;
    }, z.core.$strict>>;
    tests: z.ZodArray<z.ZodObject<{
        testId: z.ZodString;
        files: z.ZodArray<z.ZodObject<{
            path: z.ZodString;
            lines: z.ZodArray<z.ZodTuple<[z.ZodNumber, z.ZodNumber], null>>;
        }, z.core.$strict>>;
    }, z.core.$strict>>;
    shared: z.ZodArray<z.ZodObject<{
        path: z.ZodString;
        lines: z.ZodArray<z.ZodTuple<[z.ZodNumber, z.ZodNumber], null>>;
    }, z.core.$strict>>;
    omitted: z.ZodArray<z.ZodObject<{
        reason: z.ZodEnum<{
            "tests-cap": "tests-cap";
            "files-cap": "files-cap";
            "lines-cap": "lines-cap";
            "byte-budget": "byte-budget";
            "no-source-map": "no-source-map";
            "not-classified": "not-classified";
            "not-in-head": "not-in-head";
            "execution-missing": "execution-missing";
            "browser-incomplete": "browser-incomplete";
            "server-unavailable": "server-unavailable";
        }>;
        count: z.ZodNumber;
        testId: z.ZodOptional<z.ZodString>;
        path: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type CoverageFile = z.infer<typeof coverageFileSchema>;
export type LineRange = [number, number];
export type CoverageLines = {
    path: string;
    lines: LineRange[];
};
export type NoCoverage = {
    readable: false;
    reason: string;
};
export type ReadableCoverage = CoverageFile & {
    readable: true;
    artifactSha256: string;
    runId?: number;
    runUrl?: string;
    attempt?: number;
};
export type CoverageRead = ReadableCoverage | NoCoverage;
interface CoverageBindingReasons {
    readonly "no pull_request run of the test workflow": string;
    readonly "no pull_request run of the test workflow in this repository": string;
    readonly "no run of the test workflow for the head commit": string;
    readonly "no completed run of the test workflow for the head commit": string;
    readonly "the run has no results artifact": string;
    readonly "the results artifact is from another attempt of the run": string;
    readonly "the results artifact has expired": string;
    readonly "the results artifact declares N bytes, more than the 10,485,760-byte cap": string;
    readonly [name: string]: string;
}
export declare const COVERAGE_BINDING_REASONS: CoverageBindingReasons;
export declare function bindCoverage(input: ResultsBindingInput): ResultsBinding;
export declare const COVERAGE_LOOKUP_REASONS: {
    readonly runs: "the head commit has more than 100 workflow runs";
    readonly attempts: "the coverage workflow has more than 100 attempts for the head commit";
    readonly artifacts: "a run of the coverage workflow has more than 100 coverage artifacts";
    readonly read: "the lookup could not read the coverage workflow's runs or artifacts";
    readonly download: "the coverage artifact could not be downloaded";
};
export declare const coverageInputSchema: z.ZodUnion<readonly [z.ZodObject<{
    repository: z.ZodString;
    runs: z.ZodArray<z.ZodObject<{
        id: z.ZodNumber;
        url: z.ZodString;
        event: z.ZodString;
        repository: z.ZodString;
        headSha: z.ZodString;
        attempt: z.ZodNumber;
        status: z.ZodString;
        attemptStartedAt: z.ZodString;
        workflowPath: z.ZodString;
    }, z.core.$strict>>;
    artifacts: z.ZodArray<z.ZodObject<{
        id: z.ZodNumber;
        runId: z.ZodNumber;
        name: z.ZodString;
        sizeInBytes: z.ZodNumber;
        createdAt: z.ZodString;
        expired: z.ZodBoolean;
    }, z.core.$strict>>;
    archive: z.ZodOptional<z.ZodString>;
    workflow: z.ZodString;
    artifact: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    file: z.ZodString;
    workflow: z.ZodString;
    artifact: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    workflow: z.ZodString;
    artifact: z.ZodString;
    reason: z.ZodEnum<{
        "the head commit has more than 100 workflow runs": "the head commit has more than 100 workflow runs";
        "the coverage workflow has more than 100 attempts for the head commit": "the coverage workflow has more than 100 attempts for the head commit";
        "a run of the coverage workflow has more than 100 coverage artifacts": "a run of the coverage workflow has more than 100 coverage artifacts";
        "the lookup could not read the coverage workflow's runs or artifacts": "the lookup could not read the coverage workflow's runs or artifacts";
        "the coverage artifact could not be downloaded": "the coverage artifact could not be downloaded";
    }>;
}, z.core.$strict>]>;
export type CoverageInput = z.infer<typeof coverageInputSchema>;
/** Local proof form: validate the file and hash its raw bytes, with no run binding. */
export declare function readCoverageFile(bytes: Uint8Array, headSha: string): CoverageRead;
/** Bind before unpacking. Every refusal leaves the reach map in place. */
export declare function readCoverage(input: ResultsBindingInput & {
    bytes: Uint8Array;
}): CoverageRead;
export type CoveragePath = {
    path: string;
    runBy: {
        testId: string;
        lines: LineRange[];
    }[];
    unrun: LineRange[];
    setupOnly: LineRange[];
    observedInSetup: LineRange[];
    unavailable: LineRange[];
    reachFallback: boolean;
};
type CoverageSource = {
    schemaVersion: 1;
    workflow: string;
    artifact: string;
    local?: true;
    paths: CoveragePath[];
};
export type CoverageOutput = CoverageSource & ({
    read: false;
    reason: string;
} | {
    read: true;
    runId?: number;
    runUrl?: string;
    attempt?: number;
    artifactSha256: string;
    commitSha: string;
    complete: boolean;
    filteredOut: number;
});
export type CoverageTest = Pick<TestFact, "id" | "title" | "path" | "line"> & {
    files: CoverageLines[];
};
export type CoverageBehaviour = CodeBehaviour & {
    runBy: CoverageTest[];
    fallback: string[];
};
export type CoverageView = {
    output: CoverageOutput;
    behaviours: CoverageBehaviour[];
    unaccepted: CoverageTest[];
    tests: Map<string, CoverageTest>;
    intent: Map<BehaviourReport["changeRecords"][number], CoverageLines[]>;
    hasOutcomes: boolean;
    omitted?: CoverageOmission[];
};
/** Union test ranges by path for a behaviour's one rendered line. */
export declare function coverageRanges(tests: CoverageTest[]): CoverageLines[];
/**
 * A path's changed head lines, with the changed lines its head source holds
 * no code on (blank lines and comments), when the caller could read them.
 */
export type ChangedLines = ChangedHeadPath & {
    noCode?: LineRange[];
};
/** The only join to capture. Coverage stays outside BehaviourReport and its digest. */
export declare function coverageView(input: {
    capture: CaptureArtifact;
    report: BehaviourReport;
    coverage: CoverageRead;
    changed: Map<string, ChangedLines> | undefined;
    workflow: string;
    artifact: string;
    reason?: string;
}): CoverageView;
export {};
