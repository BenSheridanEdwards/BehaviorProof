import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "vitest";

const script = resolve("scripts/check-signoff.ts");

for (const kind of [
  "signed",
  "missing",
  "wrong email",
  "bot",
  "human-opened PR with bot email",
  "Bot-opened PR",
  "bot name with ordinary email",
  "merge",
  "rebase",
]) {
  test(`sign-off checks ${kind} commits`, (t) => {
    const cwd = mkdtempSync(join(tmpdir(), "behaviorproof-signoff-"));
    t.onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));

    const git = (...args: string[]) =>
      execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

    git("init", "-b", "main");

    git("config", "user.name", "Test Author");

    git("config", "user.email", "author@example.com");

    git("commit", "--allow-empty", "-m", "base");

    const base = git("rev-parse", "HEAD");

    git("checkout", "-b", "topic");

    if (kind === "bot" || kind === "bot name with ordinary email")
      git("config", "user.name", "helper[bot]");

    if (kind === "bot" || kind === "human-opened PR with bot email")
      git("config", "user.email", "123+helper[bot]@users.noreply.github.com");

    const message =
      kind === "wrong email"
        ? "change\n\nSigned-off-by: Test Author <other@example.com>"
        : "change";

    git(
      "commit",
      "--allow-empty",
      "-m",
      message,
      ...(kind === "signed" || kind === "rebase" ? ["-s"] : []),
    );

    if (kind === "merge" || kind === "rebase") {
      git("checkout", "main");

      git("commit", "--allow-empty", "-s", "-m", "move main");

      git("checkout", "topic");

      if (kind === "rebase") {
        git("rebase", "--keep-empty", "main");

        assert.match(
          git("log", "-1", "--format=%B"),
          /Signed-off-by: Test Author <author@example.com>/,
        );
      } else {
        git("reset", "--hard", base);

        git("merge", "--no-ff", "main", "-m", "merge main");
      }
    }

    const result = spawnSync(
      process.execPath,
      [
        "--import",
        resolve("node_modules/tsx/dist/loader.mjs"),
        script,
        base,
        "HEAD",
      ],
      {
        cwd,
        env: {
          ...process.env,
          PR_USER_TYPE:
            kind === "Bot-opened PR"
              ? "Bot"
              : kind === "human-opened PR with bot email"
                ? "User"
                : undefined,
        },
        encoding: "utf8",
      },
    );

    const fails =
      kind === "human-opened PR with bot email" ||
      kind === "bot" ||
      kind === "missing" ||
      kind === "wrong email" ||
      kind === "bot name with ordinary email";

    assert.equal(result.status, fails ? 1 : 0, result.stderr);

    if (fails) {
      assert.match(result.stderr, /change/);

      assert.match(result.stderr, /git commit --amend -s/);

      assert.match(result.stderr, /git rebase --signoff origin\/main/);

      assert.match(result.stderr, /git push --force-with-lease/);
    }
  });
}
