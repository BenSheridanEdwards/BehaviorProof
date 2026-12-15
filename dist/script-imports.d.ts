import type ts from "typescript";
import type { ExtractOptions } from "./extract.js";
type Resolve = NonNullable<ExtractOptions["resolve"]>;
export declare function importedModules(file: ts.SourceFile, resolve: Resolve, isSupport: (path: string) => boolean): string[];
export {};
