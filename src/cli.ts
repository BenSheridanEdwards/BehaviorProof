#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { z } from "zod";
import * as output from "./cli-output.js";
import * as claim from "./claim-request.js";

import { isFeaturePath } from "./gherkin.js";
import { firstCatalogue } from "./first-catalogue.js";
import type { SuiteRef } from "./types.js";
import {
  DEFAULT_CONFIG,
  parseCaptureArtifact,
  parseCatalogue,
  parseConfig,
} from "./artifact.js";
import {
  captureRepository,
  captureSuite,
  pathChangedPaths,
} from "./capture.js";
import {
  chosenBaseNote,
  defaultBase,
  gitStartFailure,
  missingFolder,
  NO_DEFAULT_BASE,
  notRepository,
  runsInCi,
  uncommittedNote,
  unresolvedBase,
} from "./capture-base.js";
import { coverageCommand, reportCoverage } from "./cli-coverage.js";
import { compareSuite, renderComparison } from "./compare.js";
import { reviewDeterministically } from "./deterministic-reviewer.js";
import { cucumberRows, cucumberReportSchema } from "./cucumber-results.js";
import { byCodeUnit, number } from "./english.js";
import { renderInventory } from "./inventory.js";
import { reviewBehaviours } from "./openai-reviewer.js";
import { createBehaviourReport, type PolicyResults } from "./policy.js";
import { proposedCatalogue } from "./proposed-catalogue.js";
import { renderReport, type ReportEnforcement } from "./report.js";
import {
  bindResults,
  readResults,
  readResultsFile,
  RESULTS_LIMITS,
  resultsInputSchema,
  type ResultsInput,
} from "./results.js";
import { resolveAssessmentRuntime } from "./runtime-config.js";
import { planFiles, renderSetup, withPointer } from "./setup.js";
import { renderSpecProposals } from "./spec.js";
import {
  initAgentsCommand,
  linkedPath,
  setupAgents,
} from "./agent-kit/init-agents.js";

import { historyLimit, keyHistory, renderHistory } from "./history.js";

const OPTIONS = {
  results: ["cucumber", "commit", "cwd", "out"],
  history: ["key", "cwd"],
  capture: ["base", "head", "cwd", "out", "pr-body-file"],
  report: [
    "capture",
    "out",
    "cwd",
    "agent",
    "enforcement",
    "head-sha",
    "results",
    "coverage",
    "repository",
    "base",
    "head",
    "run-url",
  ],
  coverage: ["from", "cwd", "out"],
  inventory: ["ref", "cwd", "out"],
  compare: ["ref", "cwd", "out"],
  accept: ["report", "cwd"],
  init: ["agents", "cwd"],
  setup: ["cwd"],
} as const;

type Command = keyof typeof OPTIONS;

const DESCRIPTIONS: Record<Command, string> = {
  results:
    'Write Cucumber JSON results; requires --cucumber and --commit "${{ github.event.pull_request.head.sha || github.sha }}".',
  history: "List accepted changes to one behaviour from local git history.",
  setup:
    "Install the BehaviorProof workflows into this repository; writes only inside it.",
  capture:
    "Read deterministic facts from two Git refs without executing test code.",
  report:
    "Read a capture, assess it, and write the report and proposed catalogue.",
  coverage:
    "Turn a Playwright run recorded by behaviorproof/playwright into coverage evidence for the checked-out commit.",
  inventory: "Grade the whole suite at one Git ref.",
  compare:
    "Compare the suite and accepted catalogue with the specs at one Git ref; findings always exit 0.",
  accept:
    "Copy the report's proposed catalogue into the repository as accepted wording.",
  init: "Write the agent kit. setup runs this too; kept as an alias.",
};

const PLACEHOLDERS: Partial<Record<(typeof OPTIONS)[Command][number], string>> =
  {
    base: "ref",
    head: "ref",
    ref: "ref",
    cwd: "dir",
    out: "file",
    capture: "file",
    report: "dir",
    "pr-body-file": "file",
    results: "file",
    coverage: "file",
    from: "dir",
  };

function usage(cmd?: Command): string {
  if (!cmd)
    return `Usage: behaviorproof <command> [options]\n${Object.entries(
      DESCRIPTIONS,
    )
      .map(([name, description]) => `${name}: ${description}`)
      .join("\n")}\nRun behaviorproof <command> --help for its options.\n`;

  const options = OPTIONS[cmd].map((name) => {
    const option = `--${name}${name === "agents" ? "" : ` <${PLACEHOLDERS[name] ?? "value"}>`}`;

    return (cmd === "report" && name === "capture") ||
      (cmd === "results" && ["cucumber", "commit"].includes(name)) ||
      (cmd === "history" && name === "key")
      ? option
      : `[${option}]`;
  });

  return `Usage: behaviorproof ${cmd} ${options.join(" ")}\n${DESCRIPTIONS[cmd]}\n`;
}

class CommandHelp extends Error {
  constructor(readonly command: Command) {
    super();
  }
}

type Options<C extends Command> = {
  [K in (typeof OPTIONS)[C][number]]?: K extends "agents" ? true : string;
};

function readOptions<C extends Command>(cmd: C, args: string[]): Options<C> {
  const row: readonly string[] = OPTIONS[cmd];
  const values: Record<string, string | true> = {};

  for (let i = 0; i < args.length; i++) {
    const token = args[i] ?? "";

    if (token === "--help" || token === "-h") throw new CommandHelp(cmd);

    if (token.startsWith("--help="))
      throw new Error(`${cmd} --help takes no value.`);

    if (!token.startsWith("--"))
      throw new Error(
        `${cmd} takes no argument "${token}". Options start with --.`,
      );
    const split = token.indexOf("=");
    const name = token.slice(2, split < 0 ? undefined : split);

    if (!row.includes(name))
      throw new Error(
        `${cmd} has no option --${name}. Its options are --${row.join(", --")}.`,
      );

    if (Object.hasOwn(values, name))
      throw new Error(`${cmd} --${name} is given more than once.`);

    if (name === "agents") {
      if (split >= 0) throw new Error(`${cmd} --${name} takes no value.`);
      values[name] = true;
      continue;
    }

    const value = split >= 0 ? token.slice(split + 1) : args[++i];

    if (value === undefined) throw new Error(`${cmd} --${name} needs a value.`);

    if (split < 0 && value.startsWith("--"))
      throw new Error(
        `${cmd} --${name} needs a value, but the next argument is the option ${value}.`,
      );

    if (["out", "capture", "report"].includes(name) && value === "")
      throw new Error(`${cmd} --${name} needs a value, but it is empty.`);
    values[name] = value;
  }

  // SAFETY: names and value kinds are checked against this command's row.
  return values as Options<C>;
}

function required(value: string | undefined, name: string): string {
  if (!value) throw new Error(`Missing required option ${name}`);

  return value;
}

// Undefined only on a local run given no description at all. As on main, a
// --pr-body-file given empty, or a run in CI, reads as an empty description.
function readPrBody(opts: Options<"capture">): string | undefined {
  const file = opts["pr-body-file"];

  if (file) return readFileSync(file, "utf8");
  const body = process.env.PR_BODY;

  return body === undefined && file === undefined && !runsInCi(process.env)
    ? undefined
    : (body ?? "");
}

function gitLine(cwd: string, args: string[]): string | undefined {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });

  return result.status === 0 ? result.stdout.trim() : undefined;
}

// The base given, or the repository's default branch, said in one line. It
// reads only what the clone already holds, never the network. A base Git
// cannot find stops capture with one plain message, never Git's own output.
function captureBase(opts: Options<"capture">, cwd: string): string {
  if (!existsSync(cwd)) throw new Error(missingFolder(cwd));

  // Only Git's own "not a git repository" is said as one. Any other refusal,
  // such as a repository owned by another user, is Git's message with its fix.
  const repo = spawnSync("git", ["rev-parse", "--git-dir"], {
    cwd,
    encoding: "utf8",
  });

  if (repo.error) throw new Error(gitStartFailure(cwd, repo.error));

  if (repo.status !== 0)
    throw new Error(
      /not a git repository/i.test(repo.stderr)
        ? notRepository(cwd)
        : repo.stderr.trim(),
    );

  const isCommit = (ref: string) =>
    gitLine(cwd, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]) !==
    undefined;

  if (opts.base) {
    if (!isCommit(opts.base)) throw new Error(unresolvedBase(opts.base));

    return opts.base;
  }

  const base = defaultBase(
    gitLine(cwd, [
      "symbolic-ref",
      "--quiet",
      "--short",
      "refs/remotes/origin/HEAD",
    ]),
    isCommit,
  );

  if (!base) throw new Error(NO_DEFAULT_BASE);
  process.stderr.write(chosenBaseNote(base));

  return base;
}

async function captureCommand(opts: Options<"capture">): Promise<number> {
  const out = opts.out ?? "behaviorproof-capture.json";
  const cwd = path.resolve(opts.cwd ?? ".");
  const baseRef = captureBase(opts, cwd);
  const prBody = readPrBody(opts);

  // A run given no description at all is marked, so the record checks
  // nothing against one. An empty description is still a description.
  const artifact = {
    ...captureRepository({
      cwd,
      baseRef,
      headRef: opts.head ?? "HEAD",
      prBody: prBody ?? "",
    }),
    ...(prBody === undefined ? { noDescription: true as const } : {}),
  };

  // Edits on disk are not in a capture of HEAD; the note says so in the
  // terminal only, so the capture stays a reading of two commits.
  // Untracked files are left out: no commit holds them either way.
  if (opts.head === undefined) {
    const status = gitLine(cwd, [
      "status",
      "--porcelain",
      "--untracked-files=no",
    ]);

    process.stderr.write(
      uncommittedNote(status ? status.split("\n").filter(Boolean).length : 0),
    );
  }

  writeFileSync(out, `${JSON.stringify(artifact, null, 2)}\n`);
  process.stdout.write(
    `BehaviorProof capture: ${artifact.head.tests.length} head tests, ${artifact.testChanges.length} changed E2E entries → ${out}\n`,
  );

  // Keep the existing capture status for other config refusals.
  return artifact.refused?.some(
    (entry) => entry.file === "config" && /^scripts(?:[.:])/.test(entry.reason),
  )
    ? 2
    : 0;
}

function resultsCommand(opts: Options<"results">): number {
  if (!opts.cucumber || !opts.commit) throw new Error(usage("results"));

  if (!/^[0-9a-f]{40}$/.test(opts.commit))
    throw new Error("--commit needs a 40-character lowercase SHA.");

  if (statSync(opts.cucumber).size > RESULTS_LIMITS.bytes)
    throw new Error("The Cucumber report exceeds the results byte cap.");
  const cwd = path.resolve(opts.cwd ?? ".");

  const report = cucumberReportSchema.parse(
    JSON.parse(readFileSync(opts.cucumber, "utf8")),
  );

  const converted = cucumberRows(
    report,
    (file) => {
      try {
        return readFileSync(path.resolve(cwd, file), "utf8");
      } catch {
        return undefined;
      }
    },
    cwd,
  );

  if ("refused" in converted) throw new Error(converted.refused);

  for (const entry of converted.skipped.slice(0, 10))
    process.stderr.write(
      `Skipped ${converted.skipped.length} element(s): ${entry.path}:${entry.line}: ${entry.reason}\n`,
    );
  writeFileSync(
    opts.out ?? "behaviorproof-results.json",
    `${JSON.stringify({ schemaVersion: 1, commitSha: opts.commit, rows: converted.rows })}\n`,
  );

  return 0;
}

type ReadResultsInputResult = { input: ResultsInput; results: PolicyResults };

// The report command's one results input (.agents/ARCHITECTURE.md, "The
// results input"). The input is trusted, so anything malformed in it stops
// the command; what it points at is not, so anything wrong there is no
// results.
function readResultsInput(
  file: string,
  headSha: string | undefined,
): ReadResultsInputResult {
  if (!headSha) throw new Error("--results needs --head-sha.");

  const parsed = resultsInputSchema.safeParse(
    JSON.parse(readFileSync(file, "utf8")),
  );

  if (!parsed.success)
    throw new Error(
      `The results input ${file} is not valid: ${parsed.error.issues[0]?.message ?? "unknown"}.`,
    );
  const input = parsed.data;
  const near = (name: string) => path.resolve(path.dirname(file), name);

  // A reason the action's lookup gave itself: no results, with it.
  if ("reason" in input)
    return { input, results: { readable: false, reason: input.reason } };

  if ("file" in input) {
    const results = near(input.file);
    const size = statSync(results).size;

    if (size > RESULTS_LIMITS.bytes)
      throw new Error(
        `The results file ${results} has ${number(size)} bytes, more than the ${number(RESULTS_LIMITS.bytes)}-byte cap.`,
      );

    return { input, results: readResultsFile(readFileSync(results), headSha) };
  }

  const binding = {
    headSha,
    repository: input.repository,
    artifactName: input.artifact,
    runs: input.runs,
    artifacts: input.artifacts,
  };

  if (input.archive)
    return {
      input,
      results: readResults({
        ...binding,
        bytes: readFileSync(near(input.archive)),
      }),
    };
  const bound = bindResults(binding);

  if (bound.bound)
    throw new Error(
      `The results input binds artifact ${bound.artifact.id} but names no archive to read.`,
    );

  return { input, results: { readable: false, reason: bound.reason } };
}

// For results read from a run, the paths Git names for that run's
// workflow between the exact refs. Without the refs the command stops, so the
// pull request stays blocked rather than passing unread.
function workflowChanges(
  opts: Options<"report">,
  results: PolicyResults | undefined,
): string[] | undefined {
  if (!results?.readable || results.workflowPath === undefined)
    return undefined;
  const repository = opts.repository;
  const base = opts.base;
  const head = opts.head;

  // The report action sets BEHAVIORPROOF_REFS_FROM, since its users set
  // inputs and never see these flags.
  const refs =
    process.env.BEHAVIORPROOF_REFS_FROM === "action"
      ? "the report action's repository-path, base-ref and head-ref inputs"
      : "--repository, --base and --head";

  if (!repository || !base || !head)
    throw new Error(
      `Results read from a run need ${refs} to tell whether the pull request changes that run's workflow.`,
    );

  return pathChangedPaths(
    path.resolve(repository),
    base,
    head,
    results.workflowPath,
  );
}

function readOptional<T>(file: string | undefined, read: (file: string) => T) {
  return file ? read(file) : undefined;
}

function claimGit(repo: string, args: string[], input?: string) {
  const command = ["--git-dir", repo, ...args];

  const read = spawnSync("git", command, {
    encoding: "utf8",
    input,
    maxBuffer: args[0] === "diff" ? Infinity : 1024 * 1024,
  });

  if (read.status !== 0) throw new Error("Could not read the claim tree");

  return read.stdout;
}

const CLAIM_DIFF_BYTE_CAP = 400_000;

function claimHeadLines(repo: string, head: string, file: string) {
  return claim.lines(
    claimGit(repo, ["ls-tree", head, "--", file]),
    () => claimGit(repo, ["cat-file", "--batch-check"], `${head}:${file}\n`),
    () => claimGit(repo, ["cat-file", "blob", `${head}:${file}`]),
  );
}

async function reportCommand(opts: Options<"report">): Promise<number> {
  const { out = "behaviorproof-report", enforcement = "advisory" } = opts;

  // No --agent means the repository's config decides.
  const agent = opts.agent;

  if (agent !== undefined && agent !== "none" && agent !== "required")
    throw new Error('Invalid --agent value. Use "none" or "required".');

  if (enforcement !== "advisory" && enforcement !== "blocking")
    throw new Error(
      'Invalid --enforcement value. Use "advisory" or "blocking".',
    );

  const read = parseCaptureArtifact(
    JSON.parse(readFileSync(required(opts.capture, "--capture"), "utf8")),
  );

  // Blocking mode never softens: a capture given no description reads as one
  // given an empty description, wherever it was made (#715).
  const capture = { ...read };

  if (enforcement === "blocking") delete capture.noDescription;

  const runtime = resolveAssessmentRuntime({
    cwd: path.resolve(opts.cwd ?? "."),
    ...(agent ? { agent } : {}),
  });

  if (runtime.agent === "required" && !runtime.apiKey)
    throw new Error(
      `An API key is required when the behaviour assessment is on. Set ${{ anthropic: "ANTHROPIC_API_KEY, or put anthropicApiKey", openai: "OPENAI_API_KEY, or put openaiApiKey" }[runtime.provider]} in gitignored .behaviorproof/local.json.`,
    );

  const headSha = opts["head-sha"];

  const results = readOptional(opts.results, (file) =>
    readResultsInput(file, headSha),
  );

  // The reviewer ranks matching tests by the results the gate reads, so the
  // record shows the test the gate counts.
  const policyResults = results?.results;

  const assessment =
    runtime.agent === "required"
      ? await reviewBehaviours(capture, {
          provider: runtime.provider,
          apiKey: runtime.apiKey!,
          ...(runtime.model ? { model: runtime.model } : {}),
        })
      : reviewDeterministically(capture, policyResults);

  const workflow = workflowChanges(opts, policyResults);

  const report = createBehaviourReport(
    capture,
    assessment,
    policyResults,
    workflow,
  );

  const coverage = await reportCoverage(opts, capture, report);
  const { repository, base, head } = opts;

  const runUrl = opts["run-url"];

  // The regenerated catalogue groups tests as code does. With the
  // agent off, the report already is the deterministic build.
  const gate =
    runtime.agent === "required"
      ? createBehaviourReport(
          capture,
          reviewDeterministically(capture, policyResults),
          policyResults,
          workflow,
        )
      : report;

  const cited = await claim.writeClaimAssessment(out, capture.prBody, runtime, {
    refs: [repository, base, head],
    overCaps: capture.overCaps,
    diffByteCap: CLAIM_DIFF_BYTE_CAP,
    diff: () =>
      claimGit(repository!, ["diff", ...claim.claimDiffFlags, base!, head!]),
    headLines: (file) => claimHeadLines(repository!, head!, file),
  });

  const reportJson = `${JSON.stringify(report, null, 2)}\n`;

  writeFileSync(path.join(out, "report.json"), reportJson);

  if (coverage)
    writeFileSync(
      path.join(out, "coverage.json"),
      `${JSON.stringify(coverage.output, null, 2)}\n`,
    );
  output.writeRecord(
    path.join(out, "report.md"),
    renderReport(report, {
      attribution: { capture, gate },
      digest: output.reportDigest(reportJson),
      assessment: cited,
      codeChanges: capture.codeChanges,
      ...(coverage ? { coverage } : {}),
      // SAFETY: the guard above rejects values other than advisory or blocking.
      enforcement: enforcement as ReportEnforcement,
      ...output.recordRefs(opts),
      ...(runUrl ? { runUrl } : {}),
      ...(results
        ? {
            testResults: {
              workflow: results.input.workflow,
              artifact: results.input.artifact,
            },
          }
        : {}),
    }),
    runtime.configUnread,
  );
  writeFileSync(
    path.join(out, "catalogue.json"),
    `${JSON.stringify(proposedCatalogue(report, capture, gate.behaviours), null, 2)}\n`,
  );
  // A proven behaviour whose spec wording drifted: the proposal sits beside
  // the proposed catalogue so accepting one shows the other.
  const proposals = report.spec ? report.spec.proposals : [];

  if (proposals.length)
    writeFileSync(
      path.join(out, "spec-changes.md"),
      renderSpecProposals(proposals),
    );
  writeFileSync(path.join(out, "inventory.md"), renderInventory(capture.head));
  output.writeReportSummary(report, out);

  // A waiting report exits like one that needs review (.agents/ARCHITECTURE.md,
  // "Trusted-workflow rules").
  return enforcement === "blocking" &&
    (report.reviewRequired || report.hardFailure || report.waiting === true)
    ? 1
    : 0;
}

async function inventoryCommand(opts: Options<"inventory">): Promise<number> {
  const out = opts.out ?? "behaviorproof-inventory.md";

  const suite = captureSuite({
    cwd: path.resolve(opts.cwd ?? "."),
    ref: opts.ref ?? "HEAD",
  });

  writeFileSync(out, renderInventory(suite));
  process.stdout.write(
    `BehaviorProof inventory: ${suite.tests.length} E2E tests at ${suite.ref} → ${out}\n`,
  );

  return 0;
}

// Advisory everywhere: the comparison answers a question and never decides
// one, so this exits zero whatever it finds. Only a failed analysis is an
// error, and that throws.
async function compareCommand(opts: Options<"compare">): Promise<number> {
  const out = opts.out ?? "behaviorproof-compare.md";

  const suite = captureSuite({
    cwd: path.resolve(opts.cwd ?? "."),
    ref: opts.ref ?? "HEAD",
  });

  const comparison = compareSuite(suite);
  writeFileSync(out, renderComparison(comparison));
  const { spec } = comparison;
  process.stdout.write(
    spec.entries
      ? `BehaviorProof compare: ${spec.proven}/${spec.entries} stated behaviours proven at ${suite.ref} (${spec.coverage}% spec coverage), ${spec.unstated.length} proven but not stated → ${out}\n`
      : `BehaviorProof compare: no stated behaviours at ${suite.ref}, so no spec coverage → ${out}\n`,
  );

  return 0;
}

async function acceptCommand(opts: Options<"accept">): Promise<number> {
  const reportDir = opts.report ?? "behaviorproof-report";
  const cwd = path.resolve(opts.cwd ?? ".");

  const catalogue = parseCatalogue(
    JSON.parse(readFileSync(path.join(reportDir, "catalogue.json"), "utf8")),
  );

  const target = path.join(cwd, ".behaviorproof", "catalogue.json");
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, `${JSON.stringify(catalogue, null, 2)}\n`);
  process.stdout.write(
    `BehaviorProof: accepted ${catalogue.length} behaviour${catalogue.length === 1 ? "" : "s"} → ${target}\nCommit this file to make the accepted wording durable.\n`,
  );

  return 0;
}

function writeFirstCatalogue(root: string, suite: SuiteRef): void {
  try {
    const file = path.join(root, ".behaviorproof/catalogue.json");

    if (existsSync(file)) {
      process.stdout.write("= kept .behaviorproof/catalogue.json\n");

      return;
    }

    const entries = firstCatalogue(suite);
    writeFileSync(file, JSON.stringify(entries, null, 2) + "\n", {
      flag: "wx",
    });

    const note = entries.length
      ? "review the wording before you commit it: committing it accepts it"
      : "empty: no tests have complete proof";

    process.stdout.write(`+ wrote .behaviorproof/catalogue.json (${note})\n`);
  } catch (error) {
    const reason = String(
      error instanceof Error ? error.message : error,
    ).replace(/\s+/g, " ");

    process.stdout.write(`~ no catalogue written (${reason})\n`);
  }
}

async function setupCommand(opts: Options<"setup">): Promise<number> {
  const cwd = path.resolve(opts.cwd ?? ".");

  const git = spawnSync(
    "git",
    ["rev-parse", "--is-inside-work-tree", "--show-toplevel", "HEAD"],
    { cwd, encoding: "utf8" },
  );

  if (git.status !== 0 || !git.stdout.startsWith("true\n")) {
    process.stderr.write(
      "setup needs a Git repository with at least one commit\n",
    );

    return 2;
  }

  const root = git.stdout.split("\n")[1]!;

  const shipped: Record<string, string> = {};
  const existing: Record<string, string> = {};

  for (const kind of ["capture", "report", "approve", "action"]) {
    const name = `behaviorproof-${kind}.yml`;
    const file = `.github/workflows/${name}`;
    const source = new URL(`../example/${name}`, import.meta.url);
    shipped[file] = readFileSync(source, "utf8");

    if (existsSync(path.join(root, file)))
      existing[file] = readFileSync(path.join(root, file), "utf8");
  }

  const linked = [".github/workflows", ".behaviorproof"].find((file) =>
    linkedPath(root, file),
  );

  if (linked) {
    process.stderr.write(`setup refuses ${linked} (it is a link)\n`);

    return 2;
  }

  const plans = planFiles(shipped, existing);

  for (const plan of plans) {
    if (plan.state !== "write") continue;
    const target = path.join(root, plan.path);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, plan.text, { flag: "wx" });
  }

  process.stdout.write(`Repository: ${root}\n${renderSetup(plans)}`);
  setupAgents(root, withPointer);

  try {
    const committed = spawnSync(
      "git",
      ["-C", root, "show", "HEAD:.behaviorproof/config.json"],
      { encoding: "utf8" },
    );

    let config = DEFAULT_CONFIG;

    if (committed.status === 0)
      config = parseConfig(JSON.parse(committed.stdout));

    const suite = captureSuite({
      cwd: root,
      ref: "HEAD",
      config: { ...config, cucumber: true },
    });

    const featureFiles = new Set(
      [...suite.tests, ...(suite.unparsed ?? [])].flatMap(({ path }) =>
        isFeaturePath(path) ? [path] : [],
      ),
    ).size;

    const configPath = path.join(root, ".behaviorproof/config.json");

    const imports = (suite.unconfiguredImports ?? [])
      .map(({ library }) => library)
      .sort(byCodeUnit);

    const newConfig = {
      playwrightImports: ["@playwright/test", ...imports],
      ...(featureFiles > 0 ? { cucumber: true } : {}),
    };

    config = parseConfig(newConfig);

    mkdirSync(path.dirname(configPath), { recursive: true });

    if (existsSync(configPath)) {
      config = parseConfig(JSON.parse(readFileSync(configPath, "utf8")));
      process.stdout.write("= kept .behaviorproof/config.json\n");
    } else {
      const text = JSON.stringify(newConfig, null, 2) + "\n";
      writeFileSync(configPath, text, { flag: "wx" });
      process.stdout.write("+ wrote .behaviorproof/config.json\n");
    }

    config = await output.chooseSetupAssessment(configPath);

    if (featureFiles > 0) {
      const found = `found Cucumber scenarios in ${featureFiles} feature file${featureFiles === 1 ? "" : "s"}`;
      process.stdout.write(
        config.cucumber
          ? `= ${found}\n`
          : `~ ${found}; set "cucumber": true in .behaviorproof/config.json to read them\n`,
      );
    }

    const configured = captureSuite({ cwd: root, ref: "HEAD", config });

    writeFirstCatalogue(root, configured);

    for (const entry of configured.unparsed ?? [])
      process.stdout.write(`~ No tests read: ${entry.path}\n`);
  } catch (error) {
    const reason = String(
      error instanceof Error ? error.message : error,
    ).replace(/\s+/g, " ");

    process.stdout.write(
      `~ kept .behaviorproof/config.json (capture could not read the suite: ${reason})\n`,
    );
  }

  return 0;
}

async function initCommand(opts: Options<"init">): Promise<number> {
  if (!opts.agents) {
    process.stderr.write("Usage: behaviorproof init --agents [--cwd <dir>]\n");

    return 2;
  }

  const cwd = path.resolve(opts.cwd ?? ".");

  return initAgentsCommand(cwd);
}

function historyCommand(opts: Options<"history">): number {
  const key = required(opts.key, "key");
  const catalogue = ".behaviorproof/catalogue.json";
  let cwd = path.resolve(opts.cwd ?? ".");

  const git = (args: string[]) => {
    const result = spawnSync("git", args, {
      cwd,
      encoding: "utf8",
      maxBuffer: 10 * 1024 * 1024,
    });

    if (result.status !== 0)
      throw new Error(result.error?.message || result.stderr || "Git failed.");

    return result.stdout;
  };

  cwd = git(["rev-parse", "--show-toplevel"]).trim();

  const notes: string[] = [];

  const shallow =
    git(["rev-parse", "--is-shallow-repository"]).trim() === "true";

  if (shallow)
    notes.push(
      "This clone is shallow, so older changes may be missing. Fetch the full history and run it again.",
    );

  const log = git([
    "log",
    `--max-count=${historyLimit + 1}`,
    "--first-parent",
    "--format=%H%x1f%cs%x1f%s",
    "--",
    catalogue,
  ]);

  const lines = log.trim().split("\n").filter(Boolean);

  if (lines.length > historyLimit)
    notes.unshift("Only the newest 1,000 changes to the catalogue were read.");

  const snapshots = lines
    .slice(0, historyLimit)
    .reverse()
    .map((line) => {
      const [sha = "", date = "", subject = ""] = line.split("\x1f");

      const files = git(["ls-tree", "--name-only", sha, "--", catalogue]);

      return {
        sha,
        date,
        subject,
        text: files.trim() ? git(["show", `${sha}:${catalogue}`]) : undefined,
      };
    });

  const entries = keyHistory(
    key,
    snapshots,
    !shallow && lines.length <= historyLimit,
  );

  process.stdout.write(renderHistory(key, entries, notes));

  return entries.length ? 0 : 1;
}

async function dispatch(argv = process.argv.slice(2)): Promise<number> {
  const [command, ...args] = argv;

  if (command === "results") return resultsCommand(readOptions(command, args));

  if (command === "history") return historyCommand(readOptions(command, args));

  if (command === "capture") return captureCommand(readOptions(command, args));

  if (command === "report") return reportCommand(readOptions(command, args));

  if (command === "coverage")
    return coverageCommand(readOptions(command, args));

  if (command === "accept") return acceptCommand(readOptions(command, args));

  if (command === "inventory")
    return inventoryCommand(readOptions(command, args));

  if (command === "compare") return compareCommand(readOptions(command, args));

  if (command === "setup") return setupCommand(readOptions(command, args));

  if (command === "init") return initCommand(readOptions(command, args));

  if (command)
    process.stderr.write(`BehaviorProof: unknown command "${command}".\n`);
  process.stderr.write(usage());

  return 2;
}

export async function run(argv = process.argv.slice(2)): Promise<number> {
  if (["--help", "-h", "help"].includes(argv[0] ?? "")) {
    process.stdout.write(usage());

    return 0;
  }

  if (argv[0] === "--version") {
    const manifest = z
      .object({ version: z.string() })
      .parse(
        JSON.parse(
          readFileSync(new URL("../package.json", import.meta.url), "utf8"),
        ),
      );

    process.stdout.write(`${manifest.version}\n`);

    return 0;
  }

  try {
    return await dispatch(argv);
  } catch (error) {
    if (!(error instanceof CommandHelp)) throw error;
    process.stdout.write(usage(error.command));

    return 0;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  run().then(
    (code) => {
      process.exitCode = code;
    },
    (cause: unknown) => {
      process.stderr.write(
        `BehaviorProof error: ${cause instanceof Error ? cause.message : String(cause)}\n`,
      );
      process.exitCode = 2;
    },
  );
}
