export { classifyCall } from "./extract-declarations.js";
import ts from "typescript";
import { type ResolvedModule } from "./extract-source.js";
export { stableTestId, parses } from "./extract-source.js";
export { titleDeduction } from "./extract-grade.js";
import type { TestFact, UnparsedTest } from "./types.js";
export type ExtractedTests = {
    parses: true;
    facts: TestFact[];
    unparsed: UnparsedTest[];
    emptyLoop?: number;
    plainTests?: number;
} | {
    parses: false;
    facts: [];
    unparsed: [UnparsedTest];
};
export type { ResolvedModule } from "./extract-source.js";
export type ExtractOptions = {
    resolve?: ((specifier: string) => ResolvedModule | undefined) & {
        locate?: (specifier: string) => string | undefined;
    };
    browserImports?: string[];
    scriptPatterns?: string[];
    testLikePath?: (path: string) => boolean;
    scriptCompanions?: string[];
    onScriptSupport?: (path: string) => void;
};
export declare function moduleSpecifiers(path: string, source: string, options?: {
    dynamic?: boolean;
}): string[];
export declare function testFunctionSpecifiers(path: string, source: string): string[];
export type ScriptBodyOptions = {
    onEvidence?: (node: ts.Node) => void;
    localFile: (node: ts.Node) => boolean;
    companions?: ts.SourceFile[];
    guardAssertion: (node: ts.Node) => {
        matcher: string;
        phrase: string;
    } | undefined;
    skipDeclaration: (node: ts.Node) => boolean;
    namedCheck: (node: ts.CallExpression) => {
        kind: "step" | "outcome" | "ignored";
        phrase: string;
        source?: boolean;
    } | undefined;
    localFunctions: (node: ts.Node) => {
        body: ts.Node;
        name: string;
    }[];
    assertNames: (node: ts.Node) => ReadonlySet<string>;
    companionPath: (node: ts.Node) => string | undefined;
    resolve?: ExtractOptions["resolve"];
    dataAssertion: (call: ts.CallExpression, parts: string[]) => {
        matcher: string;
        phrase: string;
        human?: boolean;
        precondition?: boolean;
    } | undefined;
};
export declare function inspectScriptBody(sourceFile: ts.SourceFile, title: string, options: Omit<ScriptBodyOptions, "assertNames" | "companionPath">): {
    outcomes: string[];
    facts: {
        orientation: {
            score: number;
            deductions: import("./types.js").Deduction[];
        };
        readability: {
            score: number;
            deductions: import("./types.js").Deduction[];
        };
        unphrasedOutcomes?: string[];
        preferredOutcomes?: string[];
        preconditions?: string[];
        expectations: string[];
        stepHelpers?: Record<string, string>;
        stepCounts?: number[];
        setup?: string[];
        semanticLocators: string[];
        steps: string[];
        assertionCounts?: number[];
        interactions: string[];
        assertions: string[];
    };
};
export declare const UNTITLED_TEST = "test has no title, so it has no test ID";
export declare const unreadCallRange: (entry: UnparsedTest) => readonly [number, number] | undefined;
export declare function extractTests(path: string, source: string, options?: ExtractOptions): ExtractedTests;
export declare function extractTestFacts(path: string, source: string, options?: ExtractOptions): TestFact[];
