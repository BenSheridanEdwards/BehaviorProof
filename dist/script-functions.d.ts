import ts from "typescript";
type LocalFunction = {
    body: ts.Node;
    name: string;
};
export declare class ScriptDepthError extends Error {
    constructor();
}
export declare function referencedFunctions(node: ts.Node): LocalFunction[];
export declare function exportedFunctions(file: ts.SourceFile): LocalFunction[];
type StepSource = {
    onEvidence?: (node: ts.Node) => void;
    companionPath: (node: ts.Node) => string | undefined;
};
export declare function stepHelperName(node: ts.Node, script: StepSource | undefined, names: string[]): string | undefined;
export {};
