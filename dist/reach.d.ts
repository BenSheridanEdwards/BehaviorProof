import type { ReachMap } from "./artifact.js";
import type { CaptureArtifact, CodeReport } from "./types.js";
export declare function resolveReach(path: string, map: ReachMap): string[];
export type ReachResult = {
    code?: CodeReport;
    codeChanged: (string[] | undefined)[];
};
export declare function placeReach(capture: CaptureArtifact): ReachResult;
