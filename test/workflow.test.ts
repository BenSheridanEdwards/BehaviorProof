import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { tempDir } from "./temp-dir.js";
import { scriptBlocks, runBashStep, stepEnv } from "./action-harness.js";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "vitest";
import { privateWorkflow, workflowFiles } from "./workflow-files.js";

const captureAction = readFileSync("capture/action.yml", "utf8");
const reportAction = readFileSync("action.yml", "utf8");

const captureWorkflow = readFileSync(
  "example/behaviorproof-capture.yml",
  "utf8",
);

const reportWorkflow = readFileSync("example/behaviorproof-report.yml", "utf8");

const approveWorkflow = readFileSync(
  "example/behaviorproof-approve.yml",
  "utf8",
);

const actionWorkflow = readFileSync("example/behaviorproof-action.yml", "utf8");

const architecture = readFileSync(".agents/ARCHITECTURE.md", "utf8");

// A download in a workflow: the download-artifact Action, or the REST call.
// It reads the capture artifact when it names the capture workflow or an
// artifact called capture.
function downloadsCaptureArtifact(yaml: string): boolean {
  const downloads = [
    ...yaml.matchAll(
      /uses: actions\/download-artifact@\S+\n((?: {8,}.*\n)*)|downloadArtifact\(\{[^}]*\}/g,
    ),
  ].map((match) => match[0]);

  return downloads.some((download) =>
    /BehaviorProof capture|capture/i.test(download),
  );
}

function deletesAnArtifact(yaml: string): boolean {
  return /deleteArtifact|delete-artifact|actions\/artifacts\/[^\s]*\s*-X\s*DELETE/i.test(
    yaml,
  );
}

test("capture workflow is read-only and never receives the model secret", () => {
  // Read access to contents is the only permission, and nothing grants write.
  assert.match(captureWorkflow, /^permissions:\n {2}contents: read\n\n/m);
  assert.doesNotMatch(captureWorkflow, /:\s*write\b|write-all/);
  assert.doesNotMatch(
    captureWorkflow,
    /OPENAI_API_KEY|openai-api-key|ANTHROPIC_API_KEY|anthropic-api-key/,
  );
  assert.doesNotMatch(captureWorkflow, /upload-artifact/);
  assert.match(captureAction, /behaviorproof\.mjs" capture/);
  assert.match(captureAction, /repository-path:/);
  assert.match(captureAction, /--cwd "\$BEHAVIORPROOF_REPOSITORY_PATH"/);
  assert.match(
    captureAction,
    /BEHAVIORPROOF_REPOSITORY_PATH: \$\{\{ inputs.repository-path \}\}/,
  );
});

test("privileged report workflow recaptures exact refs without checking out PR code", () => {
  assert.match(reportWorkflow, /workflow_run:/);
  assert.match(reportWorkflow, /git init --bare/);
  assert.match(reportWorkflow, /refs\/heads\/behaviorproof-head/);
  assert.match(reportWorkflow, /head-sha/);
  assert.match(reportWorkflow, /repository-path:/);
  assert.doesNotMatch(reportWorkflow, /upload-artifact/);
  // Capture never depends on Actions artifact storage (ARCHITECTURE item 1):
  // the report recaptures from exact refs. Test results may be read later,
  // so only a download of the capture artifact is refused here.
  assert.equal(downloadsCaptureArtifact(reportWorkflow), false);
  assert.doesNotMatch(reportWorkflow, /actions\/checkout/);
  assert.match(reportAction, /behaviorproof\.mjs" report/);
  assert.match(reportAction, /steps\.context\.outputs\.head-sha/);
  assert.match(reportAction, /paginateReport/);
  assert.match(reportAction, /behaviorproof-report-page/);
  assert.match(reportAction, /deleteComment/);
  assert.match(
    reportAction,
    /report-bot-login:[\s\S]*?default: github-actions\[bot\]/,
  );
  assert.match(
    reportAction,
    /BEHAVIORPROOF_REPORT_BOT_LOGIN: \$\{\{ inputs.report-bot-login \}\}/,
  );
});

test("report action is deterministic by default and the model is strict opt-in", () => {
  assert.match(reportAction, /agent:[\s\S]*?default: none/);
  assert.match(reportAction, /openai-api-key:[\s\S]*?required:\s*false/);
  assert.match(reportAction, /--agent "\$agent"/);
  assert.match(reportAction, /if \[ "\$code" -eq 2 \]/);
});

test("report action is advisory by default and only blocks after explicit opt-in", () => {
  assert.match(reportAction, /enforcement:[\s\S]*?default: advisory/);
  assert.match(reportAction, /--enforcement "\$enforcement"/);
  assert.match(
    reportAction,
    /const green =\s+enforcement === 'advisory' \|\|\s+\(!waiting && \(!report\.reviewRequired/,
  );
  assert.match(
    reportAction,
    /description: commitStatusDescription\(report, \{\s*enforcement: process\.env\.BEHAVIORPROOF_ENFORCEMENT \|\| ''/,
  );
  assert.match(
    reportAction,
    /- name: Set BehaviorProof status\n(?:(?! {4}- ).*\n)*? {6}env:\n {8}BEHAVIORPROOF_APPROVAL: \$\{\{ steps\.gate\.outputs\.approval \}\}/,
  );
  assert.ok(!reportAction.includes("'${{ steps.gate.outputs.approval }}'"));
});

test("agent-action workflow dispatches findings with write access, fail closed", () => {
  assert.match(actionWorkflow, /repository_dispatch|createDispatchEvent/);
  assert.match(actionWorkflow, /getCollaboratorPermissionLevel/);
  assert.match(actionWorkflow, /behaviorproof-\$\{kind\}/);
  assert.match(actionWorkflow, /'bugs', 'improvements', 'gaps'/);
  assert.match(actionWorkflow, /_dispatched/);
  assert.match(actionWorkflow, /sender\.type == 'User'/);
  assert.match(actionWorkflow, /behaviorproof-sha:\(\[0-9a-f\]\{40\}\)/);
});

// --ignore-scripts keeps dependency builds and the prepare script, which runs
// the dev-only husky, out of a consumer's runtime install. ADR 0013.
test("composite actions install their own pinned pnpm and run committed dist without a build", () => {
  for (const action of [captureAction, reportAction]) {
    assert.match(
      action,
      /npm install --prefix "\$RUNNER_TEMP\/pnpm" pnpm@11\.3\.0 --ignore-scripts/,
    );
    assert.match(action, /npm_config_update_notifier: "false"/);
    assert.match(
      action,
      /pnpm" install --prod --frozen-lockfile --ignore-scripts/,
    );
    assert.doesNotMatch(action, /npm ci|run build|GITHUB_PATH/);
  }

  for (const workflow of [
    captureWorkflow,
    reportWorkflow,
    approveWorkflow,
    actionWorkflow,
  ]) {
    assert.doesNotMatch(workflow, /pnpm/);
  }
});

test("all third-party Actions are pinned to full commit SHAs, in the examples, the actions and this repository's own workflows", () => {
  const yaml = [
    captureWorkflow,
    reportWorkflow,
    approveWorkflow,
    actionWorkflow,
    reportAction,
    captureAction,
    ...workflowFiles().map(({ yaml }) => yaml),
  ].join("\n");

  // Every remote Action, whoever owns it. A local `./` Action has no ref.
  const actionRefs = [...yaml.matchAll(/uses:\s+([^@\s]+)@([^\s]+)/g)].map(
    (match) => `${match[1]}@${match[2]}`,
  );

  assert.ok(actionRefs.length > 0);
  assert.deepEqual(
    actionRefs.filter((ref) => !/@[0-9a-f]{40}$/.test(ref)),
    [],
    "mutable third-party Action refs",
  );
});

test("approval requires write access, the exact SHA, and refuses hard failures", () => {
  assert.match(approveWorkflow, /getCollaboratorPermissionLevel/);
  assert.match(approveWorkflow, /headSha !== reportSha/);
  assert.match(approveWorkflow, /behaviorproof-hard-failure/);
  // Dual-string: new catalogue label plus one-release legacy behaviour-map.
  assert.match(
    approveWorkflow,
    /Approve \(\?:catalogue\|behaviour-map\) changes/,
  );
});

test("approval refuses a waiting record, and the report action reports waiting as its own pending output (#128)", () => {
  assert.match(
    approveWorkflow,
    /if \(body\.includes\('<!-- behaviorproof-waiting -->'\)\) return;/,
  );
  assert.match(
    reportAction,
    /^ {2}waiting:\n {4}description: .+\n {4}value: \$\{\{ steps\.gate\.outputs\.waiting \}\}$/m,
  );
  assert.match(reportAction, /core\.setOutput\('waiting', /);
  assert.match(
    reportAction,
    /state: green \? 'success' : waiting \? 'pending' : 'failure'/,
  );
});

test("approval is bound to the exact report digest, not only the commit SHA", () => {
  assert.match(approveWorkflow, /behaviorproof-digest:\(\[0-9a-f\]\{12\}\)/);
  assert.match(approveWorkflow, /report:\$\{reportDigest\}/);
  assert.match(reportAction, /createHash\('sha256'\)\.update\(raw\)/);
  assert.match(reportAction, /includes\(`report:\$\{digest\}`\)/);
});

// --- Approval integrity: no self-approval, record verified against the run ---

// The private repository runs its own copies of the approve and report
// workflows. The public copy has none, so these tests then check the examples
// alone; test/private-workflows.test.ts requires the copies where they exist.
const ownApprove = privateWorkflow("behaviorproof-approve.yml");
const approveWorkflows = [approveWorkflow, ...(ownApprove ? [ownApprove] : [])];

test("approve jobs for one pull request never overlap or cancel an active decision", () => {
  for (const yaml of approveWorkflows) {
    assert.match(
      yaml,
      /^ {4}concurrency:\n {6}group: behaviorproof-approve-\$\{\{ github\.event\.issue\.number \}\}\n {6}cancel-in-progress: false$/m,
    );
  }
});

test("approve downloads use the approval run and attempt, and record reads the download outcome", () => {
  for (const yaml of approveWorkflows) {
    const artifactPath =
      "${{ runner.temp }}/behaviorproof-approve-${{ github.run_id }}-${{ github.run_attempt }}";

    assert.ok(yaml.includes(`          path: ${artifactPath}\n`));
    assert.ok(
      yaml.includes(`          BEHAVIORPROOF_ARTIFACT_PATH: ${artifactPath}\n`),
    );
    assert.match(
      yaml,
      /BEHAVIORPROOF_ARTIFACT_OUTCOME: \$\{\{ steps\.artifact\.outcome \}\}/,
    );
  }
});

test("the approve workflow gains actions: read and no other permission", () => {
  assert.match(
    approveWorkflow,
    /^permissions:\n {2}actions: read\n {2}issues: write\n {2}pull-requests: read\n {2}statuses: write\n\n/m,
  );
  assert.doesNotMatch(
    approveWorkflow,
    /write-all|read-all|id-token|contents:|packages:/,
  );
});

test("the approve workflow trusts a record only through its report run's artifact, found via the commit status", () => {
  // The two trusted constants live together, with the consumer note.
  assert.match(
    approveWorkflow,
    /const reportBotLogin = 'github-actions\[bot\]';/,
  );
  assert.match(
    approveWorkflow,
    /const reportWorkflowPath = '\.github\/workflows\/behaviorproof-report\.yml';/,
  );
  assert.match(approveWorkflow, /Change both if your BehaviorProof/);
  // The record's own author must be the trusted report bot.
  assert.match(
    approveWorkflow,
    /fresh\.data\.user\?\.login \|\| ''\) !== reportBotLogin/,
  );
  // The report run is found through the status target_url and fully verified.
  assert.match(approveWorkflow, /listCommitStatusesForRef/);
  assert.match(
    approveWorkflow,
    /status\.creator\?\.login \|\| ''\) === reportBotLogin/,
  );
  assert.match(approveWorkflow, /trusted\.target_url\.startsWith\(prefix\)/);
  assert.match(approveWorkflow, /actions\.getWorkflowRun/);
  assert.match(
    approveWorkflow,
    /run\.repository\?\.full_name !== `\$\{owner\}\/\$\{repo\}`/,
  );
  assert.match(approveWorkflow, /run\.path !== reportWorkflowPath/);
  assert.match(
    approveWorkflow,
    /run\.head_branch !== repository\.default_branch/,
  );
  // The artifact is downloaded by run id, and its digest recomputed as the gate does.
  assert.match(approveWorkflow, /actions\/download-artifact@[0-9a-f]{40}/);
  assert.match(
    approveWorkflow,
    /run-id: \$\{\{ steps\.verify\.outputs\.run-id \}\}/,
  );
  assert.match(approveWorkflow, /continue-on-error: true/);
  assert.match(
    approveWorkflow,
    /createHash\('sha256'\)\.update\(raw\)\.digest\('hex'\)\.slice\(0, 12\)/,
  );
  // The artifact must carry the record's SHA and digest, and be clean.
  assert.match(approveWorkflow, /artifactSha !== reportSha/);
  assert.match(approveWorkflow, /artifactDigest !== reportDigest/);
  assert.match(approveWorkflow, /report\.hardFailure === true/);
  assert.match(approveWorkflow, /report\.waiting === true/);
  // The written status carries the report run URL as its target_url.
  assert.match(approveWorkflow, /target_url: runUrl,/);
});

test("the report action's status step records this run's URL as the status target_url", () => {
  assert.match(reportAction, /target_url: targetUrl,/);
  assert.match(
    reportAction,
    /\$\{process\.env\.GITHUB_SERVER_URL\}\/\$\{process\.env\.GITHUB_REPOSITORY\}\/actions\/runs\/\$\{process\.env\.GITHUB_RUN_ID\}/,
  );
});

test("pull request workflows have read-only permissions and receive no secrets", () => {
  for (const { name, yaml } of workflowFiles()) {
    const config = yaml.replace(/^\s*#.*$/gm, "");
    assert.doesNotMatch(config, /\bpull_request_target\b/, name);

    if (!/^ {2}pull_request:/m.test(config)) continue;
    assert.match(config, /^permissions:\n {2}contents: read$/m, name);
    assert.equal([...config.matchAll(/^\s*permissions:/gm)].length, 1, name);
    assert.doesNotMatch(config, /\bsecrets\b|:\s*write\s*$/m, name);
  }
});

// --- The report workflow runs on the named test workflow ---
// Copied from .agents/ARCHITECTURE.md (the trusted report workflow's rules).
const STALE_NOTICE =
  "BehaviorProof run is stale for the current pull-request head, so it posts nothing.";

const CONCURRENCY = `concurrency:
  group: behaviorproof-report-\${{ github.event.workflow_run.head_repository.full_name }}-\${{ github.event.workflow_run.head_branch }}
  cancel-in-progress: false`;

const dogfoodReport = privateWorkflow("behaviorproof-report.yml");

const reportWorkflows = [
  { name: "example", yaml: reportWorkflow },
  ...(dogfoodReport ? [{ name: "dogfood", yaml: dogfoodReport }] : []),
];

test("the test-results workflow strings are the ones the architecture writes down", () => {
  assert.ok(architecture.includes(`\`${STALE_NOTICE}\``));
  assert.ok(
    architecture.includes(
      CONCURRENCY.split("\n")
        .map((line) => `  ${line}`)
        .join("\n"),
    ),
  );
});

/** The report job's `if:` folded scalar, joined the way YAML folds it. */
function jobCondition(yaml: string): string {
  const match = yaml.match(/^ {4}if: >-\n((?: {6}.*\n)+)/m);
  assert.ok(match, "report job condition");

  return match[1]!
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join(" ");
}

/**
 * The README's "Install in a repository" section, up to the next `## `
 * heading outside a code fence.
 */
function installSection(readme: string): string {
  const lines = readme.split("\n");
  const start = lines.indexOf("## Install in a repository");
  assert.ok(start >= 0, "README install section");
  let inFence = false;
  let end = start + 1;

  for (; end < lines.length; end++) {
    if (lines[end]!.startsWith("```")) inFence = !inFence;
    else if (!inFence && lines[end]!.startsWith("## ")) break;
  }

  return lines.slice(start, end).join("\n");
}

/**
 * Evaluates the job condition for one `workflow_run` payload. Only the
 * grammar the condition uses is accepted: payload fields, string literals,
 * ==, !=, &&, || and parentheses.
 */
function runsFor(
  condition: string,
  run: { name: string; event: string; conclusion: string },
): boolean {
  const js = condition
    .replace(
      /github\.event\.workflow_run\.(name|event|conclusion)\b/g,
      (_, field: keyof typeof run) => JSON.stringify(run[field]),
    )
    .replace(/'([^']*)'/g, (_, text: string) => JSON.stringify(text))
    .replace(/==/g, "===")
    .replace(/!===/g, "!==");

  assert.match(js, /^(?:\s|"[^"]*"|===|!==|&&|\|\||\(|\))*$/, js);

  // SAFETY: These workflow conditions join boolean comparisons with &&/||.
  return new Function(`return (${js});`)() as boolean;
}

test("the example report workflow runs on the named test workflow for any conclusion, and on capture only when it succeeded, for pull_request runs only", () => {
  assert.match(
    reportWorkflow,
    /^on:\n {2}workflow_run:\n {4}workflows: \["BehaviorProof capture", "Tests"\]\n {4}types: \[completed\]\n/m,
  );
  const condition = jobCondition(reportWorkflow);

  const conclusions = [
    "success",
    "failure",
    "cancelled",
    "timed_out",
    "action_required",
    "neutral",
    "skipped",
    "stale",
    "startup_failure",
  ];

  for (const conclusion of conclusions) {
    assert.equal(
      runsFor(condition, { name: "Tests", event: "pull_request", conclusion }),
      true,
      `Tests ${conclusion}`,
    );
    assert.equal(
      runsFor(condition, {
        name: "BehaviorProof capture",
        event: "pull_request",
        conclusion,
      }),
      conclusion === "success",
      `capture ${conclusion}`,
    );

    for (const name of ["Tests", "BehaviorProof capture"])
      for (const event of ["push", "schedule", "workflow_dispatch"])
        assert.equal(
          runsFor(condition, { name, event, conclusion }),
          false,
          `${name} ${event} ${conclusion}`,
        );
    // A workflow the trigger does not list never runs the report.
    assert.equal(
      runsFor(condition, { name: "Other", event: "pull_request", conclusion }),
      false,
    );
  }
});

test("the example report workflow gains actions: read and no other permission", () => {
  assert.match(
    reportWorkflow,
    /^permissions:\n {2}actions: read\n {2}contents: read\n {2}pull-requests: write\n {2}statuses: write\n\n/m,
  );
  assert.doesNotMatch(reportWorkflow, /write-all|read-all|id-token|packages:/);
});

test("report runs for one pull request share one concurrency group keyed on head repository and branch, and never cancel", () => {
  const block = CONCURRENCY.split("\n")
    .map((line) => `    ${line}`)
    .join("\n");

  for (const { name, yaml } of reportWorkflows) {
    // Declared on the report job, straight after its condition.
    assert.match(
      yaml,
      new RegExp(
        `^ {2}report:\\n {4}if: >-\\n(?: {6}.*\\n)+${block.replace(/[$()*+.?[\\\]^{|}]/g, "\\$&")}\\n`,
        "m",
      ),
      name,
    );
    assert.equal([...yaml.matchAll(/concurrency:/g)].length, 1, name);
    assert.doesNotMatch(yaml, /cancel-in-progress: true/, name);
  }
});

test("a stale or unresolvable report run ends with the notice, and every later step is skipped", () => {
  for (const { name, yaml } of reportWorkflows) {
    const context = yaml.match(
      /- id: context\n[\s\S]*?script: \|\n([\s\S]*?)\n\n {6}- /,
    );

    assert.ok(context, `${name}: context step`);
    assert.doesNotMatch(context[1]!, /setFailed/, name);
    assert.equal(
      [...context[1]!.matchAll(/core\.notice\(STALE\)/g)].length,
      2,
      `${name}: the lookup miss and the moved head`,
    );
    assert.ok(context[1]!.includes(`const STALE = '${STALE_NOTICE}';`), name);

    // Every step after the context step runs only for the current head.
    const later = yaml.slice(
      yaml.indexOf(context[0]!) + context[0]!.length - 8,
    );

    const steps = later
      .split(/\n(?= {6}- )/)
      .filter((step) => /^ {6}- /.test(step));

    assert.ok(steps.length >= 3, name);

    for (const step of steps)
      assert.match(
        step,
        /^ {8}if: steps\.context\.outputs\.current == 'true'$/m,
        `${name}: ${step.split("\n")[0]}`,
      );
  }
});

test("the report workflows and action never download the capture artifact and never delete an artifact", () => {
  for (const yaml of [
    ...reportWorkflows.map(({ yaml }) => yaml),
    reportAction,
    readFileSync("src/run-artifact.ts", "utf8"),
  ]) {
    assert.equal(downloadsCaptureArtifact(yaml), false);
    assert.equal(deletesAnArtifact(yaml), false);
  }

  // The rules bite: each refuses the step it exists to refuse, and the
  // capture rule leaves a results download alone.
  assert.equal(
    downloadsCaptureArtifact(
      "      - uses: actions/download-artifact@0123\n        with:\n          name: behaviorproof-capture\n",
    ),
    true,
  );
  assert.equal(
    downloadsCaptureArtifact(
      "            await github.rest.actions.downloadArtifact({ ...context.repo, artifact_id: capture.id })\n",
    ),
    true,
  );
  assert.equal(
    downloadsCaptureArtifact(
      "      - uses: actions/download-artifact@0123\n        with:\n          name: test-results\n",
    ),
    false,
  );
  assert.equal(
    deletesAnArtifact(
      "            await github.rest.actions.deleteArtifact({ ...context.repo, artifact_id: id });\n",
    ),
    true,
  );
});

// --- The live results lookup ---
//
// Copied from .agents/ARCHITECTURE.md ("Results inputs", "The results
// lookup").

/** One step of a composite action or workflow, from its `- ` line to the next. */
function stepOf(yaml: string, id: string): string {
  const steps = yaml.split(/\n(?= {4,6}- )/);

  const step = steps.find((candidate) =>
    new RegExp(`^ {4,6}- id: ${id}$`, "m").test(candidate.split("\n")[0]!),
  );

  assert.ok(step, `step ${id}`);

  return step;
}

test("the report action has two optional results inputs, and the lookup step runs only when both are set", () => {
  for (const input of ["test-workflow", "results-artifact"]) {
    assert.ok(architecture.includes(`\`${input}\``), input);

    const declared = reportAction.match(
      new RegExp(`^ {2}${input}:\\n((?: {4}.*\\n)+)`, "m"),
    );

    assert.ok(declared, input);
    assert.match(declared[1]!, /required: false/, input);
    assert.doesNotMatch(declared[1]!, /default:/, input);
  }

  const lookup = stepOf(reportAction, "results");
  assert.match(
    lookup,
    /^ {6}if: steps\.context\.outputs\.current == 'true' && inputs\.test-workflow != '' && inputs\.results-artifact != ''$/m,
  );

  // Between the context step and the report step.
  const order = ["context", "results", "report"].map((id) =>
    reportAction.indexOf(`- id: ${id}\n`),
  );

  assert.deepEqual(
    [...order].sort((a, b) => a - b),
    order,
  );
  // The names and the head SHA reach the script through env, never pasted
  // into its source.
  assert.match(
    lookup,
    /BEHAVIORPROOF_TEST_WORKFLOW: \$\{\{ inputs\.test-workflow \}\}/,
  );
  assert.match(
    lookup,
    /BEHAVIORPROOF_RESULTS_ARTIFACT: \$\{\{ inputs\.results-artifact \}\}/,
  );
  assert.doesNotMatch(lookup.slice(lookup.indexOf("script: |")), /\$\{\{/);
});

test("the report step passes --results only when the lookup handed over an input", () => {
  const report = stepOf(reportAction, "report");
  assert.match(
    report,
    /BEHAVIORPROOF_RESULTS_INPUT: \$\{\{ steps\.results\.outputs\.input \}\}/,
  );
  assert.match(
    report,
    /if \[ -n "\$\{BEHAVIORPROOF_RESULTS_INPUT:-\}" \]; then\n\s+results_args=\(--results "\$BEHAVIORPROOF_RESULTS_INPUT"\)/,
  );
  assert.match(report, /"\$\{results_args\[@\]\}"/);
});

test("the lookup reads runs, attempts and the named artifact's metadata, downloads only the bound artifact, and deletes nothing", () => {
  const lookup = readFileSync("src/run-artifact.ts", "utf8");

  const calls = [...lookup.matchAll(/github\.rest\.(\w+\.\w+)\(/g)].map(
    (match) => match[1],
  );

  assert.deepEqual([...new Set(calls)].sort(), [
    "actions.downloadArtifact",
    "actions.getWorkflowRunAttempt",
    "actions.listWorkflowRunArtifacts",
    "actions.listWorkflowRunsForRepo",
  ]);
  assert.match(lookup, /listWorkflowRunArtifacts\(\{[^}]*name: artifactName,/);
  assert.match(lookup, /listWorkflowRunsForRepo\(\{[^}]*head_sha: headSha,/);
  // The one download names the bound artifact and nothing else.
  assert.equal([...lookup.matchAll(/downloadArtifact\(/g)].length, 1);
  assert.match(lookup, /artifact_id: bound\.artifact\.id,/);
  assert.equal(deletesAnArtifact(lookup), false);
  assert.doesNotMatch(
    reportAction,
    /listWorkflowRunsForRepo|getWorkflowRunAttempt|listWorkflowRunArtifacts|downloadArtifact/,
  );
  assert.equal(
    [...reportAction.matchAll(/github\.rest\.actions\./g)].length,
    0,
  );

  for (const [id, bind, reasons] of [
    ["results", "bindResults", "LOOKUP_REASONS"],
    ["coverage", "bindCoverage", "COVERAGE_LOOKUP_REASONS"],
  ] as const) {
    const step = stepOf(reportAction, id);
    assert.match(
      step,
      /await import\(\s*`\$\{process\.env\.GITHUB_ACTION_PATH\}\/dist\/run-artifact\.js`/,
    );
    assert.match(step, /lookupRunArtifact\(/);
    assert.match(step, new RegExp(`bind: ${bind},`));
    assert.match(step, new RegExp(`reasons: ${reasons},`));
  }

  assert.deepEqual(
    readdirSync("src", { recursive: true })
      .map(String)
      .filter((file) => file.endsWith(".ts"))
      .filter((file) =>
        /rest\.actions\./.test(readFileSync(`src/${file}`, "utf8")),
      ),
    ["run-artifact.ts"],
  );
});

// The example pins the 0.9.0 release commit, which has the results inputs,
// so its report step sets them.
test("the example report workflow sets the results inputs and the exact refs, naming the test workflow it triggers on", () => {
  const actionStep = (yaml: string, uses: string) =>
    yaml.slice(yaml.indexOf(`      - uses: ${uses}`));

  const reportStep = actionStep(
    reportWorkflow,
    "BenSheridanEdwards/BehaviorProof@",
  );

  for (const line of [
    "test-workflow: Tests",
    "results-artifact: test-results",
    "repository-path: ${{ steps.repository.outputs.path }}",
    "base-ref: refs/remotes/origin/${{ steps.context.outputs.base-ref }}",
    "head-ref: refs/heads/behaviorproof-head",
  ])
    assert.ok(reportStep.includes(`          ${line}\n`), line);
  assert.doesNotMatch(reportWorkflow, /next release after 0\.3\.0/);
  // The refs are exactly the ones the capture step reads.
  const captureStep = stepOf(reportWorkflow, "capture");

  for (const [input, value] of [
    ["repository-path", "${{ steps.repository.outputs.path }}"],
    ["base-ref", "refs/remotes/origin/${{ steps.context.outputs.base-ref }}"],
    ["head-ref", "refs/heads/behaviorproof-head"],
  ])
    assert.ok(captureStep.includes(`          ${input}: ${value}\n`), input);
  // The same name as the trigger and the job condition.
  assert.match(
    reportWorkflow,
    /workflows: \["BehaviorProof capture", "Tests"\]/,
  );
  assert.match(jobCondition(reportWorkflow), /workflow_run\.name == 'Tests'/);
  // The README install section says the report step carries them, and no
  // longer that they wait for a release.
  const install = installSection(readFileSync("README.md", "utf8"));
  assert.ok(
    install.includes("Its report step carries five inputs"),
    "README install section",
  );
  assert.ok(install.includes("`test-workflow: Tests`"));
  assert.doesNotMatch(install, /commented out until the next release/);
});

test("the README install section offers OpenAI or Anthropic for constrained semantic review", () => {
  const install = installSection(readFileSync("README.md", "utf8"));
  assert.ok(install.includes("`agent: required`"));
  assert.ok(install.includes("`assessment-provider`"));
  assert.ok(install.includes("`OPENAI_API_KEY`"));
  assert.ok(install.includes("`ANTHROPIC_API_KEY`"));
  assert.match(install, /Leave `model` unset to use that provider's default/);
  assert.match(install, /OpenAI requests use `store: false`/);
});

test("the setup and upgrade docs say to update the approve workflow before configuring results, beside the Tests rename", () => {
  const install = installSection(readFileSync("README.md", "utf8"));

  const approveFirst = install.indexOf(
    "**Upgrading: update `behaviorproof-approve.yml` first,**",
  );

  assert.ok(approveFirst >= 0, "README install section");
  assert.ok(install.includes("<!-- behaviorproof-waiting -->"));
  assert.ok(approveFirst < install.indexOf("Rename `Tests`"));
  const header = reportWorkflow.slice(0, reportWorkflow.indexOf("\non:"));
  assert.match(
    header,
    /^# Upgrading: update behaviorproof-approve\.yml first/m,
  );
  assert.ok(header.includes("<!-- behaviorproof-waiting -->"));
  assert.ok(
    header.indexOf("Upgrading") < header.indexOf('Replace "Tests"'),
    "the example header",
  );
});

test("the trusted report workflows and action fall back to the open pull requests for the run's head branch when the commit lookup misses", () => {
  for (const { name, yaml } of [
    ...reportWorkflows,
    { name: "action", yaml: reportAction },
  ]) {
    const context = stepOf(yaml, "context");
    assert.match(
      context,
      /github\.rest\.pulls\.list\(\{[^}]*state: 'open',[^}]*head: `\$\{owner\}:\$\{run\.head_branch\}`/,
      name,
    );
    assert.match(
      context,
      /candidate\.head\.repo\?\.full_name === run\.head_repository\.full_name/,
      name,
    );
  }
});

// --- The exact refs reach the report command ---

test("the report action takes the exact refs as three optional inputs and passes them to the report command only when set", () => {
  for (const input of ["repository-path", "base-ref", "head-ref"]) {
    const declared = reportAction.match(
      new RegExp(`^ {2}${input}:\\n((?: {4}.*\\n)+)`, "m"),
    );

    assert.ok(declared, input);
    assert.match(declared[1]!, /required: false/, input);
    assert.doesNotMatch(declared[1]!, /default:/, input);
  }

  const report = stepOf(reportAction, "report");

  for (const [env, input] of [
    ["BEHAVIORPROOF_REPOSITORY_PATH", "repository-path"],
    ["BEHAVIORPROOF_BASE_REF", "base-ref"],
    ["BEHAVIORPROOF_HEAD_REF", "head-ref"],
  ])
    assert.ok(
      report.includes(`${env}: \${{ inputs.${input} }}`),
      `${env} from inputs.${input}`,
    );
  assert.match(
    report,
    /if \[ -n "\$\{BEHAVIORPROOF_REPOSITORY_PATH:-\}" \]; then\n\s+refs_args=\(--repository "\$BEHAVIORPROOF_REPOSITORY_PATH" --base "\$BEHAVIORPROOF_BASE_REF" --head "\$BEHAVIORPROOF_HEAD_REF"\)/,
  );
  assert.match(report, /"\$\{refs_args\[@\]\}"/);
});

test("coverage lookup is opt-in, pinned and reads only its bound artifact", () => {
  for (const input of ["coverage-workflow", "coverage-artifact"])
    assert.match(
      reportAction,
      new RegExp(`  ${input}:\\n[\\s\\S]*?required: false`),
    );

  const step = reportAction.slice(
    reportAction.indexOf("    - id: coverage"),
    reportAction.indexOf("    - id: report"),
  );

  assert.match(
    step,
    /if: steps.context.outputs.current == 'true' && inputs.coverage-workflow != '' && inputs.coverage-artifact != ''/,
  );
  assert.match(
    step,
    /actions\/github-script@f28e40c7f34bde8b3046d885e986cb6290c5673b/,
  );
  assert.match(step, /COVERAGE_LOOKUP_REASONS/);
  assert.match(step, /dist\/coverage.js/);
  assert.match(step, /lookupRunArtifact\(/);
  assert.equal(deletesAnArtifact(step), false);
  assert.match(reportAction, /--coverage "\$BEHAVIORPROOF_COVERAGE_INPUT"/);
});

// The examples pin P1, the 0.9.0 release commit in the public repository
// (docs/RELEASING.md). The CLI archive pins the public v0.9.0 tag's commit.
const RELEASE_COMMIT = "7786906e4c5367cf2b7e901c8f13d1200ac29ca1";

const installStep = () =>
  readFileSync("README.md", "utf8").match(/^2\. The examples pin.*$/m)?.[0] ??
  "";

// Every `uses:` of BehaviorProof in one example workflow, by the ref after @.
const examplePins = (yaml: string) =>
  [
    ...yaml.matchAll(/uses: BenSheridanEdwards\/BehaviorProof[^@\s]*@(\S+)/g),
  ].map((pin) => pin[1] ?? "");

test("the example workflows pin the 0.9.0 release commit, and the README install step names it and the pinned CLI archive", () => {
  for (const yaml of [captureWorkflow, reportWorkflow]) {
    const pins = examplePins(yaml);

    assert.ok(pins.length > 0);

    for (const pin of pins) assert.equal(pin, RELEASE_COMMIT);
  }

  const step = installStep();

  assert.ok(step.includes(`by its full commit id, \`${RELEASE_COMMIT}\``));
  assert.doesNotMatch(step, /@v0\.9\b/);
  const readme = readFileSync("README.md", "utf8");

  const archive =
    "https://codeload.github.com/BenSheridanEdwards/BehaviorProof/tar.gz/8deb058efb13b802f93b38ad8874c7d5c0146862";

  assert.ok(
    readme.includes(`npm install --save-dev --ignore-scripts ${archive}`),
  );
  assert.doesNotMatch(readme, /^npm install --save-dev behaviorproof\b/m);
  // The public repository has no 0.8.0 commit or tag to name.
  assert.doesNotMatch(step, /v0\.8/);
});

// The five places a reader takes the release commit from must agree: both
// example workflows, the README install step, the newest row of the release
// table in docs/RELEASING.md and the "Release commit" line of the release's
// CHANGELOG section.
test("the example workflows, the README install step, the newest RELEASING row and the CHANGELOG release line name one 40-character commit", () => {
  const rows = [
    ...readFileSync("docs/RELEASING.md", "utf8").matchAll(
      /^\| (\d+\.\d+\.\d+) +\| `([^`]*)` \|$/gm,
    ),
  ];

  const newest = rows.at(-1);

  const version = JSON.parse(readFileSync("package.json", "utf8")).version;

  assert.equal(newest?.[1], version);

  // The CHANGELOG section of this version, up to the next heading.
  const section =
    readFileSync("CHANGELOG.md", "utf8")
      .split(/^## /m)
      .find((part) => part.startsWith(`${version} — `)) ?? "";

  const changelogIds = [
    ...section.matchAll(
      /^Release commit `([^`]*)` in the public repository\./gm,
    ),
  ].map((id) => id[1] ?? "");

  const ids = new Map<string, string[]>([
    ["example/behaviorproof-capture.yml", examplePins(captureWorkflow)],
    ["example/behaviorproof-report.yml", examplePins(reportWorkflow)],
    [
      "README.md install step",
      [...installStep().matchAll(/`([0-9a-f]{7,})`/g)].map((id) => id[1] ?? ""),
    ],
    ["docs/RELEASING.md newest row", [newest?.[2] ?? ""]],
    [`CHANGELOG.md ${version} release commit`, changelogIds],
  ]);

  const release = [...ids.values()].flat()[0] ?? "";

  assert.match(release, /^[0-9a-f]{40}$/);

  for (const [place, found] of ids) {
    assert.ok(found.length > 0, place);

    for (const id of found) assert.equal(id, release, place);
  }
});

test("no run or script body interpolates inputs or unchecked outputs", () => {
  const allowed = new Set([
    "steps.context.outputs.head-sha", // Validated as a SHA.
    "steps.context.outputs.pr-number", // Converted from a number.
    "steps.gate.outputs.green", // Literal boolean.
    "steps.gate.outputs.waiting", // Literal boolean.
    "steps.gate.outputs.approved", // Literal boolean.
  ]);

  const files = [
    "action.yml",
    "capture/action.yml",
    ...["example", ".github/workflows"].flatMap((dir) =>
      readdirSync(dir)
        .filter((file) => file.endsWith(".yml"))
        .map((file) => `${dir}/${file}`),
    ),
  ];

  const failures: string[] = [];

  for (const file of files) {
    const yaml = readFileSync(file, "utf8");
    const bodies = [...scriptBlocks(yaml), ...scriptBlocks(yaml, "run")];

    if (file.endsWith("action.yml")) assert.ok(bodies.length, file);

    for (const body of bodies)
      for (const match of body.matchAll(/\$\{\{\s*(.*?)\s*\}\}/g))
        if (!allowed.has(match[1]!)) failures.push(`${file}: ${match[1]}`);
  }

  assert.deepEqual(failures, []);
});

for (const indicator of ["|-", "|+", ">-", ">+", "|2-", "| # c"]) {
  test(`scriptBlocks reads the body of a run: ${indicator} block`, () => {
    const bodies = scriptBlocks(
      `run: ${indicator}\n  echo \${{ inputs.x }}\n`,
      "run",
    );

    assert.deepEqual(bodies, ["echo ${{ inputs.x }}"]);
  });
}

test("the gitleaks allowlist holds only the catalogue-key and record-ID patterns", () => {
  const config = readFileSync(".gitleaks.toml", "utf8");
  assert.equal(
    config,
    "[extend]\nuseDefault = true\n\n[allowlist]\nregexes = [\n  '''^bp-[0-9a-f]{16}$''',\n  '''^BP-[0-9A-F]{8}$''',\n]\n",
  );
});

test("assessment provider and keys reach the report only through env", () => {
  const expressions = Object.fromEntries(
    [...reportAction.matchAll(/\$\{\{\s*([^}]+?)\s*\}\}/g)].map(
      ([whole, expression]) => [expression!, whole],
    ),
  );

  const env = stepEnv(reportAction, "id: report", expressions);
  assert.equal(env.ANTHROPIC_API_KEY, "${{ inputs.anthropic-api-key }}");
  assert.equal(env.BEHAVIORPROOF_PROVIDER, "${{ inputs.assessment-provider }}");

  for (const block of scriptBlocks(reportAction, "run"))
    for (const line of block.split("\n"))
      if (!line.includes("-z "))
        assert.doesNotMatch(line, /api-key|API_KEY|inputs\.[^ ]*key/);

  const report = scriptBlocks(reportAction, "run").find((block) =>
    block.includes("--out behaviorproof-report"),
  )!;

  assert.doesNotMatch(
    report.slice(report.indexOf('node "')),
    /--provider|--api-key|inputs\..*key/,
  );
});

for (const provider of ["", "openai", "anthropic"])
  for (const present of [false, true])
    test(`report action checks only the chosen key: ${provider || "default"}, present=${present}`, (t) => {
      const cwd = tempDir(t, "action-provider-");
      mkdirSync(path.join(cwd, "bin"));
      const node = path.join(cwd, "bin/node");
      writeFileSync(
        node,
        `#!/usr/bin/env node
const fs = require('node:fs');
fs.writeFileSync(process.env.REQUEST_FILE, JSON.stringify({args:process.argv.slice(2),provider:process.env.BEHAVIORPROOF_PROVIDER,anthropic:process.env.ANTHROPIC_API_KEY,openai:process.env.OPENAI_API_KEY}));
`,
      );
      chmodSync(node, 0o755);
      const chosen = provider === "anthropic" ? "anthropic" : "openai";

      const values = {
        "inputs.agent": "required",
        "inputs.enforcement": "advisory",
        "inputs.assessment-provider": provider,
        "inputs.model": "",
        "inputs.openai-api-key":
          (chosen === "openai") === present ? "test-openai" : "",
        "inputs.anthropic-api-key":
          (chosen === "anthropic") === present ? "test-anthropic" : "",
        "inputs.capture-file": "capture.json",
        "inputs.repository-path": "",
        "inputs.base-ref": "",
        "inputs.head-ref": "",
        "steps.results.outputs.input": "",
        "steps.context.outputs.head-sha": "a".repeat(40),
      };

      // Use the real Node binary in the fake command's shebang, avoiding PATH recursion.
      writeFileSync(
        node,
        readFileSync(node, "utf8").replace(
          "/usr/bin/env node",
          process.execPath,
        ),
      );
      const request = path.join(cwd, "request.json");

      const result = runBashStep("action.yml", "report", cwd, values, {
        PATH: `${cwd}/bin:${process.env.PATH}`,
        REQUEST_FILE: request,
      });

      assert.equal(result.status, present ? 0 : 2, result.stderr);

      if (!present)
        assert.match(result.stderr, new RegExp(`${chosen}-api-key`));
      else {
        const sent = JSON.parse(readFileSync(request, "utf8"));
        assert.equal(sent.provider, provider || undefined);
        assert.equal(sent[chosen], `test-${chosen}`);
        assert.equal(sent[chosen === "openai" ? "anthropic" : "openai"], "");
        assert.doesNotMatch(
          sent.args.join(" "),
          /test-openai|test-anthropic|openai|anthropic|--provider|--api-key/,
        );
      }
    });

test("report upload includes assessment.json and approve ignores extra files", () => {
  assert.match(
    reportAction,
    /uses: actions\/upload-artifact@[^\n]+\n(?:.*\n)*? {8}path: behaviorproof-report\n/,
  );

  for (const yaml of approveWorkflows) {
    assert.deepEqual(
      [...yaml.matchAll(/fs\.(\w+)\(/g)].map((match) => match[1]),
      ["readFileSync", "readFileSync"],
    );
    assert.deepEqual(
      [...yaml.matchAll(/fs\.readFileSync\(`\$\{dir\}\/([^`]+)`/g)].map(
        (match) => match[1],
      ),
      ["report.json", "report.md"],
    );
  }
});

test("an empty action model lets the provider choose its default", () => {
  assert.match(reportAction, /model:\n(?: {4}.*\n)*? {4}default: ""/);
});

// setup copies this workflow, so a repository that records its Playwright run
// gets its code linked to its tests with no further report wiring (ADR 0023).
test("the example report workflow reads coverage evidence from the Tests workflow's behaviorproof-coverage artifact", () => {
  const reportStep = reportWorkflow.slice(
    reportWorkflow.indexOf("      - uses: BenSheridanEdwards/BehaviorProof@"),
  );

  for (const line of [
    "coverage-workflow: Tests",
    "coverage-artifact: behaviorproof-coverage",
  ])
    assert.ok(reportStep.includes(`          ${line}\n`), line);
  // The action takes both inputs. They exist since 0.6.0, so the release
  // the example pins (0.9.0) takes them too.
  assert.match(reportAction, /\n {2}coverage-workflow:\n/);
  assert.match(reportAction, /\n {2}coverage-artifact:\n/);
});

test("every example job that runs a BehaviorProof action first sets up Node with a pinned setup-node", () => {
  const setupNode =
    /\n {6}- uses: actions\/setup-node@[0-9a-f]{40}\n {8}with:\n {10}node-version: \d+\n/;

  const runs = [
    { name: "example/behaviorproof-capture.yml", yaml: captureWorkflow },
    { name: "example/behaviorproof-report.yml", yaml: reportWorkflow },
  ].flatMap(({ name, yaml }) =>
    [
      ...yaml.matchAll(
        /^ {6,8}(?:- )?uses: (BenSheridanEdwards\/BehaviorProof(?:\/capture)?)@[0-9a-f]{40}$/gm,
      ),
    ].map((action) => {
      const before = yaml.slice(0, action.index);
      const job = [...before.matchAll(/^ {2}[\w-]+:$/gm)].at(-1);
      assert.ok(job, `${name}: job of ${action[1]}`);

      return {
        run: `${name}: ${action[1]}`,
        setsUpNode: setupNode.test(before.slice(job.index)),
      };
    }),
  );

  assert.deepEqual(runs.map(({ run }) => run).sort(), [
    "example/behaviorproof-capture.yml: BenSheridanEdwards/BehaviorProof/capture",
    "example/behaviorproof-report.yml: BenSheridanEdwards/BehaviorProof",
    "example/behaviorproof-report.yml: BenSheridanEdwards/BehaviorProof/capture",
  ]);
  assert.deepEqual(
    runs.flatMap(({ setsUpNode, run }) => (!setsUpNode ? [run] : [])),
    [],
  );
});
