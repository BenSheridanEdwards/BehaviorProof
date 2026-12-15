import type { CatalogueEntry, CapturedRef } from "./types.js";
export declare function catalogueChange(base?: CatalogueEntry[], head?: CatalogueEntry[]): {
    added: string[];
    changed: string[];
    removed: string[];
};
export declare function catalogueEvidence(base: Pick<CapturedRef, "catalogue">, head: Pick<CapturedRef, "catalogue" | "tests">, changedPaths: ReadonlySet<string>): {
    changed: boolean;
    newKeys: string[];
};
