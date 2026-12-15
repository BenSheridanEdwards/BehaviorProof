import type { Deduction } from "./types.js";
export declare function titleDeduction(title: string): Deduction | undefined;
type BodyGrade = {
    title: string;
    interactions: string[];
    assertions: string[];
    semanticLocators: string[];
    stepCount: number;
    semanticStepCount: number;
    describedAssertions: number;
    nodeAssertCall: boolean;
    implementationAssertion: boolean;
    structuralSelector: boolean;
    arbitraryWait: boolean;
};
export declare function gradeBody(input: BodyGrade): {
    orientation: {
        score: number;
        deductions: Deduction[];
    };
    readability: {
        score: number;
        deductions: Deduction[];
    };
};
export {};
