import { z } from "zod";
import { type Lines } from "./recording-lines.js";
import { type ToolTexts } from "./recording-tools.js";
export declare const scriptsSchema: z.ZodArray<z.ZodObject<{
    url: z.ZodString;
    text: z.ZodString;
    scriptId: z.ZodOptional<z.ZodString>;
    sourceMap: z.ZodOptional<z.ZodString>;
    functions: z.ZodArray<z.ZodObject<{
        functionName: z.ZodOptional<z.ZodString>;
        isBlockCoverage: z.ZodOptional<z.ZodBoolean>;
        ranges: z.ZodArray<z.ZodObject<{
            startOffset: z.ZodNumber;
            endOffset: z.ZodNumber;
            count: z.ZodNumber;
        }, z.core.$strict>>;
    }, z.core.$strict>>;
}, z.core.$strict>>;
/** One recorder output file: a test's run, or a worker that finished. */
export declare const rawDumpSchema: z.ZodDiscriminatedUnion<[z.ZodObject<{
    path: z.ZodString;
    suite: z.ZodArray<z.ZodString>;
    title: z.ZodString;
    repeatEachIndex: z.ZodNumber;
    retry: z.ZodNumber;
    worker: z.ZodOptional<z.ZodNumber>;
    finished: z.ZodBoolean;
    browserIncomplete: z.ZodBoolean;
    serverUnavailable: z.ZodBoolean;
    origin: z.ZodOptional<z.ZodString>;
    webRoot: z.ZodOptional<z.ZodString>;
    browser: z.ZodArray<z.ZodObject<{
        url: z.ZodString;
        text: z.ZodString;
        scriptId: z.ZodOptional<z.ZodString>;
        sourceMap: z.ZodOptional<z.ZodString>;
        functions: z.ZodArray<z.ZodObject<{
            functionName: z.ZodOptional<z.ZodString>;
            isBlockCoverage: z.ZodOptional<z.ZodBoolean>;
            ranges: z.ZodArray<z.ZodObject<{
                startOffset: z.ZodNumber;
                endOffset: z.ZodNumber;
                count: z.ZodNumber;
            }, z.core.$strict>>;
        }, z.core.$strict>>;
    }, z.core.$strict>>;
    server: z.ZodArray<z.ZodObject<{
        url: z.ZodString;
        text: z.ZodString;
        scriptId: z.ZodOptional<z.ZodString>;
        sourceMap: z.ZodOptional<z.ZodString>;
        functions: z.ZodArray<z.ZodObject<{
            functionName: z.ZodOptional<z.ZodString>;
            isBlockCoverage: z.ZodOptional<z.ZodBoolean>;
            ranges: z.ZodArray<z.ZodObject<{
                startOffset: z.ZodNumber;
                endOffset: z.ZodNumber;
                count: z.ZodNumber;
            }, z.core.$strict>>;
        }, z.core.$strict>>;
    }, z.core.$strict>>;
    shared: z.ZodArray<z.ZodObject<{
        url: z.ZodString;
        text: z.ZodString;
        scriptId: z.ZodOptional<z.ZodString>;
        sourceMap: z.ZodOptional<z.ZodString>;
        functions: z.ZodArray<z.ZodObject<{
            functionName: z.ZodOptional<z.ZodString>;
            isBlockCoverage: z.ZodOptional<z.ZodBoolean>;
            ranges: z.ZodArray<z.ZodObject<{
                startOffset: z.ZodNumber;
                endOffset: z.ZodNumber;
                count: z.ZodNumber;
            }, z.core.$strict>>;
        }, z.core.$strict>>;
    }, z.core.$strict>>;
    project: z.ZodString;
    shard: z.ZodString;
    kind: z.ZodLiteral<"test">;
}, z.core.$strict>, z.ZodObject<{
    serverUnavailable: z.ZodBoolean;
    browserIncomplete: z.ZodOptional<z.ZodBoolean>;
    worker: z.ZodOptional<z.ZodNumber>;
    shared: z.ZodArray<z.ZodObject<{
        url: z.ZodString;
        text: z.ZodString;
        scriptId: z.ZodOptional<z.ZodString>;
        sourceMap: z.ZodOptional<z.ZodString>;
        functions: z.ZodArray<z.ZodObject<{
            functionName: z.ZodOptional<z.ZodString>;
            isBlockCoverage: z.ZodOptional<z.ZodBoolean>;
            ranges: z.ZodArray<z.ZodObject<{
                startOffset: z.ZodNumber;
                endOffset: z.ZodNumber;
                count: z.ZodNumber;
            }, z.core.$strict>>;
        }, z.core.$strict>>;
    }, z.core.$strict>>;
    declared: z.ZodOptional<z.ZodArray<z.ZodObject<{
        project: z.ZodString;
        shard: z.ZodString;
    }, z.core.$strict>>>;
    project: z.ZodString;
    shard: z.ZodString;
    kind: z.ZodLiteral<"done">;
}, z.core.$strict>], "kind">;
export type RawDump = z.infer<typeof rawDumpSchema>;
type FileLines = {
    path: string;
    lines: Lines;
};
export declare const OMISSION_REASONS: readonly ["tests-cap", "files-cap", "lines-cap", "byte-budget", "no-source-map", "not-classified", "not-in-head", "execution-missing", "browser-incomplete", "server-unavailable"];
type Reason = (typeof OMISSION_REASONS)[number];
type Omission = {
    reason: Reason;
    count: number;
    testId?: string;
    path?: string;
};
export type Evidence = {
    schemaVersion: 1;
    commitSha: string;
    complete: boolean;
    executions: {
        project: string;
        shard: string;
        reported: boolean;
    }[];
    recorded: {
        path: string;
        executable: Lines;
    }[];
    tests: {
        testId: string;
        files: FileLines[];
    }[];
    shared: FileLines[];
    omitted: Omission[];
};
export interface RecordingInput {
    commitSha: string;
    root: string;
    origin?: string;
    headFile: (path: string) => string | undefined;
    recorderPaths?: string[];
    tools?: ToolTexts;
    executions: {
        project: string;
        shard: string;
    }[];
    dumps: RawDump[];
    limits?: Partial<{
        tests: number;
        files: number;
        lines: number;
        bytes: number;
    }>;
}
/**
 * Workers that left no file. Playwright numbers the worker processes of one
 * run from 0 with no gaps, a restarted worker taking the next number, and
 * one run is one shard. So a number below the highest one seen, with no
 * file, is a worker whose every write failed. The highest-numbered worker
 * cannot be missed this way. A shard with any file that names no worker,
 * from an older recorder, is not checked. Nor is a recording with an
 * execution that never reported: it is incomplete already, and another
 * browser's project also takes worker numbers but writes no file.
 */
export declare function missingWorkers(dumps: readonly RawDump[], executions: readonly {
    project: string;
    shard: string;
}[]): {
    shard: string;
    worker: number;
}[];
/** Build advisory evidence from one recorded run. It never reads files or sets policy. */
export declare function buildEvidence(input: RecordingInput): Evidence;
export {};
