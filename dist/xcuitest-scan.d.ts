export type SwiftToken = {
    text: string;
    start: number;
    end: number;
    line: number;
};
export type SwiftStatement = {
    tokens: SwiftToken[];
    body?: SwiftStatement[];
    line: number;
    end: number;
};
export declare class SwiftProblem extends Error {
    readonly line: number;
    readonly detail: string;
    constructor(line: number, detail: string);
}
export declare function scanSwift(source: string, options?: {
    interpolation?: true;
}): SwiftToken[];
export declare function matching(tokens: SwiftToken[]): Map<number, number>;
export declare function swiftStatements(tokens: SwiftToken[]): SwiftStatement[];
export declare function splitSwift(tokens: SwiftToken[], separator?: string): SwiftToken[][];
export declare function swiftString(text: string | undefined): string | undefined;
