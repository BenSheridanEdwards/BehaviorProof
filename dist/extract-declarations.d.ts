import ts from "typescript";
export declare const TEST_CALLS: Set<string>;
interface TestModifierReasons {
    skip: string;
    fixme: string;
    [name: string]: string;
}
export declare const NOT_RUNNING: TestModifierReasons;
export declare function dottedName(expression: ts.Expression): string[] | undefined;
type TestCall = {
    kind: "test" | "suite";
    modifiers: string[];
};
export declare function classifyCall(expression: ts.Expression): TestCall | undefined;
export declare function notRunningModifier(modifiers: string[]): string | undefined;
export declare function bindingChecker(file: ts.SourceFile): ts.TypeChecker;
export declare function isPlaywrightTest(expression: ts.Expression): boolean;
export declare function isAnnotation(node: ts.CallExpression): boolean;
export declare function runtimeSkip(body: ts.Node): string | undefined;
export declare function isWrapper(node: ts.Node): node is ts.ParenthesizedExpression | ts.AwaitExpression | ts.AsExpression | ts.TypeAssertion | ts.SatisfiesExpression | ts.NonNullExpression;
export declare function unwrap(node: ts.Expression | undefined): ts.Expression | undefined;
export declare function literalKey(key: ts.Expression): string | undefined;
export declare function methodCall(node: ts.CallExpression): {
    name: string;
    receiver: ts.Expression;
} | undefined;
export type ScopeSkip = {
    skipped?: string;
    unknown?: string;
};
export declare function scopeSkip(body: ts.Node, place: "suite" | "file"): ScopeSkip;
export declare function suiteSkip(modifiers: string[], body: ts.Node, outer: ScopeSkip): ScopeSkip;
export {};
