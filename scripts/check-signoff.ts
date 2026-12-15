// behaviorproof-local
import { pathToFileURL } from "node:url";
import { git } from "./git.js";

export function checkSignoff(log: string): string[] {
  return log
    .split("\x1e")
    .filter((record) => record.trim().length > 0)
    .flatMap((record) => {
      const [sha, subject, name, email, trailers] = record
        .trimStart()
        .split("\x00");

      const expected = `signed-off-by: ${name} <${email}>`;

      const signed = trailers
        ?.split(/\r?\n/)
        .some(
          (line) =>
            line.slice(0, 14).toLowerCase() + line.slice(14) === expected,
        );

      return signed ? [] : [`${sha?.slice(0, 7)} ${subject}`];
    });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (process.env.PR_USER_TYPE === "Bot") process.exit(0);

  const base = process.argv[2] ?? "origin/main";

  const head = process.argv[3] ?? "HEAD";

  const log = git(
    "log",
    "--no-merges",
    "--format=%H%x00%s%x00%an%x00%ae%x00%(trailers:only,unfold)%x1e",
    `${base}..${head}`,
  );

  const bad = checkSignoff(log);

  if (bad.length) {
    console.error(
      `Missing matching Signed-off-by trailer:\n${bad.join("\n")}\nFor the last commit: git commit --amend -s\nFor all commits: git rebase --signoff origin/main then git push --force-with-lease`,
    );
    process.exitCode = 1;
  }
}
