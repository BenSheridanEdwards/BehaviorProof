// Look up runs and metadata, then download only the bound artifact.
// This lookup never deletes an artifact or writes a file. The step writes
// the hand-over. See .agents/ARCHITECTURE.md ("The results lookup").
import { z } from "zod";
// A missing field reads as '?', which binding treats as unusable.
const field = (value) => z.string().min(1).catch("?").parse(value);
const asRun = (run) => ({
    id: run.id,
    url: field(run.html_url),
    event: field(run.event),
    repository: field(run.repository?.full_name),
    headSha: field(run.head_sha),
    attempt: run.run_attempt,
    status: field(run.status),
    attemptStartedAt: field(run.run_started_at),
    workflowPath: field(run.path),
});
export async function lookupRunArtifact(input) {
    const { github, repo, headSha, workflow, artifactName, archive, bind, reasons, } = input;
    const artifact = artifactName;
    const repository = `${repo.owner}/${repo.repo}`;
    const runs = [];
    const artifacts = [];
    try {
        const { data: listed } = await github.rest.actions.listWorkflowRunsForRepo({
            ...repo,
            head_sha: headSha,
            per_page: 100,
        });
        if (listed.total_count > 100)
            return { handOver: { workflow, artifact, reason: reasons.runs } };
        const kept = listed.workflow_runs.filter((run) => run.name === workflow);
        const attempts = kept.reduce((sum, run) => sum + run.run_attempt, 0);
        if (attempts > 100)
            return { handOver: { workflow, artifact, reason: reasons.attempts } };
        for (const run of kept) {
            runs.push(asRun(run));
            for (let attempt = 1; attempt < run.run_attempt; attempt += 1) {
                const { data: earlier } = await github.rest.actions.getWorkflowRunAttempt({
                    ...repo,
                    run_id: run.id,
                    attempt_number: attempt,
                });
                runs.push(asRun(earlier));
            }
            const { data: named } = await github.rest.actions.listWorkflowRunArtifacts({
                ...repo,
                run_id: run.id,
                name: artifactName,
                per_page: 100,
            });
            if (named.total_count > 100)
                return { handOver: { workflow, artifact, reason: reasons.artifacts } };
            for (const item of named.artifacts)
                artifacts.push({
                    id: item.id,
                    runId: item.workflow_run?.id ?? run.id,
                    name: field(item.name),
                    sizeInBytes: item.size_in_bytes,
                    createdAt: field(item.created_at),
                    expired: item.expired === true,
                });
        }
    }
    catch {
        return { handOver: { workflow, artifact, reason: reasons.read } };
    }
    const bound = bind({ repository, runs, artifacts, headSha, artifactName });
    if (!bound.bound)
        return { handOver: { workflow, artifact, repository, runs, artifacts } };
    try {
        const { data } = await github.rest.actions.downloadArtifact({
            ...repo,
            artifact_id: bound.artifact.id,
            archive_format: "zip",
        });
        return {
            handOver: { workflow, artifact, repository, runs, artifacts, archive },
            bytes: Buffer.from(data),
        };
    }
    catch {
        return { handOver: { workflow, artifact, reason: reasons.download } };
    }
}
