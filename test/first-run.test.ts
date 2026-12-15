// A newcomer's first run in their own repository: capture with or without a
// base, with edits not yet committed, and with no pull request description.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "vitest";
import { parseCaptureArtifact } from "../src/artifact.js";
import {
  type CoverageOmission,
  coverageView,
  readCoverageFile,
} from "../src/coverage.js";
import { unreadFileFailures } from "../src/failure-reasons.js";
import { renderReport } from "../src/report.js";
import type { BehaviourReport } from "../src/types.js";
import { coverageCase, COVERAGE_HEAD } from "./coverage-case.js";
import { tempDir } from "./temp-dir.js";

const root = path.resolve(".");

const GIT_ENV = {
  GIT_AUTHOR_NAME: "First run",
  GIT_AUTHOR_EMAIL: "first-run@example.com",
  GIT_COMMITTER_NAME: "First run",
  GIT_COMMITTER_EMAIL: "first-run@example.com",
};

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, ...GIT_ENV },
  }).trim();

// The CLI as a newcomer runs it on their own machine: no PR_BODY and not in
// CI, unless the test sets them. The project's own checks run with CI set.
function behaviorproof(
  cwd: string,
  args: string[],
  env: Record<string, string> = {},
) {
  const rest = { ...process.env };
  delete rest.PR_BODY;
  delete rest.CI;
  delete rest.GITHUB_ACTIONS;

  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", path.join(root, "src/cli.ts"), ...args],
    { cwd: root, encoding: "utf8", env: { ...rest, ...env } },
  );

  return { ...result, cwd };
}

const SPEC = (text: string) =>
  `import { test, expect } from "@playwright/test";\n\ntest("adding one raises the count", async ({ page }) => {\n  await page.goto("/");\n  await page.getByRole("button", { name: "Add one" }).click();\n  await expect(page.getByText("${text}")).toBeVisible();\n});\n`;

const COMPONENT = (text: string) =>
  `export function Counter({ count }: { count: number }) {\n  return <p>${text}</p>;\n}\n`;

// One app file and one Playwright test, committed on `branch`.
function newRepository(t: TestContext, branch = "main"): string {
  const repo = tempDir(t, "behaviorproof-first-run-");
  git(repo, "init", "-q", "-b", branch);
  mkdirSync(path.join(repo, "e2e"));
  mkdirSync(path.join(repo, "src"));
  writeFileSync(
    path.join(repo, "e2e/counter.spec.ts"),
    SPEC("Clicked 1 times"),
  );
  writeFileSync(path.join(repo, "src/Counter.tsx"), COMPONENT("Clicked"));
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", "Counter");

  return repo;
}

// A clone of a repository whose recorded default branch is `defaultBranch`,
// with `main` on the remote too.
function clonedRepository(t: TestContext, defaultBranch: string): string {
  const seed = newRepository(t, defaultBranch);

  if (defaultBranch !== "main") git(seed, "branch", "main");
  const parent = tempDir(t, "behaviorproof-first-run-clone-");
  git(parent, "clone", "-q", "--bare", seed, "remote.git");
  git(parent, "clone", "-q", "remote.git", "app");

  return path.join(parent, "app");
}

function commitChange(repo: string): void {
  writeFileSync(
    path.join(repo, "e2e/counter.spec.ts"),
    SPEC("You clicked 1 times"),
  );
  writeFileSync(path.join(repo, "src/Counter.tsx"), COMPONENT("You clicked"));
  git(repo, "commit", "-q", "-am", "Say you clicked");
}

const BASE_ADVICE =
  "The base is the branch or commit your change will merge into, for example --base origin/main.";

test("a base Git cannot find is named in one plain message, with no raw Git output", (t) => {
  const repo = newRepository(t);

  const result = behaviorproof(repo, [
    "capture",
    "--cwd",
    repo,
    "--base",
    "trunk",
    "--out",
    path.join(repo, "capture.json"),
  ]);

  assert.equal(result.status, 2, result.stderr);
  assert.equal(
    result.stderr,
    `BehaviorProof error: Git can't find the base "trunk". ${BASE_ADVICE}\n`,
  );
});

const FOLDER_ADVICE =
  "Run capture in your repository, or give its folder with --cwd.";

test("a folder that is not a Git repository is named as one, before any base", (t) => {
  const folder = tempDir(t, "behaviorproof-first-run-plain-");

  for (const base of [[], ["--base", "origin/main"]]) {
    const result = behaviorproof(folder, [
      "capture",
      "--cwd",
      folder,
      ...base,
      "--out",
      path.join(folder, "capture.json"),
    ]);

    assert.equal(result.status, 2, result.stderr);
    assert.equal(
      result.stderr,
      `BehaviorProof error: The folder "${folder}" is not a Git repository. ${FOLDER_ADVICE}\n`,
    );
  }
});

test("a --cwd folder that does not exist is named as missing, before any base", (t) => {
  const folder = path.join(tempDir(t, "behaviorproof-first-run-gone-"), "gone");

  const result = behaviorproof(root, [
    "capture",
    "--cwd",
    folder,
    "--base",
    "origin/main",
    "--out",
    path.join(path.dirname(folder), "capture.json"),
  ]);

  assert.equal(result.status, 2, result.stderr);
  assert.equal(
    result.stderr,
    `BehaviorProof error: The folder "${folder}" does not exist. ${FOLDER_ADVICE}\n`,
  );

  // Git missing too: the folder is still what is wrong, not Git.
  const noGit = behaviorproof(
    root,
    ["capture", "--cwd", folder, "--base", "main", "--out", "capture.json"],
    { PATH: path.join(path.dirname(folder), "no-git-here") },
  );

  assert.equal(noGit.stderr, result.stderr);
});

test("a --cwd that is a file is named as a file, not as Git missing", (t) => {
  const repo = newRepository(t);
  const file = path.join(repo, "src/Counter.tsx");

  const result = behaviorproof(repo, [
    "capture",
    "--cwd",
    file,
    "--base",
    "main",
    "--out",
    path.join(repo, "capture.json"),
  ]);

  assert.equal(result.status, 2, result.stderr);
  assert.equal(
    result.stderr,
    `BehaviorProof error: The path "${file}" given to --cwd is a file, not a folder. ${FOLDER_ADVICE}\n`,
  );
});

// Root may enter any folder, so the hosted checks, which run as root, skip it.
test.skipIf(process.getuid?.() === 0)(
  "any other reason git cannot start is the system's own message, with the folder named",
  (t) => {
    const repo = newRepository(t);
    const locked = path.join(repo, "locked");
    mkdirSync(locked, { mode: 0o000 });
    t.onTestFinished(() => chmodSync(locked, 0o755));

    const result = behaviorproof(repo, [
      "capture",
      "--cwd",
      locked,
      "--base",
      "main",
      "--out",
      path.join(repo, "capture.json"),
    ]);

    assert.equal(result.status, 2, result.stderr);
    assert.match(
      result.stderr,
      new RegExp(
        `^BehaviorProof error: Git could not be started in the folder "${locked.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}": spawnSync git EACCES\n$`,
      ),
    );
  },
);

test("an ordinary repository named with --cwd still captures, with no message", (t) => {
  const repo = newRepository(t);
  git(repo, "checkout", "-q", "-b", "change");
  commitChange(repo);

  const result = behaviorproof(root, [
    "capture",
    "--cwd",
    repo,
    "--base",
    "main",
    "--out",
    path.join(repo, "capture.json"),
  ]);

  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  assert.match(result.stdout, /1 changed E2E entries/);
});

test("a repository Git refuses for another reason gets Git's own message and its fix", (t) => {
  const repo = newRepository(t);

  const result = behaviorproof(
    repo,
    [
      "capture",
      "--cwd",
      repo,
      "--base",
      "main",
      "--out",
      path.join(repo, "capture.json"),
    ],
    {
      GIT_TEST_ASSUME_DIFFERENT_OWNER: "1",
      // Reset inherited safe.directory exceptions for this child process only.
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "safe.directory",
      GIT_CONFIG_VALUE_0: "",
    },
  );

  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /detected dubious ownership/);
  assert.match(result.stderr, /git config --global --add safe\.directory/);
  assert.doesNotMatch(result.stderr, /is not a Git repository/);
});

test("with no git to start, capture says so, not that the folder is no repository", (t) => {
  const repo = newRepository(t);

  const result = behaviorproof(
    repo,
    ["capture", "--cwd", repo, "--out", path.join(repo, "capture.json")],
    { PATH: path.join(repo, "no-git-here") },
  );

  assert.equal(result.status, 2, result.stderr);
  assert.equal(
    result.stderr,
    "BehaviorProof error: Git is not installed, or it is not on your PATH, so BehaviorProof can't run it.\n",
  );
});

test("with no base, capture uses the remote's recorded default branch and says so", (t) => {
  const repo = clonedRepository(t, "develop");
  git(repo, "checkout", "-q", "-b", "change");
  commitChange(repo);

  const result = behaviorproof(repo, [
    "capture",
    "--cwd",
    repo,
    "--out",
    path.join(repo, "capture.json"),
  ]);

  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    result.stderr,
    "No --base given, so BehaviorProof compares this change with origin/develop. Use --base to choose another.\n",
  );
  assert.match(result.stdout, /1 changed E2E entries/);

  const capture = parseCaptureArtifact(
    JSON.parse(readFileSync(path.join(repo, "capture.json"), "utf8")),
  );

  assert.equal(capture.base.ref, "origin/develop");
});

test("with no base and no remote, capture falls back to a local main or master", (t) => {
  const repo = newRepository(t, "master");
  git(repo, "checkout", "-q", "-b", "change");
  commitChange(repo);

  const result = behaviorproof(repo, [
    "capture",
    "--cwd",
    repo,
    "--out",
    path.join(repo, "capture.json"),
  ]);

  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    result.stderr,
    "No --base given, so BehaviorProof compares this change with master. Use --base to choose another.\n",
  );
});

test("with no base and no default branch to find, capture stops with the plain base message", (t) => {
  const repo = newRepository(t, "work");

  const result = behaviorproof(repo, [
    "capture",
    "--cwd",
    repo,
    "--out",
    path.join(repo, "capture.json"),
  ]);

  assert.equal(result.status, 2, result.stderr);
  assert.equal(
    result.stderr,
    `BehaviorProof error: No --base was given, and BehaviorProof can't find a default branch to compare with. ${BASE_ADVICE}\n`,
  );
});

test("an explicit base always wins and prints no extra line", (t) => {
  const repo = clonedRepository(t, "develop");
  git(repo, "checkout", "-q", "-b", "change");
  commitChange(repo);

  const result = behaviorproof(repo, [
    "capture",
    "--cwd",
    repo,
    "--base",
    "origin/main",
    "--out",
    path.join(repo, "capture.json"),
  ]);

  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
});

test("edits that are not committed get one note in the terminal and leave capture.json as it is", (t) => {
  const repo = newRepository(t);
  git(repo, "checkout", "-q", "-b", "change");

  const clean = path.join(repo, "clean.json");
  const dirty = path.join(repo, "dirty.json");

  const args = (out: string) => [
    "capture",
    "--cwd",
    repo,
    "--base",
    "main",
    "--out",
    out,
  ];

  const before = behaviorproof(repo, args(clean));
  assert.equal(before.status, 0, before.stderr);
  assert.equal(before.stderr, "");

  writeFileSync(
    path.join(repo, "e2e/counter.spec.ts"),
    SPEC("You clicked 1 times"),
  );
  writeFileSync(path.join(repo, "src/Counter.tsx"), COMPONENT("You clicked"));

  const after = behaviorproof(repo, args(dirty));

  assert.equal(after.status, 0, after.stderr);
  assert.equal(
    after.stderr,
    "2 files have changes that are not committed. BehaviorProof compares commits, so those changes are not in this record. Commit them and run capture again to include them.\n",
  );
  assert.equal(readFileSync(dirty, "utf8"), readFileSync(clean, "utf8"));

  // A head named on purpose is read as given, so there is no note.
  const named = behaviorproof(repo, [...args(dirty), "--head", "HEAD"]);
  assert.equal(named.stderr, "");
});

// A repository whose main has an accepted catalogue, so the only thing left
// to say about a changed test is whether a description declares it.
function acceptedRepository(t: TestContext): string {
  const repo = newRepository(t);
  const report = path.join(repo, "first-report");
  const capture = path.join(repo, "first.json");

  for (const args of [
    ["capture", "--cwd", repo, "--base", "main", "--out", capture],
    ["report", "--capture", capture, "--out", report, "--agent", "none"],
    ["accept", "--report", report, "--cwd", repo],
  ]) {
    const result = behaviorproof(repo, args, { PR_BODY: "" });
    assert.equal(result.status, 0, result.stderr);
  }

  git(repo, "add", ".behaviorproof/catalogue.json");
  git(repo, "commit", "-q", "-m", "Accept the catalogue");
  git(repo, "checkout", "-q", "-b", "change");
  commitChange(repo);

  return repo;
}

function recordFor(repo: string, name: string, env: Record<string, string>) {
  const capture = path.join(repo, `${name}.json`);
  const out = path.join(repo, name);

  const captured = behaviorproof(
    repo,
    ["capture", "--cwd", repo, "--base", "main", "--out", capture],
    env,
  );

  assert.equal(captured.status, 0, captured.stderr);

  const reported = behaviorproof(
    repo,
    ["report", "--capture", capture, "--out", out, "--agent", "none"],
    env,
  );

  assert.equal(reported.status, 0, reported.stderr);

  // SAFETY: report.json is the BehaviourReport the report command just wrote.
  const json = JSON.parse(
    readFileSync(path.join(out, "report.json"), "utf8"),
  ) as BehaviourReport;

  return { md: readFileSync(path.join(out, "report.md"), "utf8"), json };
}

const NO_DESCRIPTION_LINE =
  "No pull request description was given, so nothing was checked against one. To check the changes against a description, run capture with `--pr-body-file <file>`.";

test("with no description given, the record calls nothing undeclared and says so once", (t) => {
  const repo = acceptedRepository(t);
  const { md, json } = recordFor(repo, "local", {});

  assert.match(md, /^\*\*Behaviour changed\.\*\* · advisory$/m);
  assert.ok(md.includes(`\n${NO_DESCRIPTION_LINE}\n`), md);
  assert.equal(md.split(NO_DESCRIPTION_LINE).length, 2, md);
  assert.doesNotMatch(md, /No behaviour changes are declared/);
  assert.doesNotMatch(md, /couldn't match these changes to the PR description/);
  assert.doesNotMatch(md, /undeclared/i);
  assert.doesNotMatch(md, /does not say so/);
  assert.doesNotMatch(md, /behaviorproof-hard-failure/);
  assert.equal(json.hardFailure, false, json.hardFailureReasons.join("\n"));
});

test("with no description given, a changed test file that yields no tests is not called undeclared", () => {
  const { capture } = coverageCase({});

  const unread = {
    ...capture,
    prBody: "",
    head: {
      ...capture.head,
      unparsed: [
        {
          path: "e2e/admin.spec.ts",
          line: 1,
          reason: "no test found",
          changed: true as const,
        },
      ],
    },
  };

  assert.equal(unreadFileFailures(unread).length, 1);
  assert.deepEqual(unreadFileFailures({ ...unread, noDescription: true }), []);
});

// The capture of a run given an empty description, beside one of `env` and
// `extra` flags, both of the committed change.
function capturePair(
  repo: string,
  env: Record<string, string>,
  extra: string[] = [],
) {
  const read = (
    name: string,
    runEnv: Record<string, string>,
    flags: string[],
  ) => {
    const out = path.join(repo, `${name}.json`);

    const result = behaviorproof(
      repo,
      ["capture", "--cwd", repo, "--base", "main", "--out", out, ...flags],
      runEnv,
    );

    assert.equal(result.status, 0, result.stderr);

    return readFileSync(out, "utf8");
  };

  return {
    empty: read("empty", { PR_BODY: "" }, []),
    run: read("run", env, extra),
  };
}

test("a --pr-body-file given empty, with no PR_BODY, is an empty description, not none", (t) => {
  const repo = acceptedRepository(t);
  const { empty, run } = capturePair(repo, {}, ["--pr-body-file", ""]);

  assert.equal(run, empty);
});

test("in CI, a run with no description is an empty description, as before", (t) => {
  const repo = acceptedRepository(t);

  for (const env of [
    { CI: "true" },
    { CI: "1" },
    { GITHUB_ACTIONS: "true" },
    { CI: "false", GITHUB_ACTIONS: "true" },
  ]) {
    const { empty, run } = capturePair(repo, env);

    assert.equal(run, empty, JSON.stringify(env));
  }

  // CI set empty, "false" or "0" is a local run, which has no description.
  for (const env of [{ CI: "" }, { CI: "false" }, { CI: "0" }]) {
    const { run } = capturePair(repo, env);

    assert.match(run, /"noDescription": true/, JSON.stringify(env));
  }
});

test("an empty description that was given is still held to its declarations", (t) => {
  const repo = acceptedRepository(t);
  const bodyFile = path.join(repo, "empty-body.md");
  writeFileSync(bodyFile, "");

  for (const env of [{ PR_BODY: "" }, {}]) {
    const name = "PR_BODY" in env ? "env" : "file";
    const capture = path.join(repo, `${name}.json`);
    const out = path.join(repo, name);

    const captured = behaviorproof(
      repo,
      [
        "capture",
        "--cwd",
        repo,
        "--base",
        "main",
        "--out",
        capture,
        ...("PR_BODY" in env ? [] : ["--pr-body-file", bodyFile]),
      ],
      env,
    );

    assert.equal(captured.status, 0, captured.stderr);

    const reported = behaviorproof(repo, [
      "report",
      "--capture",
      capture,
      "--out",
      out,
      "--agent",
      "none",
    ]);

    assert.equal(reported.status, 0, reported.stderr);
    const md = readFileSync(path.join(out, "report.md"), "utf8");

    assert.match(md, /Behaviour changed: No behaviour changes are declared/);
    assert.match(md, /couldn't match these changes to the PR description/);
    assert.match(md, /\*\*undeclared\*\*/);
    assert.match(md, /<!-- behaviorproof-hard-failure -->/);
    assert.ok(!md.includes(NO_DESCRIPTION_LINE), name);
  }
});

// The capture of the committed change, given no description, reported in
// `mode`: the record, report.json and exit code, with no folder names.
function reportIn(
  repo: string,
  name: string,
  env: Record<string, string>,
  mode: "advisory" | "blocking",
) {
  const capture = path.join(repo, `${name}.json`);
  const out = path.join(repo, `${name}-${mode}`);

  const captured = behaviorproof(
    repo,
    ["capture", "--cwd", repo, "--base", "main", "--out", capture],
    env,
  );

  assert.equal(captured.status, 0, captured.stderr);

  const reported = behaviorproof(repo, [
    "report",
    "--capture",
    capture,
    "--out",
    out,
    "--agent",
    "none",
    "--enforcement",
    mode,
  ]);

  return {
    status: reported.status,
    md: readFileSync(path.join(out, "report.md"), "utf8"),
    json: readFileSync(path.join(out, "report.json"), "utf8"),
  };
}

test("in blocking mode, no description reads exactly as an empty description", (t) => {
  const repo = acceptedRepository(t);
  const none = reportIn(repo, "none", {}, "blocking");
  const empty = reportIn(repo, "empty", { PR_BODY: "" }, "blocking");

  assert.equal(none.md, empty.md);
  assert.equal(none.json, empty.json);
  assert.equal(none.status, empty.status);
  assert.equal(none.status, 1);
  assert.match(none.md, /<!-- behaviorproof-hard-failure -->/);
  assert.ok(!none.md.includes(NO_DESCRIPTION_LINE));
});

test("in advisory mode, no description still reads as a local run with none", (t) => {
  const repo = acceptedRepository(t);
  const none = reportIn(repo, "none", {}, "advisory");

  assert.equal(none.status, 0);
  assert.match(none.md, /^\*\*Behaviour changed\.\*\* · advisory$/m);
  assert.ok(none.md.includes(`\n${NO_DESCRIPTION_LINE}\n`), none.md);
  assert.doesNotMatch(none.md, /behaviorproof-hard-failure/);
  assert.match(none.json, /"noDescription": true/);
});

const RECORDING_INCOMPLETE =
  "The recording of the test run is incomplete because a test's browser page could not be recorded to the end of the test. BehaviorProof can't say which tests run the changed lines in these files. Run the Playwright tests again to record them all.";

// Changed app code no link names, and a recording that does not run it.
// With an accepted catalogue and no changed test, the record is the short
// one; without one, the caution makes it the full record.
function unlinkedCase(
  complete: boolean,
  accepted = false,
  omitted: CoverageOmission[] = ["browser-incomplete"],
) {
  const scenario = coverageCase({ accepted });
  const { report } = scenario;

  report.code = {
    ...report.code!,
    reachUnknown: true,
    unmapped: ["app.js"],
    behaviours: [],
  };

  const file = {
    ...scenario.file,
    complete,
    tests: [],
    omitted: complete ? [] : omitted.map((reason) => ({ reason, count: 1 })),
  };

  const view = coverageView({
    ...scenario,
    coverage: readCoverageFile(
      Buffer.from(JSON.stringify(file)),
      COVERAGE_HEAD,
    ),
    changed: new Map([["app.js", { lines: [[6, 6]], deletionOnly: false }]]),
    workflow: "CI",
    artifact: "coverage",
  });

  return { report, view, codeChanges: scenario.capture.codeChanges };
}

test("an incomplete recording says so and what to do, not how to link app code", () => {
  const { report, view } = unlinkedCase(false);
  const md = renderReport(report, { coverage: view });

  assert.ok(md.includes(`- ${RECORDING_INCOMPLETE}\n`), md);
  assert.doesNotMatch(md, /can't yet link app code/);
});

test("with no recording at all, the advice to link app code stays", () => {
  const { report } = unlinkedCase(false);
  const md = renderReport(report);

  assert.match(
    md,
    /BehaviorProof can't yet link app code to the tests that cover it in this repository\./,
  );
  assert.doesNotMatch(md, /recording of the test run is incomplete/);
});

test("the short record of an incomplete recording says so too, not how to link app code", () => {
  const { report, view, codeChanges } = unlinkedCase(false, true);
  const md = renderReport(report, { coverage: view, codeChanges });

  assert.equal(
    md,
    `<!-- behaviorproof-report -->\nProduction code changed; no E2E proof changed. \`app.js\`.\nThe recording of the test run is incomplete because a test's browser page could not be recorded to the end of the test. BehaviorProof can't say which tests run the changed lines in \`app.js\`. Run the Playwright tests again to record them all.\n`,
  );
});

const RERUN = "Run the Playwright tests again to record them all.";

test("an incomplete recording a second run can complete says to run the tests again", () => {
  for (const reason of [
    "browser-incomplete",
    "execution-missing",
    "server-unavailable",
  ] as const) {
    const { report, view } = unlinkedCase(false, false, [reason]);
    const md = renderReport(report, { coverage: view });

    assert.ok(md.includes(`in these files. ${RERUN}\n`), md);
  }
});

test("a recording too big to record in full gives its reason and no advice to run again", () => {
  for (const reason of [
    "tests-cap",
    "files-cap",
    "lines-cap",
    "byte-budget",
  ] as const) {
    const { report, view } = unlinkedCase(false, false, [reason]);
    const md = renderReport(report, { coverage: view });

    assert.ok(
      md.includes(
        "- The recording of the test run is incomplete because the run was too big to record in full. BehaviorProof can't say which tests run the changed lines in these files.\n",
      ),
      md,
    );
    assert.ok(!md.includes(RERUN), reason);
  }
});

test("recorded code that cannot be traced to this commit gives its reason and no advice to run again", () => {
  for (const reason of [
    "no-source-map",
    "not-classified",
    "not-in-head",
  ] as const) {
    // A reason a run can clear beside it does not bring the advice back.
    const { report, view } = unlinkedCase(false, false, [
      reason,
      "browser-incomplete",
    ]);

    const md = renderReport(report, { coverage: view });

    assert.match(md, /some recorded code could not be traced back/);
    assert.ok(
      md.includes(
        "BehaviorProof can't say which tests run the changed lines in these files.\n",
      ),
      md,
    );
    assert.ok(!md.includes(RERUN), reason);
  }
});

test("a recording that could not be read keeps the advice to link app code, full or short", () => {
  for (const accepted of [false, true]) {
    const scenario = coverageCase({ accepted });
    const { report, codeChanges } = unlinkedCase(false, accepted);

    const view = coverageView({
      ...scenario,
      report,
      coverage: { readable: false, reason: "the recording was not found" },
      changed: new Map([["app.js", { lines: [[6, 6]], deletionOnly: false }]]),
      workflow: "CI",
      artifact: "coverage",
    });

    const md = renderReport(report, { coverage: view, codeChanges });

    assert.match(md, /can't yet link app code/);
    assert.doesNotMatch(md, /recording of the test run is incomplete/);
  }
});
