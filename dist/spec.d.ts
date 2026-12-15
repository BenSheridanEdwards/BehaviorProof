import type { CapturedRef, MeasuredSpec, SpecComparison, SpecEntry, SpecNotCompared, SpecProposal, UnreadSpecEntry } from "./types.js";
export declare const SPEC_DIRECTORY = ".behaviorproof/specs/";
export type ProvenBehaviour = {
    key: string;
    feature: string;
    statement: string;
    complete: boolean;
    tests: {
        path: string;
        line: number;
        title: string;
    }[];
};
export declare function isSpecPath(path: string): boolean;
export declare function isPlainKey(text: string): boolean;
type ParseSpecDocumentResult = {
    entries: SpecEntry[];
    unread: UnreadSpecEntry[];
};
/**
 * Reads one spec document. Entries live as list items under a `## Behaviours`
 * heading, each `` `key`: Given …, when …, then … ``. A bullet that is not a
 * readable entry is returned as unread rather than dropped.
 */
export declare function parseSpecDocument(path: string, source: string): ParseSpecDocumentResult;
/**
 * Joins stated intent to proven behaviour on the key. Every spec entry is
 * proven or unproven; every accepted behaviour no entry names is unstated.
 * A key whose two wordings have drifted becomes a proposal for a person.
 */
export declare function compareSpec(entries: SpecEntry[], unread: UnreadSpecEntry[], accepted: ProvenBehaviour[]): MeasuredSpec;
/** What BehaviorProof could not read when it did not compare the spec. */
export declare const SPEC_UNREAD: Record<SpecNotCompared, string>;
/**
 * The head's stated intent measured against the accepted behaviours it
 * proves, or nothing when the repository states nothing. When capture did not
 * read the evidence the comparison rests on, every count would rest on it, so
 * the spec is not compared, has no proven count or coverage, and says why
 * (#605).
 */
export declare function compareHeadSpec(head: Pick<CapturedRef, "specs" | "unreadSpecs">, accepted: ProvenBehaviour[], notCompared: SpecNotCompared | undefined): SpecComparison | undefined;
/**
 * The spec wording a person would have to change for the spec to agree with
 * what the suite proves. A proposal, never an edit: the spec carries
 * narrative that belongs to its author.
 */
export declare function renderSpecProposals(proposals: SpecProposal[]): string;
export {};
