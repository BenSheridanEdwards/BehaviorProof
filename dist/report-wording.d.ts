import type { BehaviourReport, ChangeRecord, ContractDelta } from "./types.js";
/**
 * A saved reason that names a declared behaviour only by its ID names it by
 * its statement when the report holds that behaviour. Otherwise the ID stays,
 * so the line still says which behaviour it is about.
 */
export declare function namedReason(reason: string, report: BehaviourReport): string;
/** Adapt stored reasons for the wording used in the comment. */
export declare function visibleReason(reason: string): string;
export declare function lostEdgeTail(record: ChangeRecord): string;
export declare function renderAssertionCounts(contract: ContractDelta | undefined, limit: number): string[];
export declare function widenedVerdictSentence(contract: ContractDelta, scope: string): string;
export declare function keptVerdictSentence(contract: ContractDelta): string;
/**
 * Whether the pull request declared a change, as the entry's badge says.
 * `unread` means the PR description could not be read, so nobody can say.
 */
export type ChangeDeclaration = "declared" | "undeclared" | "unread";
export declare function verdictSentence(contract: ContractDelta, declaration: ChangeDeclaration): string;
/**
 * The changed verdict's sentence when it adds no words of its own: under a
 * `−` line and a `+` line it only repeats them, so the record leaves it out.
 */
export declare const BARE_CHANGED_SENTENCE = "  - The test now proves something different.";
