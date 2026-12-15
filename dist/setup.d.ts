export interface FilePlan {
    path: string;
    text: string;
    state: "write" | "unchanged" | "kept";
}
export declare function planFiles(shipped: Record<string, string>, existing: Record<string, string>): FilePlan[];
export declare function renderSetup(plans: FilePlan[]): string;
export declare function withPointer(text: string, skillsFolder?: string): string;
export declare function assessmentSetupLines(assessment?: {
    enabled: boolean;
    provider?: "openai" | "anthropic";
}): string;
