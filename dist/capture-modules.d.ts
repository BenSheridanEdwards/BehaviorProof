import { type ResolvedModule, type ExtractOptions } from "./extract.js";
export declare function modulePaths(ref: string, queries: {
    scripts: boolean;
    bytes: number;
    git: (args: string[]) => string;
    listing: (args: string[], bytes: number) => {
        fields: string[];
        complete: boolean;
    };
}): {
    locate: (base: string) => string | undefined;
    unreadable: () => {
        path: string;
        reason: string;
    } | undefined;
};
export declare const PLAYWRIGHT_LIBRARIES: string[];
export declare const RECORDER_IMPORT = "behaviorproof/playwright";
/** The config capture reads: its imports plus the recorder's. */
export declare function withRecorder<C extends {
    playwrightImports: string[];
}>(config: C): C;
export declare function unconfiguredLibrary(path: string, source: string, imports: string[]): string | undefined;
export declare function isPlaywrightSource(source: string | undefined, playwrightImports: string[], path: string, resolve?: (specifier: string) => ResolvedModule | undefined): boolean;
export declare function candidateSource(path: string, source: string, imports: string[], resolve: ExtractOptions["resolve"]): boolean;
export declare function cachedModule(path: string, source: string): ResolvedModule;
