import type { ResultsBindingInput, ResultsBinding, ResultsRun, ResultsArtifact } from "./results.js";
type Repository = {
    owner: string;
    repo: string;
};
type ApiRun = {
    id: number;
    run_attempt: number;
    name?: unknown;
    html_url?: string | null;
    event?: string | null;
    repository?: {
        full_name?: string | null;
    } | null;
    head_sha?: string | null;
    status?: string | null;
    run_started_at?: string | null;
    path?: string | null;
};
type ApiArtifact = {
    id: number;
    size_in_bytes: number;
    name?: string | null;
    created_at?: string | null;
    expired?: unknown;
    workflow_run?: {
        id: number;
    } | null;
};
export type ActionsLookupClient = {
    rest: {
        actions: {
            listWorkflowRunsForRepo: (params: Repository & {
                head_sha: string;
                per_page: number;
            }) => Promise<{
                data: {
                    total_count: number;
                    workflow_runs: ApiRun[];
                };
            }>;
            getWorkflowRunAttempt: (params: Repository & {
                run_id: number;
                attempt_number: number;
            }) => Promise<{
                data: ApiRun;
            }>;
            listWorkflowRunArtifacts: (params: Repository & {
                run_id: number;
                name: string;
                per_page: number;
            }) => Promise<{
                data: {
                    total_count: number;
                    artifacts: ApiArtifact[];
                };
            }>;
            downloadArtifact: (params: Repository & {
                artifact_id: number;
                archive_format: "zip";
            }) => Promise<{
                data: ArrayBufferLike;
            }>;
        };
    };
};
export type LookupReasons = {
    runs: string;
    attempts: string;
    artifacts: string;
    read: string;
    download: string;
};
type HandOver = {
    workflow: string;
    artifact: string;
};
type Metadata = HandOver & {
    repository: string;
    runs: ResultsRun[];
    artifacts: ResultsArtifact[];
};
export type RunArtifactLookup = {
    handOver: HandOver & {
        reason: string;
    };
} | {
    handOver: Metadata;
} | {
    handOver: Metadata & {
        archive: string;
    };
    bytes: Buffer;
};
export declare function lookupRunArtifact(input: {
    github: ActionsLookupClient;
    repo: Repository;
    headSha: string;
    workflow: string;
    artifactName: string;
    archive: string;
    bind: (input: ResultsBindingInput) => ResultsBinding;
    reasons: LookupReasons;
}): Promise<RunArtifactLookup>;
export {};
