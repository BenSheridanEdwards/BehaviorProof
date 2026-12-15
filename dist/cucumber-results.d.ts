import { z } from "zod";
import { type ResultRow } from "./results.js";
type Step = {
    status: string;
    error_message?: string | undefined;
    duration?: number | undefined;
};
type ReportStep = {
    result: Step;
    keyword?: string | undefined;
    line?: number | undefined;
    hidden?: boolean | undefined;
    embeddings?: {
        data: string;
        mime_type: string;
    }[] | undefined;
};
type Element = {
    type: string;
    name: string;
    line: number;
    steps: ReportStep[];
    before?: {
        result: Step;
    }[] | undefined;
    after?: {
        result: Step;
    }[] | undefined;
};
type Report = {
    uri: string;
    elements: Element[];
}[];
type Skipped = {
    path: string;
    line: number;
    reason: string;
};
type Conversion = {
    rows: ResultRow[];
    skipped: Skipped[];
} | {
    refused: string;
};
export declare const cucumberReportSchema: z.ZodType<Report>;
export declare function cucumberRows(report: Report, readSource: (path: string) => string | undefined, cwd?: string): Conversion;
export {};
