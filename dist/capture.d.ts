import { type BehaviorProofConfig } from "./artifact.js";
import type { CaptureArtifact, SuiteRef } from "./types.js";
export type CaptureLimits = {
    sourceReads: number;
    codeChanges: number;
    specChanges: number;
    githubChanges: number;
    testChanges: number;
    testFiles: number;
    specFiles: number;
    helperModules: number;
    listingBytes: number;
    refEntries: number;
    text: number;
    items: number;
    source: number;
    prBody: number;
    lines: number;
    fileBytes: number;
};
export declare const CAPTURE_LIMITS: Readonly<CaptureLimits>;
export type CaptureOptions = {
    cwd: string;
    baseRef: string;
    headRef: string;
    prBody: string;
};
export declare function pathChangedPaths(repository: string, baseRef: string, headRef: string, literalPath: string): string[];
export type ChangedHeadPath = {
    lines: [number, number][];
    deletionOnly: boolean;
};
/** One bounded diff between capture's refs. No partial diff can name unrun lines. */
export declare function changedHeadLines(repository: string, baseRef: string, headRef: string): Map<string, ChangedHeadPath> | undefined;
export type SuiteOptions = Record<"cwd" | "ref", string> & {
    config?: BehaviorProofConfig;
};
export declare function captureSuite(options: SuiteOptions, limits?: Readonly<CaptureLimits>): SuiteRef;
export declare function forkPoint(cwd: string, base: string, head: string): string;
export declare function captureRepository(options: CaptureOptions, limits?: Readonly<CaptureLimits>): CaptureArtifact;
