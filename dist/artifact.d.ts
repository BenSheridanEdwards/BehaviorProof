import type { CaptureArtifact, CatalogueEntry } from "./types.js";
export declare const MAX_REF_ENTRIES = 20000;
export declare const MAX_TEXT = 4096;
export declare const MAX_ITEMS = 100;
export declare const MAX_SOURCE = 20000;
export declare const MAX_PR_BODY = 100000;
export declare const MAX_LINE = 10000000;
export declare const MAX_TEST_CHANGES = 10000;
export declare const MAX_CODE_CHANGES = 100000;
export declare const MAX_SPEC_CHANGES = 20000;
export declare const MAX_GITHUB_CHANGES = 20000;
export declare const MAX_REMOVED_LITERALS = 256;
export declare const MAX_REMOVED_LITERALS_PER_FILE = 32;
export declare function parseCaptureArtifact(value: unknown): CaptureArtifact;
export declare function parseCatalogue(value: unknown): {
    key: string;
    feature: string;
    given: string;
    when: string;
    then: string[];
    testIds: string[];
}[];
export declare function readCatalogue(source: string): {
    entries: CatalogueEntry[];
} | {
    reason: string;
};
export type AssessmentConfig = {
    provider?: "openai" | "anthropic";
    enabled: boolean;
    model?: string;
};
export type ReachMap = Record<string, string[]>;
export type BehaviorProofConfig = {
    playwrightImports: string[];
    ignore: string[];
    cucumber: boolean;
    scripts: string[];
    unittest: boolean;
    xcuitest: boolean;
    assessment: AssessmentConfig;
    reach: ReachMap;
};
export declare const CONFIG_PATH = ".behaviorproof/config.json";
export declare const DEFAULT_CONFIG: BehaviorProofConfig;
export declare function parseConfig(value: unknown): BehaviorProofConfig;
type ReadConfigResult = {
    config: BehaviorProofConfig;
    refused?: {
        file: "config" | "reach";
        reason: string;
    };
};
export declare function readConfig(source: string): ReadConfigResult;
export type LocalConfig = {
    anthropicApiKey?: string;
    openaiApiKey?: string;
};
export declare const LOCAL_CONFIG_PATH = ".behaviorproof/local.json";
export declare function parseLocalConfig(value: unknown): LocalConfig;
export {};
