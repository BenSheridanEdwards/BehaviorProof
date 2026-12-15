// behaviorproof-local
// Every user-visible change adds an Unreleased line or gives a PR body reason.
import { git, mergeBaseWith, show } from "./git.js";

// These shipped code paths are in package.json files; dist/ is rebuilt from src/.
const userVisiblePaths = ["src/", "bin/", "capture/", "action.yml"];
const base = process.argv[2] ?? "origin/main";

function fail(message: string): never {
  console.error(`changelog:check: ${message}`);
  process.exit(1);
}

function mergeBase(): string {
  return (
    mergeBaseWith(base) ??
    fail(`cannot find the merge base with ${base}. Fetch full history.`)
  );
}

function readChangelog(ref: string): string {
  return show(ref, "CHANGELOG.md") ?? "";
}

function unreleased(content: string): Set<string> | undefined {
  const lines = content.split(/\r?\n/).map((line) => line.trim());
  const heading = lines.indexOf("## Unreleased");

  if (heading < 0) return undefined;

  const bullets = new Set<string>();

  for (const line of lines.slice(heading + 1)) {
    if (line.startsWith("## ")) break;

    if (line.startsWith("- ")) bullets.add(line);
  }

  return bullets;
}

const merge = mergeBase();

const files = git("diff", "--name-only", merge, "HEAD")
  .trim()
  .split("\n")
  .filter((file) =>
    userVisiblePaths.some((prefix) =>
      prefix.endsWith("/") ? file.startsWith(prefix) : file === prefix,
    ),
  );

if (files.length === 0) {
  console.log("changelog:check: no user-visible files changed.");
  process.exit(0);
}

const headLines = unreleased(readChangelog("HEAD"));

if (!headLines) fail("add a ## Unreleased heading to CHANGELOG.md.");

const baseLines = unreleased(readChangelog(merge)) ?? new Set<string>();
const added = [...headLines].filter((line) => !baseLines.has(line));

if (added.length > 0) {
  console.log(
    `changelog:check: ${files.length} user-visible files changed, ${added.length} new Unreleased lines.`,
  );
  process.exit(0);
}

const body = (process.env.PR_BODY ?? "").replace(/<!--[\s\S]*?-->/g, "");

const reason = /^\s*(?:- )?No changelog line:[^\S\r\n]*(\S.*)$/im.exec(
  body,
)?.[1];

if (reason) {
  console.log(
    `changelog:check: no new Unreleased line; the PR body gives the reason: ${reason}`,
  );
  process.exit(0);
}

for (const file of files.slice(0, 10))
  console.error(`changelog:check: ${file}`);

if (files.length > 10)
  console.error(`changelog:check: and ${files.length - 10} more`);

fail(
  "add a line under ## Unreleased in CHANGELOG.md, or add No changelog line: <reason> to the PR body and push again.",
);
