import { type CoverageOutput, type CoverageView, type CoverageLines, type CoverageOmission } from "./coverage.js";
import type { CapturedPathChange, CodeReport, PathChange } from "./types.js";
export declare function unmappedSegment(code: CodeReport | undefined, coverage?: CoverageView): string;
/**
 * Said in place of the advice to link app code when a recording exists but
 * is incomplete: that advice is for a repository with no recording at all.
 * `where` names the files it is about, such as " in these files".
 */
export declare function incompleteRecordingSentence(omitted: readonly CoverageOmission[], where: string): string;
export declare function setupSentence(coverage: CoverageView | undefined, where?: string): string;
export declare function pathsNeedingSetup(code: CodeReport, coverage?: CoverageView): string[];
/** The summary line's comment-only segment, or "" when there is none. */
export declare function commentOnlySegment(code: CodeReport | undefined): string;
export declare function renderCodeChanged(code: CodeReport | undefined, coverage?: CoverageView, codeChanges?: CapturedPathChange[]): string;
export declare function coverageItems(items: string[]): string;
export declare function fallbackLine(paths: string[], output: CoverageOutput | undefined): string;
export declare function coverageList(files: CoverageLines[]): string;
export declare function coverageDetail(coverage: CoverageView): string;
export declare function renderGithubChanges(changes?: PathChange[]): string;
export declare function renderMapChange(code: CodeReport | undefined): string;
