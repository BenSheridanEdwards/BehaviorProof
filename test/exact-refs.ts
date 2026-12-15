import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * A throwaway repository with two empty commits, for report runs that read
 * results from a run. Nothing changes between the refs, so the review a
 * changed test workflow requires never applies.
 */
export function unchangedRefs() {
  const repo = mkdtempSync(path.join(tmpdir(), "behaviorproof-refs-"));

  const git = (args: string[]) =>
    execFileSync("git", args, {
      cwd: repo,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "t",
        GIT_AUTHOR_EMAIL: "t@t",
        GIT_COMMITTER_NAME: "t",
        GIT_COMMITTER_EMAIL: "t@t",
      },
    }).trim();

  git(["init", "-q"]);
  git(["commit", "-q", "--allow-empty", "-m", "base"]);
  const base = git(["rev-parse", "HEAD"]);
  git(["commit", "-q", "--allow-empty", "-m", "head"]);
  const head = git(["rev-parse", "HEAD"]);

  return {
    repo,
    args: ["--repository", repo, "--base", base, "--head", head],
  };
}
