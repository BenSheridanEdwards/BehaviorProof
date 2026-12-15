import type { BehaviourReport } from "./types.js";
export declare function splitGaps(report: BehaviourReport): {
    pr: import("./types.js").CoverageGap[];
    suite: import("./types.js").CoverageGap[];
};
