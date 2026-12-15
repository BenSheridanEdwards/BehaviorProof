export * from "@playwright/test";
/** Where the recorder writes, inside each project's output folder. */
export declare const RECORDING_FOLDER = "behaviorproof-coverage";
export declare function projectName(name: string): string;
/** Playwright's `test`, with each Chromium test's `page` recorded. */
export declare const test: import("@playwright/test").TestType<import("@playwright/test").PlaywrightTestArgs & import("@playwright/test").PlaywrightTestOptions & object, import("@playwright/test").PlaywrightWorkerArgs & import("@playwright/test").PlaywrightWorkerOptions & {
    behaviorproofWorker: void;
}>;
export default test;
