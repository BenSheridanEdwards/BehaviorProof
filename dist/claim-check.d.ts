import { z } from "zod";
export declare const claimJsonSchema: z.core.JSONSchema.JSONSchema;
/** Check model findings against facts supplied by the head-tree reader. */
export declare function checkClaimFindings(raw: unknown, input: {
    prBody: string;
    headLines: (path: string) => number | undefined;
}): {
    findings: ({
        question: "claim";
        quote: string;
        answer: "yes" | "no" | "not sure";
        confidence: number;
        reasons: string;
        citations: {
            path: string;
            line: number;
        }[];
    } | {
        question: "change";
        answer: "yes" | "no" | "not sure";
        confidence: number;
        reasons: string;
        citations: {
            path: string;
            line: number;
        }[];
    })[];
    dropped: number;
};
