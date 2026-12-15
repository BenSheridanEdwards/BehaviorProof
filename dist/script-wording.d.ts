import type { TestFact } from "./types.js";
export declare function shortOutcome(text: string): string;
export declare function scriptWording(test: TestFact): {
    given: string;
    when: string;
    then: string[];
};
