import type { CapturedPathChange, PathChange, ChangeRecord } from "./types.js";
import type { DescriptionState } from "./unread-evidence.js";
export declare const FILE_LIMIT = 10;
export declare function truncateMarkdown(value: string, limit: number): string;
export declare function truncateMarkdownQuote(value: string, limit: number): string;
/** Whether the "&" at this index starts a character reference, which prose escapes. */
export declare function startsCharacterReference(text: string, index: number): boolean;
export declare function markdownTextWithCode(value: string, limit?: number): string;
export declare const CAUTION_LINE_LIMIT = 400;
export declare function markdownText(value: string, limit?: number): string;
export declare function displayKey(markdown: string): string;
export declare function recordContent(value: string): string;
export declare function inlineCode(value: string): string;
export declare function fileStatus(status: PathChange["status"]): string;
export declare function fileList(paths: string[], changes?: CapturedPathChange[], labels?: "all" | "moves"): string;
/** The one-line record's visible line for these changed production paths. */
export declare function oneLineText(paths: string[], changes?: CapturedPathChange[]): string;
export declare const COMPACT_NO_CHANGES = "No production code or E2E changes.";
export declare const COMPACT_NONE_AGREES = "This matches the PR's \"Behaviour change: none\".";
export declare const COMPACT_NONE_SCOPE_NARROWED = "The setup change narrows which tests BehaviorProof reads, so the record can't confirm the PR's \"Behaviour change: none\".";
export declare const REACH_SETUP_SENTENCE = "BehaviorProof can't yet link app code to the tests that cover it in this repository. [How to link app code to its tests](https://github.com/BenSheridanEdwards/BehaviorProof#reach-map)";
export declare const COMPACT_NONE_UNCONFIRMED = "The evidence can't confirm the PR's \"Behaviour change: none\".";
/** True when a record's visible content is exactly one of the one-line records. */
export declare function isOneLineRecord(record: string): boolean;
export declare function declarationText(text: string): string;
export declare function cautionLine(reason: string): string;
export declare function testLanguage(path: string): string;
export declare const statementLine: (text: string, path?: string) => string;
export declare function emphasise(statementText: string, path?: string, limit?: number): string;
export declare function declarationBadge(declared: boolean, description: DescriptionState): string;
export declare function supportFileLine(record: ChangeRecord, description?: DescriptionState): string;
export declare function cappedDetailLines<T>(entries: T[], line: (entry: T) => string): string[];
