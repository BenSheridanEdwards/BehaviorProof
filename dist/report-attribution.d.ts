import type { BehaviourReport, CaptureArtifact } from "./types.js";
export declare function catalogueChecks(capture: CaptureArtifact, gate: BehaviourReport): {
    ids: Set<string>;
    unsupported: boolean;
    details: string;
};
