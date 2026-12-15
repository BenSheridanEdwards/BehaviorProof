import type { MapEntry } from "./source-map.js";
export type Lines = [number, number][];
export type CoverageRange = {
    startOffset: number;
    endOffset: number;
    count: number;
};
export type ScriptLines = {
    executable: Lines;
    ran: Lines;
};
export declare function mergeLines(lines: Lines): Lines;
/**
 * A script with no map maps to itself: each line that holds a token is
 * executable, and it ran when V8's innermost range there counted above zero.
 */
export declare function classifyScript(text: string, ranges: CoverageRange[]): ScriptLines | undefined;
/** The 1-based lines of a source file that hold code, or undefined. */
export declare function sourceCodeLines(text: string, path: string): Set<number> | undefined;
/** Token spans of the script V8 ran, with its line starts, or undefined. */
export declare function scriptTokens(text: string): {
    spans: [number, number][];
    lineStarts: readonly number[];
} | undefined;
type CountSpan = [number, number, number];
export declare function innermostCounts(ranges: CoverageRange[]): CountSpan[] | undefined;
export type MappedSource = {
    executable: Set<number>;
};
/**
 * Mark source lines through a map. Each entry stands for the built code in
 * its span, up to the next entry on that line, and the first token in that
 * span is where it is tested. A source line is executable when its own file
 * holds code there and an entry's span holds a token. It ran when the
 * innermost range at that token counted above zero.
 */
export declare function mapLines(input: {
    entries: MapEntry[];
    script: NonNullable<ReturnType<typeof scriptTokens>>;
    counts: CountSpan[];
    sources: Map<number, MappedSource>;
}): Map<number, ScriptLines>;
export {};
