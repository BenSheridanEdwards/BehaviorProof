import ts from "typescript";
export declare function failureMessage(phrase: string): boolean;
export declare function dataAssertion(call: ts.CallExpression, parts: string[], includeUninformative?: boolean): {
    matcher: string;
    human: boolean;
    precondition: boolean;
    phrase: string;
} | undefined;
export declare function guardAssertion(node: ts.Node): {
    matcher: string;
    phrase: string;
} | undefined;
export declare function namedCheck(call: ts.CallExpression): {
    kind: "step";
    phrase: string;
    source?: never;
} | {
    kind: "ignored";
    phrase: string;
    source?: never;
} | {
    kind: "outcome";
    phrase: string;
    source?: never;
} | {
    kind: "outcome";
    phrase: string;
    source: boolean;
} | undefined;
export declare function outcomeCheck(node: ts.Node, name: string, parts?: string[]): {
    name: string;
    condition: string;
} | undefined;
