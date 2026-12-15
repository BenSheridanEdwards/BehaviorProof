import { type BehaviorProofConfig } from "./artifact.js";
import type { CaptureArtifact, CapturedPathChange, CapturedRef, CatalogueEntry, ChangedFileGroup, OverCap, TestChange, UnparsedTest } from "./types.js";
export type NameStatusEntry = {
    code: string;
    from: string;
    to: string;
    contentIdentical?: true;
};
type ReadSource = (path: string) => string | undefined;
export declare function markCommentOnly(changes: CapturedPathChange[], entries: NameStatusEntry[], base: ReadSource, head: ReadSource): CapturedPathChange[];
export declare function pathChanges(entries: NameStatusEntry[], matches: (path: string) => boolean): CapturedPathChange[];
export declare function isSourceFile(path: string): boolean;
export declare function inE2EDirectory(path: string): boolean;
export declare function namedLikeTest(path: string): boolean;
export declare function isUnittestPath(path: string): boolean;
export declare function inUITestDirectory(path: string): boolean;
export declare function isXcuitestPath(path: string): boolean;
export declare function namedCandidateTest(path: string, config: BehaviorProofConfig): boolean;
export declare function isTestLikeSource(path: string): boolean;
export declare function isCandidateTest(path: string, config: BehaviorProofConfig): boolean;
export declare function isStaticTest(path: string, config: BehaviorProofConfig): boolean;
export declare function isIgnored(config: BehaviorProofConfig, path: string): boolean;
export declare function isDocumentation(path: string): boolean;
export declare function isRepositorySettings(path: string): boolean;
export declare function withinCap<T>(items: T[], list: OverCap["list"], cap: number, overCaps: OverCap[]): T[];
export declare const SPEC_DIRECTORY = ".behaviorproof/specs/";
export declare const CATALOGUE_PATH = ".behaviorproof/catalogue.json";
export declare function isProductionCode(headConfig: BehaviorProofConfig, isE2EFile: (path: string) => boolean, path: string): boolean;
type FileGroupScope = {
    config: BehaviorProofConfig;
    baseConfig: BehaviorProofConfig;
    isE2EFile: (path: string) => boolean;
};
export declare function countIgnoredFileEntries(entries: readonly NameStatusEntry[], config: BehaviorProofConfig): number;
export declare function changedFileFields(changed: {
    entries: NameStatusEntry[];
    ignoredFileCount: number;
    testChanges: readonly TestChange[];
    unread: readonly UnparsedTest[];
}, head: FileGroupScope, caps: {
    specChanges: number;
    githubChanges: number;
}, overCaps: OverCap[]): {
    githubChanges?: {
        path: string;
        status: "added" | "modified" | "deleted" | "renamed";
    }[];
    specChanges?: {
        path: string;
        status: "added" | "modified" | "deleted" | "renamed";
    }[];
    fileGroups?: ChangedFileGroup[];
    ignoredFileCount?: number;
    e2eFileChanges?: string[];
    changedFileCount?: number;
};
export declare function scriptMoveOnly(before: {
    path: string;
    source: string;
}, after: {
    path: string;
    source: string;
}): boolean;
export declare function titlesOverlap(before: string, after: string): boolean;
export declare function nameStatusEntries(fields: string[]): NameStatusEntry[];
export declare function reachField(config: BehaviorProofConfig): {
    reach: import("./artifact.js").ReachMap;
} | {
    reach?: never;
};
export type FileProblem = {
    bytes: number;
} | {
    reason: string;
};
type ChangedEvidence = Pick<CapturedRef, "tests"> & {
    catalogue: CatalogueEntry[];
    unparsed: UnparsedTest[];
    unread: (path: string) => boolean;
    incomplete?: (path: string) => boolean;
    problem: (path: string, cached: true) => FileProblem | undefined;
};
export declare function changedEvidenceFields(entries: NameStatusEntry[], base: ChangedEvidence, head: ChangedEvidence, options: {
    baseConfig: BehaviorProofConfig;
    headConfig: BehaviorProofConfig;
    isE2EFile: (path: string) => boolean;
    unread: UnparsedTest[];
}): Pick<CaptureArtifact, "changedEvidenceUnread" | "changedEvidenceIncomplete" | "changedE2EFile" | "catalogueEvidence" | "narrowedTestScope">;
export declare function unparsedAtHead(unparsed: UnparsedTest[], tests: {
    brokenFiles: ReadonlySet<string>;
    noTestFiles: UnparsedTest[];
    changedUnread: ReadonlySet<UnparsedTest>;
}): UnparsedTest[];
export {};
