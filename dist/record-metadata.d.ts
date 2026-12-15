import type { CaptureArtifact, TestChange } from "./types.js";
export declare function changedFileFields(capture: CaptureArtifact): {
    githubChanges?: import("./types.js").PathChange[];
    specChanges?: import("./types.js").PathChange[];
    catalogueChange?: never;
    prDeclaration?: {
        kind: "none";
    };
    fileGroups?: import("./types.js").ChangedFileGroup[];
    e2eFileChanges?: string[];
    ignoredFileCount?: number;
    changedFileCount?: number;
} | {
    githubChanges?: import("./types.js").PathChange[];
    specChanges?: import("./types.js").PathChange[];
    catalogueChange: {
        added: string[];
        changed: string[];
        removed: string[];
    };
    prDeclaration?: {
        kind: "none";
    };
    fileGroups?: import("./types.js").ChangedFileGroup[];
    e2eFileChanges?: string[];
    ignoredFileCount?: number;
    changedFileCount?: number;
};
export declare function noBehaviourChangeField(undeclaredChanges: TestChange[], prBody: string): {
    noBehaviourChangeDeclared?: true;
};
