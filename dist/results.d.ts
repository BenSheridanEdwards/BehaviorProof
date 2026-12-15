import { z } from "zod";
export declare const RESULTS_LIMITS: {
    /** Packed, declared and unpacked: the same cap for each. */
    readonly bytes: number;
    readonly rows: 100000;
};
declare const RESULT_OUTCOMES: readonly ["passed", "failed", "unbuilt", "timed-out", "did-not-run"];
declare const resultRowSchema: z.ZodObject<{
    testId: z.ZodString;
    outcome: z.ZodEnum<{
        passed: "passed";
        failed: "failed";
        unbuilt: "unbuilt";
        "timed-out": "timed-out";
        "did-not-run": "did-not-run";
    }>;
    path: z.ZodOptional<z.ZodString>;
    line: z.ZodOptional<z.ZodNumber>;
    message: z.ZodOptional<z.ZodString>;
    durationMs: z.ZodOptional<z.ZodNumber>;
    steps: z.ZodOptional<z.ZodArray<z.ZodObject<{
        line: z.ZodNumber;
        keyword: z.ZodEnum<{
            Given: "Given";
            When: "When";
            Then: "Then";
        }>;
        outcome: z.ZodEnum<{
            passed: "passed";
            failed: "failed";
            unbuilt: "unbuilt";
            "did-not-run": "did-not-run";
        }>;
        asserted: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>>>;
}, z.core.$strict>;
export type ResultRow = z.infer<typeof resultRowSchema>;
export type ResultOutcome = (typeof RESULT_OUTCOMES)[number];
/** One attempt of one run of the named test workflow, as the API lists it. */
export type ResultsRun = {
    id: number;
    url: string;
    event: string;
    /** The repository the run belongs to, `owner/name`. */
    repository: string;
    headSha: string;
    attempt: number;
    status: string;
    attemptStartedAt: string;
    workflowPath: string;
};
/** One artifact of a run, as the API lists it (per run, not per attempt). */
export type ResultsArtifact = {
    id: number;
    runId: number;
    name: string;
    sizeInBytes: number;
    createdAt: string;
    expired: boolean;
};
export type ResultsBindingInput = {
    headSha: string;
    repository: string;
    artifactName: string;
    runs: ResultsRun[];
    artifacts: ResultsArtifact[];
};
export type ResultsBinding = {
    bound: true;
    run: ResultsRun;
    artifact: ResultsArtifact;
} | {
    bound: false;
    reason: string;
};
export type ReadableResults = {
    readable: true;
    runId: number;
    runUrl: string;
    attempt: number;
    workflowPath: string;
    artifactSha256: string;
    commitSha: string;
    rows: ResultRow[];
};
export type NoResults = {
    readable: false;
    reason: string;
};
/**
 * Which artifact belongs to the pull request's head commit, decided from
 * metadata alone, so the action downloads only that one and only when its
 * declared size fits.
 */
export declare function bindResults(input: ResultsBindingInput): ResultsBinding;
/** Reads the bound artifact's bytes. Never throws: anything wrong is no results. */
export declare function readResults(input: ResultsBindingInput & {
    bytes: Uint8Array;
}): ReadableResults | NoResults;
/**
 * A results file read directly, for synthetic proof (.agents/ARCHITECTURE.md,
 * "The results input"): checks 20 to 22 only, so it never throws.
 */
export declare function readResultsFile(bytes: Uint8Array, headSha: string): {
    readable: true;
    commitSha: string;
    rows: ResultRow[];
} | NoResults;
/**
 * The reasons the action's lookup step gives itself, when a cap or GitHub
 * stops it before binding (.agents/ARCHITECTURE.md, "The results lookup").
 * The step imports these; no other reason is a valid input.
 */
export declare const LOOKUP_REASONS: {
    readonly runs: "the head commit has more than 100 workflow runs";
    readonly attempts: "the test workflow has more than 100 attempts for the head commit";
    readonly artifacts: "a run of the test workflow has more than 100 results artifacts";
    readonly read: "the lookup could not read the test workflow's runs or artifacts";
    readonly download: "the results artifact could not be downloaded";
};
export declare const resultsInputSchema: z.ZodUnion<readonly [z.ZodObject<{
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
    reason: z.ZodEnum<{
        [x: string]: string;
    }>;
    workflow: z.ZodString;
    artifact: z.ZodString;
}, z.core.$strict>]>;
export type ResultsInput = z.infer<typeof resultsInputSchema>;
/** Worst wins: the first outcome in this order that any row has. */
export declare const COLLAPSE_ORDER: readonly ["timed-out", "failed", "unbuilt", "passed", "did-not-run"];
/** What the join needs from a captured test. A `TestFact` is one. */
export type JoinableTest = {
    id: string;
    needsResults?: true;
};
/** A collapsed outcome, or `no-results` when no results are readable. */
export type JoinedOutcome = ResultOutcome | "no-results";
/**
 * One captured test ID with its collapsed outcome. The provenance, message
 * and duration come from the first row with the winning outcome. Policy
 * reads only the entries whose test needs results.
 */
export type JoinedResult = {
    testId: string;
    outcome: JoinedOutcome;
    readByPolicy: boolean;
} & Omit<ResultRow, "testId" | "outcome">;
export type ResultsJoin = {
    joined: JoinedResult[];
    unmatched: ResultRow[];
};
export declare function joinResults(tests: readonly JoinableTest[], results: {
    readable: true;
    rows: readonly ResultRow[];
} | {
    readable: false;
}): ResultsJoin;
export declare function onlyEntry(zip: Buffer): {
    data: Buffer;
} | {
    reason: string;
};
export {};
