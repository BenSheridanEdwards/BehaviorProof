import ts from "typescript";
import type { ExtractOptions } from "./extract.js";
export declare function companions(file: ts.SourceFile, resolve: ExtractOptions["resolve"], allowed: (path: string) => boolean, preloads?: string[]): ts.SourceFile[];
export declare function skipDeclaration(node: ts.Node): boolean;
