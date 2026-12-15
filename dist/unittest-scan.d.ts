export type PythonStatement = {
    tokens: string[];
    indent: number;
    line: number;
    end: number;
};
export declare class PythonProblem {
    readonly line: number;
    readonly detail: string;
    constructor(line: number, detail: string);
}
export declare function stringValue(token: string | undefined): string | undefined;
export declare function scanPython(source: string): PythonStatement[];
export declare function splitTokens(tokens: string[], separator?: string): string[][];
