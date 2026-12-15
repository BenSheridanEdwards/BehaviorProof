import type { CaptureArtifact, OverCap, Refusal } from "./types.js";
export declare function overCapReason(overCap: OverCap): string;
export declare function refusalReason(refusal: Refusal): string;
export declare function forRef(sentence: string, ref: string): string;
export declare function captureFailureReasons(capture: CaptureArtifact): string[];
