/** One mapping entry: a position in the built script and, if any, its source. */
export type MapEntry = {
    line: number;
    column: number;
    source?: number;
    sourceLine?: number;
};
export type SourceMap = {
    sources: (string | null)[];
    sourcesContent: (string | null)[];
    sourceRoot: string;
    entries: MapEntry[];
};
/** Parse a map's JSON text. Anything this reader cannot use is undefined. */
export declare function parseSourceMap(text: string): SourceMap | undefined;
/** The map a script names in its last sourceMappingURL comment, if any. */
export declare function sourceMappingUrl(script: string): string | undefined;
/** The JSON text of an inline `data:` map, or undefined for any other URL. */
export declare function inlineSourceMap(url: string): string | undefined;
