import type { AgentAssessment, CaptureArtifact } from "./types.js";
type ReviewerOptions = {
    apiKey: string;
    model?: string;
    fetcher?: typeof fetch;
    retryDelayMs?: number;
    timeoutMs?: number;
};
export declare function reviewBehaviours(capture: CaptureArtifact, options: ReviewerOptions & {
    provider: "openai" | "anthropic";
}): Promise<AgentAssessment>;
export declare function reviewWithOpenAI(capture: CaptureArtifact, options: ReviewerOptions): Promise<AgentAssessment>;
export {};
