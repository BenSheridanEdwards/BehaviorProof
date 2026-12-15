import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, test } from "vitest";

const hook = path.resolve("scripts/block-gate-bypass.sh");
const hookArg = "${CLAUDE_PROJECT_DIR}/scripts/block-gate-bypass.sh";

// Pipes stdin into the hook and resolves with its exit status and stderr.
function runHookRaw(
  shell: string,
  input: string,
): Promise<{ status: number | null; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(shell, [hook]);
    let stderr = "";
    child.stdout.resume();
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stderr }));
    child.stdin.end(input);
  });
}

// Pipes a Bash command into the hook as Claude Code's PreToolUse JSON.
function runHook(
  shell: string,
  command: string,
  description = "Run a git command",
): Promise<{ status: number | null; stderr: string }> {
  return runHookRaw(
    shell,
    JSON.stringify({
      session_id: "test-session",
      transcript_path: "/tmp/transcript.jsonl",
      cwd: process.cwd(),
      hook_event_name: "PreToolUse",
      tool_name: "Bash",
      tool_input: { command, description },
    }),
  );
}

const blocked = [
  'git commit --no-verify -m "x"',
  "git push --no-verify",
  "git commit --no-veri -m x",
  "git push --no-ver''ify",
  "git push --no-\\verify",
  "git commit -n -m x",
  "git commit -nm x",
  "git commit -anm x",
  "git commit --amend -n",
  'git commit -m "x" -n',
  'git commit "-n" -m x',
  'git commit -m x "-n"',
  'git commit -m "$(git commit -n -m y)"',
  "git -C test commit -n -m x",
  "git commit\n-n -m x",
  "cd test && git commit -n -m x",
  // A fake -m inside another quoted string must not hide what follows it.
  "git push 'x -m ' --no-verify ' y'",
  "HUSKY=0 git commit -m x",
  "HUSKY=0 git push",
  'HUSKY="0" git push',
  "HUSKY='0' git push",
  "HUSKY=''0 git push",
  'HU""SKY=0 git push',
  "HUSKY=\\0 git push",
  "HUSKY=$(echo 0) git push",
  "HUSKY=${X:-0} git push",
  "HUSKY=`echo 0` git push",
  "export HUSKY=0; git push",
  "env HUSKY=0 git push",
  "git -c core.hooksPath=/dev/null commit -m x",
  "git -c core.hookspath=/dev/null push",
  "git -c core.hooks''Path=/dev/null push",
  "git --config-env core.hooksPath=EMPTY push",
  "git config core.hooksPath /dev/null",
  'git config "core.hooksPath" /dev/null',
  "git config core.hooks\\Path /dev/null",
  "git config --global core.hooksPath /tmp/none",
  "git config --unset core.hooksPath",
  "git config core.hooksPath .husky-off",
  "git config --get core.hooksPath && git config core.hooksPath /dev/null",
  "GIT_CONFIG_PARAMETERS=\"'core.hooksPath'='/dev/null'\" git push",
  "GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=/x git push",
  "git config alias.ci 'commit -n'",
  'git config --global alias.p "push --no-verify"',
  "git -c alias.ci='commit -n' ci -m x",
  "git config include.path /tmp/evil.gitconfig",
  "git config includeIf.gitdir:~/.path /tmp/evil.gitconfig",
  "git -c include.path=/tmp/evil.gitconfig commit -m x",
  "bash -c 'git push --no-verify'",
  'sh -c "git commit -n -m x"',
  "bash -c 'HUSKY=0 git push'",
];

const allowed = [
  "git status",
  'git commit -m "feat: add thing"',
  'git commit -m "docs: explain -n"',
  "git commit -m 'docs: explain -nm'",
  'git commit -m "docs: mention --no-verify and HUSKY=0"',
  'git commit --message="docs: -n flag"',
  "git commit -m \"$(cat <<'EOF'\nfix: y\n\nLonger body.\nEOF\n)\"",
  "git commit -mn",
  "git commit -uno -m x",
  "git commit --no-edit --amend",
  "git commit -F msg.txt",
  "git push",
  "git push -n",
  "git push origin HEAD",
  "git config --get core.hooksPath",
  "git config core.hooksPath",
  "git config core.hooksPath .husky",
  "git config core.hooksPath .husky/_",
  "git config --local core.hooksPath .husky/_ && git push",
  "git config --get alias.ci",
  "git config --get-regexp '^alias\\.'",
  "git config --list",
  "git config --get include.path",
  "git log --oneline -n 5",
  "HUSKY=1 git push",
];

// The description is free text from the agent. Only the command is matched.
const allowedWithBypassDescriptions: [string, string][] = [
  ["git config --get core.hooksPath", "Read core.hooksPath"],
  ['git commit -m "fix: y"', "Commit -n changes without --no-verify"],
  ["git push", "Push without HUSKY=0"],
  ["git status", "Check whether alias.ci or include.path is set"],
];

// Each case spawns a shell and node, so they run side by side.
for (const shell of ["sh", "bash"])
  describe.concurrent(`the hook under ${shell}`, () => {
    for (const command of blocked)
      test(`blocks ${JSON.stringify(command)} and says how to fix it`, async () => {
        const { status, stderr } = await runHook(shell, command);
        assert.equal(status, 2);
        assert.match(stderr, /Fix what the gate reports instead/);
        assert.match(stderr, /\.agents\/DEFINITION_OF_DONE\.md/);
      });

    for (const command of allowed)
      test(`allows ${JSON.stringify(command)}`, async () => {
        assert.deepEqual(await runHook(shell, command), {
          status: 0,
          stderr: "",
        });
      });

    for (const [command, description] of allowedWithBypassDescriptions)
      test(`allows ${JSON.stringify(command)} described as ${JSON.stringify(description)}`, async () => {
        assert.deepEqual(await runHook(shell, command, description), {
          status: 0,
          stderr: "",
        });
      });

    test("blocks a payload that is not JSON", async () => {
      assert.equal((await runHookRaw(shell, "not json")).status, 2);
    });
  });

// .claude/ stays out of the public tree, so this runs only where it exists.
test.skipIf(!existsSync(".claude/settings.json"))(
  ".claude/settings.json runs the hook for git, env, sh, and bash commands",
  () => {
    // SAFETY: The local Claude settings define the PreToolUse hooks checked below.
    const settings = JSON.parse(
      readFileSync(".claude/settings.json", "utf8"),
    ) as {
      hooks: {
        PreToolUse: {
          matcher: string;
          hooks: {
            if: string;
            type: string;
            command: string;
            args: string[];
          }[];
        }[];
      };
    };

    const hooks = settings.hooks.PreToolUse.filter(
      (entry) => entry.matcher === "Bash",
    ).flatMap((entry) => entry.hooks);

    assert.deepEqual(hooks.map((entry) => entry.if).sort(), [
      "Bash(bash *)",
      "Bash(env *)",
      "Bash(git *)",
      "Bash(sh *)",
    ]);

    for (const entry of hooks)
      assert.deepEqual(
        { type: entry.type, command: entry.command, args: entry.args },
        { type: "command", command: "sh", args: [hookArg] },
      );
  },
);
