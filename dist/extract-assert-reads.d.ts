import ts from "typescript";
interface AssertionReads {
    [name: string]: string;
}
export declare const READS: AssertionReads;
export declare function isPage(scope: ts.SignatureDeclaration, parameter: ts.ParameterDeclaration, name: string): boolean;
export declare function readValue(actual: ts.Expression): ts.Expression;
export declare function isNewPage(initial: ts.Expression): boolean;
export declare function isScopedLocator(target: ts.Expression | undefined, semantic: (name: string) => boolean, resolve: (node: ts.Expression, mode: "page" | "value") => ts.Expression | undefined): boolean;
export declare function namesProductSurface(target: ts.Expression | undefined): boolean;
export declare function assertionTargets(target: ts.Expression | undefined, polled: boolean): ts.Expression[];
type Locate = (node: ts.Expression, mode: "page" | "value") => ts.Expression | undefined;
/** True when an assertion on `target` reads a product surface. */
export declare function productTarget(target: ts.Expression | undefined, polled: boolean, semantic: (name: string) => boolean, locate: Locate): boolean;
export declare function soleDeclaration(node: ts.Identifier): ts.Declaration | undefined;
export declare function parameterOf(declaration: ts.Node): ts.ParameterDeclaration | undefined;
export {};
