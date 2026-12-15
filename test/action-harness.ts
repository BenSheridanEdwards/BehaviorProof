import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import type { SpawnSyncReturns } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { constants, runInThisContext } from "node:vm";

// The report action's shipped `script:` blocks and the approve workflow, run
// against a fake GitHub client, exactly as test/github-e2e.test.ts has always
// run them. Shared with the synthetic results states, so the gallery's
// statuses come from the same scripts that ship.

export const REPO = { owner: "acme", repo: "sessions" };
export const RESULTS_SHA = "d".repeat(40);
export const MARKER = "<!-- behaviorproof-report -->";
export const SERVER_URL = "https://github.com";

// The report run this harness's report action posts under. Its URL is the
// commit status's target_url, which the approve workflow follows to the run's
// behaviorproof-report artifact.
export const REPORT_RUN_ID = 900;
export const REPORT_RUN_URL = `${SERVER_URL}/${REPO.owner}/${REPO.repo}/actions/runs/${REPORT_RUN_ID}`;

export function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@t",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@t",
    },
  }).trim();
}

export function cli(args: string[]): SpawnSyncReturns<string> {
  return spawnSync(
    process.execPath,
    ["--import", "tsx", "src/cli.ts", ...args],
    { cwd: path.resolve("."), encoding: "utf8" },
  );
}

/** Every `script: |` block in a workflow or action file, dedented, in order. */
export function scriptBlocks(
  yaml: string,
  key: "script" | "run" = "script",
): string[] {
  const lines = yaml.split("\n");
  const blocks: string[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const start = lines[index]!.match(
      new RegExp(`^(\\s*)(?:- )?${key}: (.*)$`),
    );

    if (!start) continue;

    if (!/^[|>](?:[-+]?[1-9]?|[1-9][-+])(?:\s+#.*)?$/.test(start[2]!.trim())) {
      blocks.push(start[2]!);
      continue;
    }

    const keyIndent = start[1]!.length;
    const body: string[] = [];
    let bodyIndent: number | null = null;

    for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
      const line = lines[cursor]!;

      if (line.trim() === "") {
        body.push("");
        continue;
      }

      const indent = line.match(/^\s*/)![0].length;

      if (indent <= keyIndent) break;
      bodyIndent ??= indent;
      body.push(line.slice(bodyIndent));
    }

    blocks.push(body.join("\n").trimEnd());
  }

  return blocks;
}

/**
 * Each step's id and `if:` expression, in order, for a workflow whose one job
 * gives every step an id. The harness runs a step only when its real `if:`
 * holds, so a changed condition changes what the tests see.
 */
export function stepConditions(
  yaml: string,
): { id: string; condition: string | undefined }[] {
  const steps: { id: string; condition: string | undefined }[] = [];

  for (const line of yaml.split("\n")) {
    const id = line.match(/^ {6}- id: (\S+)\s*$/);

    if (id) {
      steps.push({ id: id[1]!, condition: undefined });
      continue;
    }

    if (/^ {6}- /.test(line))
      throw new Error(`a step without an id first: ${line.trim()}`);
    const condition = line.match(/^ {8}if: (.+)$/);

    if (!condition) continue;
    const step = steps.at(-1);

    if (!step) throw new Error(`an if: before any step: ${line.trim()}`);

    if (/^[>|]/.test(condition[1]!))
      throw new Error(`a multi-line if: on step ${step.id} is not modelled`);
    step.condition = condition[1]!.trim();
  }

  return steps;
}

/**
 * Evaluate a step `if:` the way Actions would, for the forms the approve
 * workflow uses: `true`, `false`, string comparisons with `==` and `!=` on
 * `steps.<id>.outputs.<name>` and quoted literals, joined by `&&` and `||`.
 * A missing output is the empty string, as in Actions, and `==` ignores case.
 * Anything else throws, so a new form cannot pass unread. The implicit
 * `success()` always holds here: a failing script throws out of the harness.
 */
export function evaluateCondition(
  condition: string | undefined,
  outputs: Record<string, Record<string, string>>,
): boolean {
  if (condition === undefined) return true;

  const expression = condition
    .replace(/^\$\{\{\s*([\s\S]*?)\s*\}\}$/, "$1")
    .trim();

  const operand = (text: string): string => {
    const literal = text.match(/^'([^']*)'$/);

    if (literal) return literal[1]!;
    const output = text.match(/^steps\.([\w-]+)\.outputs\.([\w-]+)$/);

    if (output) return outputs[output[1]!]?.[output[2]!] ?? "";
    throw new Error(`an if: operand the harness does not model: ${text}`);
  };

  const term = (text: string): boolean => {
    const trimmed = text.trim();

    if (trimmed === "true") return true;

    if (trimmed === "false") return false;
    const comparison = trimmed.match(/^(\S+)\s*(==|!=)\s*(\S+)$/);

    if (!comparison)
      throw new Error(`an if: term the harness does not model: ${trimmed}`);

    const equal =
      operand(comparison[1]!).toLowerCase() ===
      operand(comparison[3]!).toLowerCase();

    return comparison[2] === "==" ? equal : !equal;
  };

  return expression
    .split("||")
    .some((alternative) => alternative.split("&&").every(term));
}

/** Substitute `${{ expr }}` the way Actions would, failing on any unknown expression. */
export function render(script: string, values: Record<string, string>): string {
  return script.replace(
    /\$\{\{\s*([^}]+?)\s*\}\}/g,
    (_, expression: string) => {
      if (!(expression in values))
        throw new Error(`no value for expression ${expression}`);

      return values[expression]!;
    },
  );
}

export type Comment = {
  id: number;
  issue_number: number;
  body: string;
  user?: { login: string };
};

export type Status = {
  sha: string;
  context: string;
  state: string;
  description: string;
  target_url?: string;
  creator?: { login: string };
};

export type WorkflowRun = {
  id: number;
  repository: { full_name: string };
  path: string;
  event: string;
  head_branch: string;
  status: string;
  conclusion: string;
};

export type ApiRun = {
  id: number;
  name: string;
  html_url: string;
  event: string;
  repository: { full_name: string };
  head_sha: string;
  run_attempt: number;
  status: string;
  run_started_at: string;
  path: string;
};

export type ApiArtifact = {
  id: number;
  name: string;
  size_in_bytes: number;
  created_at: string;
  expired: boolean;
  workflow_run: { id: number };
};

export type ActionsState = {
  runs: ApiRun[];
  attempts?: Record<string, ApiRun>;
  totalRuns?: number;
  artifacts: Record<number, ApiArtifact[]>;
  totalArtifacts?: Record<number, number>;
  archives: Record<number, Buffer>;
  fail?: "runs" | "attempt" | "artifacts" | "download";
};

export type GitHubState = {
  comments: Comment[];
  statuses: Status[];
  permissions: Record<string, string>;
  headSha: string;
  dispatches: Dispatch[];
  // The approve workflow now verifies the record against the report run it
  // finds through the commit status, so the fake carries the pull request's
  // author, the default branch, and the report runs with their artifacts.
  prAuthor: string;
  defaultBranch: string;
  workflowRuns: Record<number, WorkflowRun>;
  lookup?: ActionsState;
  lookupCalls: string[];
  reportArtifacts: Record<number, string>;
  botLogin: string;
};

type ApprovalOutputs = {
  verify: Record<string, string>;
  record?: Record<string, string>;
};

export type Dispatch = {
  owner: string;
  repo: string;
  event_type: string;
  client_payload: {
    pull_request: number;
    head_sha: string;
    requested_by: string;
  };
};

export function apiRun(overrides: Partial<ApiRun> = {}): ApiRun {
  return {
    id: 501,
    name: "Tests",
    html_url: "https://github.com/acme/sessions/actions/runs/501",
    event: "pull_request",
    repository: { full_name: "acme/sessions" },
    head_sha: RESULTS_SHA,
    run_attempt: 1,
    status: "completed",
    run_started_at: "2026-10-08T10:00:00Z",
    path: ".github/workflows/tests.yml",
    ...overrides,
  };
}

export function apiArtifact(overrides: Partial<ApiArtifact> = {}): ApiArtifact {
  return {
    id: 9001,
    name: "test-results",
    size_in_bytes: 200,
    created_at: "2026-10-08T10:05:00Z",
    expired: false,
    workflow_run: { id: 501 },
    ...overrides,
  };
}

export function fakeGitHub(state: GitHubState) {
  let nextId = 100;

  const comment = (id: number) => {
    const found = state.comments.find((candidate) => candidate.id === id);

    if (!found) throw new Error(`no comment ${id}`);

    return found;
  };

  const lookupState = (step: ActionsState["fail"]) => {
    const lookup = state.lookup;

    if (!lookup) throw new Error("the fake has no Actions lookup state");

    if (lookup.fail === step) throw new Error(`HttpError: ${step} said no`);

    return lookup;
  };

  const rest = {
    issues: {
      listComments: async ({ issue_number }: { issue_number: number }) => ({
        data: state.comments.filter((c) => c.issue_number === issue_number),
      }),
      createComment: async ({
        issue_number,
        body,
      }: {
        issue_number: number;
        body: string;
      }) => {
        // Every comment the token posts carries its bot login, as GitHub does.
        const created = {
          id: (nextId += 1),
          issue_number,
          body,
          user: { login: state.botLogin },
        };

        state.comments.push(created);

        return { data: created };
      },
      updateComment: async ({
        comment_id,
        body,
      }: {
        comment_id: number;
        body: string;
      }) => {
        comment(comment_id).body = body;

        return { data: comment(comment_id) };
      },
      deleteComment: async ({ comment_id }: { comment_id: number }) => {
        state.comments = state.comments.filter((c) => c.id !== comment_id);

        return { data: undefined };
      },
      getComment: async ({ comment_id }: { comment_id: number }) => ({
        data: comment(comment_id),
      }),
    },
    repos: {
      listCommitStatusesForRef: async ({ ref }: { ref: string }) => ({
        // GitHub returns the newest status first.
        data: state.statuses
          .filter((s) => s.sha === ref)
          .slice()
          .reverse(),
      }),
      createCommitStatus: async (status: Status) => {
        // GitHub records the status's creator from the token, which the
        // approve workflow checks is the trusted report bot.
        const created = { ...status, creator: { login: state.botLogin } };
        state.statuses.push(created);

        return { data: created };
      },
      get: async () => ({ data: { default_branch: state.defaultBranch } }),
      getCollaboratorPermissionLevel: async ({
        username,
      }: {
        username: string;
      }) => {
        const permission = state.permissions[username];

        if (!permission) throw new Error("Not Found");

        return { data: { permission } };
      },
      createDispatchEvent: async (dispatch: Dispatch) => {
        state.dispatches.push(structuredClone(dispatch));

        return { data: undefined };
      },
    },
    pulls: {
      get: async ({ pull_number }: { pull_number: number }) => ({
        data: {
          number: pull_number,
          head: { sha: state.headSha },
          user: { login: state.prAuthor },
        },
      }),
    },
    actions: {
      listWorkflowRunsForRepo: async ({
        head_sha,
        per_page,
      }: {
        head_sha: string;
        per_page: number;
      }) => {
        state.lookupCalls.push(`runs ${head_sha} ${per_page}`);
        const lookup = lookupState("runs");
        const runs = lookup.runs.filter((run) => run.head_sha === head_sha);

        return {
          data: {
            total_count: lookup.totalRuns ?? runs.length,
            workflow_runs: runs,
          },
        };
      },
      getWorkflowRunAttempt: async ({
        run_id,
        attempt_number,
      }: {
        run_id: number;
        attempt_number: number;
      }) => {
        state.lookupCalls.push(`attempt ${run_id}/${attempt_number}`);
        const lookup = lookupState("attempt");
        const found = lookup.attempts?.[`${run_id}/${attempt_number}`];

        if (!found) throw new Error("Not Found");

        return { data: found };
      },
      listWorkflowRunArtifacts: async ({
        run_id,
        name,
        per_page,
      }: {
        run_id: number;
        name: string;
        per_page: number;
      }) => {
        state.lookupCalls.push(`artifacts ${run_id} ${name} ${per_page}`);
        const lookup = lookupState("artifacts");
        // Worst case: every artifact of the run, whatever its name, so
        // only binding decides which one is read.
        const artifacts = lookup.artifacts[run_id] ?? [];

        return {
          data: {
            total_count: lookup.totalArtifacts?.[run_id] ?? artifacts.length,
            artifacts,
          },
        };
      },
      downloadArtifact: async ({
        artifact_id,
        archive_format,
      }: {
        artifact_id: number;
        archive_format: string;
      }) => {
        state.lookupCalls.push(`download ${artifact_id} ${archive_format}`);
        const lookup = lookupState("download");
        const bytes = lookup.archives[artifact_id];

        if (!bytes) throw new Error("Not Found");

        // Octokit hands back an ArrayBuffer.
        return {
          data: bytes.buffer.slice(
            bytes.byteOffset,
            bytes.byteOffset + bytes.byteLength,
          ),
        };
      },
      deleteArtifact: async ({ artifact_id }: { artifact_id: number }) => {
        state.lookupCalls.push(`delete ${artifact_id}`);
        throw new Error("the lookup never deletes an artifact");
      },
      getWorkflowRun: async ({ run_id }: { run_id: number }) => {
        const run = state.workflowRuns[run_id];

        if (!run) throw new Error(`no workflow run ${run_id}`);

        return { data: run };
      },
    },
  };

  const paginate = async <T, P>(
    fn: (params: P) => Promise<{ data: T[] }>,
    params: P,
  ): Promise<T[]> => (await fn(params)).data;

  return { rest, paginate };
}

export function fakeCore() {
  const outputs: Record<string, string> = {};

  return {
    outputs,
    setOutput: (name: string, value: string) => {
      outputs[name] = value;
    },
    setFailed: (message: string) => {
      throw new Error(message);
    },
    info: () => undefined,
    warning: () => undefined,
  };
}

export async function runScript<Github, Context, Core>(
  script: string,
  globals: { github: Github; context: Context; core: Core },
): Promise<void> {
  // Vite evaluates tests in a VM; shipped scripts still need Node's imports.
  // SAFETY: The VM source is an async function with the five parameters passed below.
  const fn = runInThisContext(
    `(async function(github, context, core, require, process) {${script}\n})`,
    {
      filename: fileURLToPath(import.meta.url),
      importModuleDynamically: constants.USE_MAIN_CONTEXT_DEFAULT_LOADER,
    },
  ) as (
    github: Github,
    context: Context,
    core: Core,
    require: ReturnType<typeof createRequire>,
    process: NodeJS.Process,
  ) => Promise<void>;

  await fn(
    globals.github,
    globals.context,
    globals.core,
    createRequire(import.meta.url),
    process,
  );
}

/**
 * The scripts that ship. The report action holds [context, results, coverage, gate,
 * upsert, status]; the results lookup lives in src/run-artifact.ts.
 */
export function shippedScripts() {
  const action = scriptBlocks(readFileSync("action.yml", "utf8"));
  assert.equal(action.length, 6);

  // The scripts that ship to consumers. The private repository runs the same
  // scripts in its own copies; test/private-workflows.test.ts keeps them equal.
  const shippedBlocks = (name: string) => {
    const example = readFileSync(`example/${name}`, "utf8");
    assert.match(example, /sender\.type == 'User'/);
    const blocks = scriptBlocks(example);
    assert.ok(blocks.length >= 1);

    return blocks;
  };

  // The approve workflow is four steps: verify (github-script),
  // download-artifact (no script), record (github-script), then undo
  // (github-script), which runs only after a refusal. Each step's `if:` is
  // read from the YAML, so the tests run the conditions that ship.
  const approve = shippedBlocks("behaviorproof-approve.yml");
  assert.equal(
    approve.length,
    3,
    "approve has a verify, a record and an undo script",
  );

  const approveSteps = stepConditions(
    readFileSync("example/behaviorproof-approve.yml", "utf8"),
  );

  assert.deepEqual(
    approveSteps.map((step) => step.id),
    ["verify", "artifact", "record", "undo"],
    "the harness models every approve step, in order",
  );

  return {
    context: action[0]!,
    results: action[1]!,
    coverage: action[2]!,
    gate: action[3]!,
    upsert: action[4]!,
    status: action[5]!,
    approve: {
      verify: approve[0]!,
      record: approve[1]!,
      undo: approve[2]!,
      artifactPath: readFileSync(
        "example/behaviorproof-approve.yml",
        "utf8",
      ).match(/^ {10}path: (.+)$/m)![1]!,
      conditions: Object.fromEntries(
        approveSteps.map((step) => [step.id, step.condition]),
      ),
    },
    dispatch: shippedBlocks("behaviorproof-action.yml")[0]!,
  };
}

// Each test file that builds harnesses removes their temps in afterAll.
// The --write scripts remove them when they finish.
const runnerTemps: string[] = [];

export function removeRunnerTemps(): void {
  for (const dir of runnerTemps) rmSync(dir, { recursive: true, force: true });
}

export function harness(prNumber: number, headSha: string) {
  const scripts = shippedScripts();

  const state: GitHubState = {
    comments: [],
    statuses: [],
    permissions: { ben: "write" },
    headSha,
    dispatches: [],
    // The pull request's author is someone other than the approver "ben", so
    // the self-approval rule does not fire on the happy path.
    prAuthor: "author",
    defaultBranch: "main",
    workflowRuns: {},
    lookupCalls: [],
    reportArtifacts: {},
    botLogin: "github-actions[bot]",
  };

  const github = fakeGitHub(state);
  const commentBodies = new Map<number, string>();
  const context = { repo: REPO, eventName: "workflow_run", payload: {} };

  /** Run a `${{ env }}` block's worth of variables around one github-script. */
  const withEnv = async (
    env: Record<string, string>,
    run: () => Promise<void>,
  ) => {
    const previous = Object.fromEntries(
      Object.keys(env).map((key) => [key, process.env[key]]),
    );

    Object.assign(process.env, env);

    try {
      await run();
    } finally {
      for (const [key, value] of Object.entries(previous))
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
  };

  /** The report action's gate, upsert, and status steps, in order. */
  const runAction = async (
    outDir: string,
    enforcement: "advisory" | "blocking",
    reportBotLogin = state.botLogin,
    statusContext = "BehaviorProof",
  ) => {
    const inputs = {
      "inputs.enforcement": enforcement,
      "inputs.status-context": statusContext,
      "inputs.report-bot-login": reportBotLogin,
      "steps.context.outputs.head-sha": headSha,
      "steps.context.outputs.pr-number": String(prNumber),
    };

    const localise = (
      script: string,
      values: Record<string, string> = inputs,
    ) =>
      render(script, values).replaceAll(
        "'behaviorproof-report/",
        `'${outDir}/`,
      );

    const gate = fakeCore();
    const yaml = readFileSync("action.yml", "utf8");
    await withEnv(stepEnv(yaml, "id: gate", inputs), () =>
      runScript(localise(scripts.gate), { github, context, core: gate }),
    );
    await withEnv(stepEnv(yaml, "name: Upsert PR report", inputs), () =>
      runScript(localise(scripts.upsert), {
        github,
        context,
        core: fakeCore(),
      }),
    );
    // The status step reads this run's URL from the environment and writes it
    // as the status target_url; the approve workflow follows it to the run's
    // report artifact. Register that run and its artifact here.
    await withEnv(
      {
        GITHUB_SERVER_URL: SERVER_URL,
        GITHUB_REPOSITORY: `${REPO.owner}/${REPO.repo}`,
        GITHUB_RUN_ID: String(REPORT_RUN_ID),
        ...stepEnv(yaml, "name: Set BehaviorProof status", {
          ...inputs,
          "steps.gate.outputs.approval": gate.outputs["approval"] ?? "",
        }),
      },
      () =>
        runScript(
          localise(scripts.status, {
            ...inputs,
            "steps.gate.outputs.green": gate.outputs["green"]!,
            "steps.gate.outputs.hard-failure": gate.outputs["hard-failure"]!,
            "steps.gate.outputs.approved": gate.outputs["approved"]!,
            "steps.gate.outputs.review-required":
              gate.outputs["review-required"]!,
            "steps.gate.outputs.waiting": gate.outputs["waiting"]!,
          }),
          { github, context, core: fakeCore() },
        ),
    );
    state.workflowRuns[REPORT_RUN_ID] = {
      id: REPORT_RUN_ID,
      repository: { full_name: `${REPO.owner}/${REPO.repo}` },
      path: ".github/workflows/behaviorproof-report.yml",
      event: "workflow_run",
      head_branch: state.defaultBranch,
      status: "completed",
      conclusion: "success",
    };
    // Artifact storage outlives the report step's local output directory.
    const artifact = path.join(runnerTemp, "artifacts", String(REPORT_RUN_ID));
    cpSync(outDir, artifact, { recursive: true });
    state.reportArtifacts[REPORT_RUN_ID] = artifact;

    for (const comment of state.comments)
      commentBodies.set(comment.id, comment.body);

    return gate.outputs;
  };

  /** A workflow fired by a human editing the record comment. */
  const runCommentEdit =
    (script: string) => async (commentId: number, actor: string) => {
      await runScript(script, {
        github,
        context: {
          repo: REPO,
          payload: {
            comment: { id: commentId },
            issue: { number: prNumber },
            sender: { login: actor },
          },
        },
        core: fakeCore(),
      });
    };

  const runDispatch = runCommentEdit(scripts.dispatch);

  const runnerTemp = mkdtempSync(path.join(tmpdir(), "behaviorproof-runner-"));
  runnerTemps.push(runnerTemp);
  let approveRunId = 1000;

  /**
   * The approve workflow's four steps against the fake: the verify script,
   * the download-artifact step (simulated by copying the run's report output
   * to the step's path), the record script, then the undo script. Each step
   * after verify runs only when its `if:` from the YAML holds. `afterVerify`
   * runs between verify and the next step that runs, like a head that moves
   * mid-run. The event carries the
   * last observed body unless a queued edit supplies its own `bodyBefore`.
   * A null `bodyBefore` models a payload without `changes.body.from`.
   */
  const runApprove = async (
    commentId: number,
    actor: string,
    options: {
      bodyBefore?: string | null;
      runId?: number;
      runAttempt?: number;
      afterVerify?: () => void | Promise<void>;
      afterDownload?: (artifactPath: string) => void;
      downloadOutcome?: "success" | "failure" | "skipped";
    } = {},
  ) => {
    const currentRunId = String(options.runId ?? approveRunId++);
    const edited = state.comments.find((comment) => comment.id === commentId)!;

    const bodyBefore =
      options.bodyBefore === undefined
        ? commentBodies.get(commentId)
        : options.bodyBefore;

    const bodyAfter = edited.body;
    commentBodies.set(commentId, bodyAfter);

    const payloadContext = {
      repo: REPO,
      payload: {
        comment: { id: commentId, body: bodyAfter },
        ...(bodyBefore == null
          ? {}
          : { changes: { body: { from: bodyBefore } } }),
        issue: { number: prNumber },
        sender: { login: actor },
      },
    };

    const verify = fakeCore();
    await withEnv({ GITHUB_SERVER_URL: SERVER_URL }, () =>
      runScript(scripts.approve.verify, {
        github,
        context: payloadContext,
        core: verify,
      }),
    );

    // Each later step runs only when its `if:` from the YAML holds. A skipped
    // step has no outputs, and a missing output reads as the empty string.
    const outputs: ApprovalOutputs = {
      verify: verify.outputs,
    };

    const runs = (id: string) =>
      evaluateCondition(scripts.approve.conditions[id], outputs);

    const fromVerify = (name: string) => verify.outputs[name] ?? "";

    const reportEnv = {
      BEHAVIORPROOF_REPORT_SHA: fromVerify("report-sha"),
      BEHAVIORPROOF_REPORT_DIGEST: fromVerify("report-digest"),
      BEHAVIORPROOF_REPORT_BOT_LOGIN: fromVerify("report-bot-login"),
    };

    const runsArtifact = runs("artifact");
    const runsRecord = runs("record");

    if (runsArtifact || runsRecord) await options.afterVerify?.();

    const artifactPath = render(scripts.approve.artifactPath, {
      "runner.temp": runnerTemp,
      "steps.verify.outputs.run-id": fromVerify("run-id"),
      "github.run_id": currentRunId,
      "github.run_attempt": String(options.runAttempt ?? 1),
    });

    // download-artifact with continue-on-error: present when the run still
    // has its report artifact, absent (expired) otherwise. A skipped step's
    // outcome is "skipped".
    let downloadOutcome: "success" | "failure" | "skipped" = "skipped";

    if (runsArtifact) {
      const source = state.reportArtifacts[Number(fromVerify("run-id"))];
      downloadOutcome =
        options.downloadOutcome ??
        (source && existsSync(source) ? "success" : "failure");

      if (downloadOutcome === "success" && source && existsSync(source))
        cpSync(source, artifactPath, { recursive: true });
      options.afterDownload?.(artifactPath);
    }

    if (runsRecord) {
      const record = fakeCore();
      await withEnv(
        {
          BEHAVIORPROOF_ARTIFACT_PATH: artifactPath,
          ...reportEnv,
          BEHAVIORPROOF_ARTIFACT_OUTCOME: downloadOutcome,
          BEHAVIORPROOF_RUN_URL: fromVerify("run-url"),
        },
        () =>
          runScript(scripts.approve.record, {
            github,
            context: payloadContext,
            core: record,
          }),
      );
      outputs["record"] = record.outputs;
    }

    if (runs("undo"))
      await withEnv(reportEnv, () =>
        runScript(scripts.approve.undo, {
          github,
          context: payloadContext,
          core: fakeCore(),
        }),
      );
    commentBodies.set(commentId, edited.body);
  };

  const record = () => {
    const records = state.comments.filter((c) => c.body.includes(MARKER));
    assert.equal(records.length, 1, "exactly one record comment");

    return records[0]!;
  };

  const latestStatus = () => state.statuses.at(-1)!;

  const tick = (comment: Comment) => {
    comment.body = comment.body.replace(
      "- [ ] **Approve catalogue changes**",
      "- [x] **Approve catalogue changes**",
    );
  };

  return {
    state,
    github,
    runAction,
    runApprove,
    runDispatch,
    record,
    latestStatus,
    tick,
  };
}

export function digestOf(outDir: string): string {
  const digest = readFileSync(path.join(outDir, "report.md"), "utf8").match(
    /<!-- behaviorproof-digest:([0-9a-f]{12}) -->/,
  )?.[1];

  assert.ok(digest, "the record carries its report digest");

  return digest;
}

export function runBashStep(
  file: string,
  id: string,
  cwd: string,
  values: Record<string, string>,
  extraEnv: Record<string, string> = {},
): SpawnSyncReturns<string> {
  const step = readFileSync(file, "utf8")
    .split(/^ {4}- /m)
    .find((candidate) => candidate.startsWith(`id: ${id}\n`));

  assert.ok(step, `${file} has step ${id}`);

  const env = Object.fromEntries(
    [...step.split(/^ {6}run: \|$/m)[0]!.matchAll(/^ {8}(\w+): (.*)$/gm)].map(
      ([, key, value]) => [
        key!,
        render(value!, {
          "steps.coverage.outputs.input": "",
          "inputs.assessment-provider": "",
          "inputs.anthropic-api-key": "",
          ...values,
        }),
      ],
    ),
  );

  const script = step
    .split(/^ {6}run: \|$/m)[1]!
    .split("\n")
    .map((line) => line.slice(8))
    .join("\n");

  const output = path.join(cwd, "github-output");
  writeFileSync(output, "");

  return spawnSync(
    "bash",
    ["--noprofile", "--norc", "-eo", "pipefail", "-c", render(script, values)],
    {
      cwd,
      encoding: "utf8",
      env: {
        ...process.env,
        ...env,
        GITHUB_ACTION_PATH: path.resolve("."),
        GITHUB_OUTPUT: output,
        GITHUB_SERVER_URL: "https://github.com",
        GITHUB_REPOSITORY: "acme/sessions",
        GITHUB_RUN_ID: "1",
        ...extraEnv,
      },
    },
  );
}

export function stepEnv(
  yaml: string,
  header: string,
  values: Record<string, string>,
) {
  const step = yaml
    .split(/^ {4}- /m)
    .find((part) => part.startsWith(header + "\n"));

  assert.ok(step, header);
  const block = step.match(/^ {6}env:\n((?: {8}.*\n)*)/m)?.[1] ?? "";

  return Object.fromEntries(
    [...block.matchAll(/^ {8}(\w+): (.*)$/gm)].map(([, key, value]) => [
      key!,
      render(value!, values),
    ]),
  );
}
