// behaviorproof-local
// Check the PR contract through a plain Node CLI.
import { spawnSync } from "node:child_process";

const errors: string[] = [];

const required =
  "Why|What changed|Reviewer view|Proof|Behaviour changes|Not asked for|Review guide|Verification summary".split(
    "|",
  );

// Copied from commitlint.config.ts, including its release type.
const types =
  "feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert|release";

const allowedBranches = [
  {
    pattern: /^factory\/[A-Za-z0-9]+([.-][A-Za-z0-9]+)*$/,
    reason: "factory.sh names each step's branch factory/<step-id>",
  },
];

function git(...args: string[]) {
  const result = spawnSync("git", args, { encoding: "utf8" });

  if (result.status !== 0) {
    errors.push(`git failed: ${result.stderr || result.error?.message}`);
  }

  return result.status === 0 ? result.stdout.trim() : "";
}

const headInput = process.env.PR_HEAD_SHA ?? "";
const baseInput = process.env.PR_BASE_SHA ?? "";

if (process.env.GITHUB_ACTIONS === "true") {
  for (const [name, value] of [
    ["PR_HEAD_SHA", headInput],
    ["PR_BASE_SHA", baseInput],
  ]) {
    if (!/^[a-f0-9]{40}$/i.test(value ?? ""))
      errors.push(`${name} must be a full 40-character SHA in GitHub Actions.`);
  }
}

const head = headInput || git("rev-parse", "HEAD");
const base = baseInput || "origin/main";
let body = process.env.PR_BODY ?? "";

body = body.replace(/<!--[^]*?-->/g, "").replace(/<!--[^]*$/, "");

const sections: { name: string; content: string }[] = [];
let current: { name: string; content: string } | undefined;

for (const line of body.split(/\r?\n/)) {
  const heading = /^(#{1,2})\s+(.+?)\s*$/.exec(line);

  if (heading) {
    current = {
      name: heading[1] === "##" ? (heading[2] ?? "") : "",
      content: "",
    };
    sections.push(current);
  } else if (current) {
    current.content += `${line}\n`;
  }
}

let last = -1;

for (const name of required) {
  const index = sections.findIndex((section) => section.name === name);

  if (index < 0) {
    errors.push(`Missing section "## ${name}".`);
    continue;
  }

  if (index < last)
    errors.push(
      `Section "## ${name}" is out of order. Expected: ${required.join(", ")}.`,
    );
  last = Math.max(last, index);
  const content = sections[index]?.content ?? "";

  const lines = content
    .split("\n")
    .flatMap((line) => (line.trim() ? [line.trim()] : []));

  const placeholder = /^[-*+](?:\s*|\s+\[[ xX]?\]\s*|\s+[^:]+:\s*)$/;

  if (lines.every((line) => placeholder.test(line))) {
    errors.push(`Section "## ${name}" is empty.`);
  }
}

const verification =
  sections.find((section) => section.name === "Verification summary")
    ?.content ?? "";

function valueFor(label: string) {
  const lines = verification
    .split("\n")
    .filter((line) => line.trimStart().startsWith(`- ${label}:`));

  if (lines.length !== 1) {
    errors.push(
      `Expected exactly one - ${label}: line in ## Verification summary; found ${lines.length}.`,
    );

    return undefined;
  }

  return lines[0]?.trim().slice(`- ${label}:`.length).trim();
}

const declaredHead = valueFor("Head commit");

if (declaredHead !== undefined) {
  const match = /^(?:([a-f0-9]{7,40})|`([a-f0-9]{7,40})`)$/i.exec(declaredHead);
  const sha = match?.[1] ?? match?.[2];

  if (!sha) errors.push("Malformed - Head commit: use 7 to 40 hex characters.");
  else if (!head.toLowerCase().startsWith(sha.toLowerCase())) {
    errors.push(
      `Head commit ${sha} is stale; PR head is ${head}. Re-check the body against the new head, then update the line.`,
    );
  }
}

const conflict = valueFor("PRD conflict");

if (conflict !== undefined && conflict !== "None") {
  const paths = conflict.split(",").map((value) => {
    const match = /^(?:([^`]+)|`([^`]+)`)$/.exec(value.trim());

    return match?.[1] ?? match?.[2] ?? "";
  });

  const prdPath = /^docs\/prd\/[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*\.md$/;

  if (paths.some((file) => !prdPath.test(file))) {
    errors.push(
      "Malformed - PRD conflict: use None or docs/prd/<name>.md paths.",
    );
  } else {
    const files = git(
      "diff",
      "--name-only",
      "--no-renames",
      `${base}...${head}`,
    );

    const changed = new Set(files.split("\n"));

    for (const file of paths) {
      if (!changed.has(file))
        errors.push(
          `PRD conflict names ${file}, which this PR does not change. A conflict needs the PRD change in the same PR.`,
        );
    }
  }
}

const title = new RegExp(`^(${types})(\\([^()\\n]+\\))?!?: \\S`);

if (!title.test((process.env.PR_TITLE ?? "").trim())) {
  errors.push("PR title must use Conventional Commits.");
}

const branch = process.env.PR_HEAD_REF ?? "";
const segment = "[a-z0-9]+([.-][a-z0-9]+)*";

const branchPattern = new RegExp(
  `^(revert-\\d+-)?(${types})/${segment}(/${segment})*$`,
);

const allowed = allowedBranches.some(({ pattern }) => pattern.test(branch));

if (branch && !branchPattern.test(branch) && !allowed) {
  errors.push(`PR branch ${branch} is not a permitted branch name.`);
}

for (const error of errors) console.error(`pr:check: ${error}`);

if (errors.length === 0) console.log("pr:check: PR quality passes.");

process.exitCode = errors.length ? 1 : 0;
