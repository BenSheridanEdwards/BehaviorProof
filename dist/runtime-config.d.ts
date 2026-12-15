export type AgentMode = "none" | "required";
export type AssessmentRuntime = {
    provider: "openai" | "anthropic";
    agent: AgentMode;
    model?: string;
    apiKey?: string;
    configUnread?: string;
};
export type ResolveAssessmentOptions = {
    cwd: string;
    agent?: AgentMode;
    env?: NodeJS.ProcessEnv;
};
/**
 * Resolve how the behaviour assessment runs for this invocation.
 *
 * Precedence, first set value wins:
 * - Mode: `agent` option, `BEHAVIORPROOF_ASSESSMENT`, committed
 *   `assessment.enabled`, off.
 * - Model: `BEHAVIORPROOF_MODEL`, committed `assessment.model`, the
 *   reviewer default.
 * - API key: the provider environment key, then its key in gitignored
 *   `.behaviorproof/local.json`. The committed config cannot hold a key.
 */
export declare function resolveAssessmentRuntime(options: ResolveAssessmentOptions): AssessmentRuntime;
