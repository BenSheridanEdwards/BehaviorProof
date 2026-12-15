export declare function defaultModel(provider: "openai" | "anthropic"): "claude-opus-5-5" | "gpt-5.4";
type ModelOptions = {
    provider: "openai" | "anthropic";
    apiKey: string;
    model: string;
    schemaName: string;
    schema: unknown;
    instructions: string;
    input: string;
    fetcher?: typeof fetch;
    retryDelayMs?: number;
    timeoutMs?: number;
};
export declare function callStructured(options: ModelOptions): Promise<string>;
export {};
