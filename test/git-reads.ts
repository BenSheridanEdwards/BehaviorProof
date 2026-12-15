import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// Observe Git's commands and the objects asked for by show or batch info.
// A script on PATH copies batch stdin; capture has no test hook.
export function gitReads(run: () => void) {
  const realGit = execFileSync("/bin/sh", ["-c", "command -v git"], {
    encoding: "utf8",
  }).trim();

  const dir = mkdtempSync(path.join(tmpdir(), "behaviorproof-git-reads-"));
  const trace = path.join(dir, "git.log");
  const copy = path.join(dir, "stdin.log");
  const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
  const previousPath = process.env.PATH;
  const previousTrace = process.env.GIT_TRACE;

  try {
    writeFileSync(trace, "");
    writeFileSync(copy, "");
    writeFileSync(
      path.join(dir, "git"),
      `#!/bin/sh
if [ "$1" = cat-file ] && [ "$2" = --batch-command ]; then
  tee -a ${quote(copy)} | ${quote(realGit)} "$@"
  exit $?
fi
exec ${quote(realGit)} "$@"
`,
      { mode: 0o755 },
    );
    process.env.PATH = `${dir}${path.delimiter}${previousPath ?? ""}`;
    process.env.GIT_TRACE = trace;
    run();

    const ran = readFileSync(trace, "utf8")
      .split("\n")
      .flatMap((line) => {
        const ran = /trace: (?:built-in|exec): (git .*)$/.exec(line);

        return ran ? [ran[1]!] : [];
      });

    const asked = ran.flatMap((line) => {
      const shown = /^git show ([^:\s]+:\S+)$/.exec(line);

      return shown ? [shown[1]!] : [];
    });

    asked.push(
      ...readFileSync(copy, "utf8")
        .split("\n")
        .filter((line) => line.startsWith("info "))
        .map((line) => line.slice(5)),
    );

    return { ran, asked };
  } finally {
    if (previousPath === undefined) delete process.env.PATH;
    else process.env.PATH = previousPath;

    if (previousTrace === undefined) delete process.env.GIT_TRACE;
    else process.env.GIT_TRACE = previousTrace;
    rmSync(dir, { recursive: true });
  }
}
