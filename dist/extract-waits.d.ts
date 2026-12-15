export declare function setupWaitTracker(assertions: string[], outcomes: string[], expectations: string[], options: {
    unphrasedOutcomes: string[];
    script: boolean;
}): {
    record: (matcher: string | undefined) => void;
    discard: () => number;
};
