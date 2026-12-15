import ts from "typescript";
export declare function stableTestId(path: string, suite: string[], title: string): string;
export declare function sourceBlock(node: ts.Node, sourceFile: ts.SourceFile): string;
export declare function parse(path: string, source: string): ts.SourceFile;
export declare function firstSyntaxError(sourceFile: ts.SourceFile): ts.DiagnosticWithLocation | undefined;
export declare function nodeAssertBindings(sourceFile: ts.SourceFile): Set<string>;
export declare function isNodeAssertCall(parts: string[], names: ReadonlySet<string>): boolean;
export declare function moduleSpecifiers(path: string, source: string, options?: {
    dynamic?: boolean;
    runtime?: boolean;
    literal?: (node: ts.Node | undefined) => string | undefined;
}): string[];
export declare function sourceModuleSpecifiers(sourceFile: ts.SourceFile, options?: {
    dynamic?: boolean;
    runtime?: boolean;
    literal?: (node: ts.Node | undefined) => string | undefined;
}): string[];
export declare function declarationCount(scope: ts.Node, name: string): number;
export declare function functionBody(node: ts.Node): ts.Node | undefined;
export declare function parses(path: string, source: string): boolean;
export declare function resolveRelative<T>(fromPath: string, specifier: string, resolve: (specifier: string) => T): T;
export type ResolvedModule = {
    path: string;
    source: string;
    parsed?: ts.SourceFile;
};
export declare function runtimeModuleSpecifiers(file: ts.SourceFile): string[];
export declare function expressionDeclarations(file: ts.SourceFile): (body: ts.ConciseBody) => body is ts.CallExpression;
