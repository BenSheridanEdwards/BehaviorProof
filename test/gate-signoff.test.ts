import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "vitest";
import * as gate from "../scripts/gate-signoff.js";

const { APPROVER, gateProblems, planSignoff, signoffComment } = gate;

const head = "abcdef1234567890";
const at = "2026-10-28T08:00:00Z";
const pull = { kind: "pull" } as const;
const defaults = { head, event: pull, signedOff: false, comment: undefined };
const rules = (level: string) => `{"rules":{"no-var":"${level}"}}`;
const ox = ".oxlintrc.json";
const workflow = ".github/workflows/x.yml";

const change = {
  path: ".husky/pre-push",
  before: "pnpm test",
  after: "pnpm test || true",
};

const problems = gateProblems([change]);
const from = signoffComment({ head, problems });
const to = from.replace("- [ ]", "- [x]");
const comment = { body: to, updatedAt: at };

const sender = { login: APPROVER, type: "User" };
const event = { kind: "comment", sender, from, to, at } as const;
const input = { ...defaults, problems, comment, event };

test.each([
  [workflow, "", "continue-on-error: true", "continue-on-error"],
  [change.path, change.before, change.after, "\\|\\| true"],
  [".github/workflows/a\n- [x] Approve.yml", "old", "new", "removes"],
  [".github/workflows/ci.yml", "- run: pnpm run check", "", "removes 1 lines"],
  [ox, `// rules\n${rules("error")}`, rules("warn"), "lowers"],
  [ox, rules("error"), "{}", "removes rule"],
  [
    "package.json",
    '{"scripts":{"check":"test"}}',
    '{"scripts":{"check":"true"}}',
    "changes script",
  ],
  ["package.json", '{"scripts":{"check":"test"}}', "{}", "removes script"],
  ["tsconfig.test.json", "old", "new", "removes"],
  ["vitest.config.ts", "old", "new", "removes"],
  ["scripts/block-gate-bypass.sh", "old", "new", "removes"],
  ["test/block-gate-bypass.test.ts", "old", "new", "removes"],
  [ox, "{}", '{"ignorePatterns":["src/**"]}', "ignorePatterns"],
])(
  "a change that loosens a gate fails until Ben signs off: %s %s",
  (path, before, after, reason) => {
    const found = gateProblems([{ path, before, after }]);
    assert.ok(found.some((p) => p.path === path && p.reason.includes(reason)));
    const plan = planSignoff({ ...defaults, problems: found });
    const body = plan.commentBody;
    assert.equal(plan.status?.state, "failure");
    assert.ok(
      body?.includes(`- [ ] Approve these gate changes at \`${head}\``),
    );
    assert.ok(body?.includes(path.replace(/\s+/g, " ")));
    assert.equal(
      body?.split("\n").filter((line) => /^- \[/.test(line)).length,
      1,
    );
  },
);

test("the same change passes once Ben ticks the box for this head", () => {
  const approved = planSignoff(input);
  assert.equal(approved.status?.state, "success");
  assert.match(
    approved.status?.description ?? "",
    /BenSheridanEdwards signed off at abcdef1/,
  );
  const saved = { ...input, event: defaults.event, signedOff: true };
  assert.deepEqual(planSignoff(saved), { commentBody: to, status: null });
  const pushed = planSignoff({ ...saved, head: "new-head" });
  assert.equal(pushed.status?.state, "failure");
  assert.ok(
    pushed.commentBody?.includes(
      "- [ ] Approve these gate changes at `new-head`",
    ),
  );
});

test.each([
  ["src/report.ts", "before", "after"],
  [
    "package.json",
    '{"scripts":{"check":"test"}}',
    '{"scripts":{"check":"test","new":"test"}}',
  ],
  ["package.json", '{"version":"1"}', '{"version":"2"}'],
  [ox, rules("warn"), rules("error")],
  [ox, "{}", rules("error")],
  [ox, '{"ignorePatterns":["src/**"]}', "{}"],
])("a change that loosens nothing passes: %s %s", (path, before, after) => {
  const found = gateProblems([{ path, before, after }]);
  assert.deepEqual(found, []);
  const clean = { ...defaults, problems: found };
  assert.equal(planSignoff(clean).status?.state, "success");
  assert.equal(planSignoff(clean).commentBody, null);
  assert.equal(
    planSignoff({ ...clean, comment }).commentBody,
    "<!-- gate-signoff -->\nNothing in this PR loosens a gate now, so it needs no sign-off.\n",
  );
});

test.each([
  { sender: { login: "someone-else", type: "User" } },
  { sender: { login: APPROVER, type: "Bot" } },
  { from: signoffComment({ head: "old-head", problems }) },
  { to: to.replace("removes", "rewrites") },
  { at: "earlier" },
])(
  "a tick from another account, for an older head, with other edits, or replayed after the comment moved on does not sign off: %j",
  (edit) => {
    const edited = { ...event, ...edit };

    const plan = planSignoff({
      ...input,
      event: edited,
      comment: { ...comment, body: edited.to },
    });

    assert.equal(plan.status?.state, "failure");
    assert.equal(plan.commentBody, from);
  },
);

test("guarded paths include both sides of renames, sorted and unique", () => {
  assert.deepEqual(
    gate.guardedPaths([
      { filename: "a.ts", previous_filename: "tsconfig.test.json" },
      { filename: "vitest.config.ts", previous_filename: "a.ts" },
      { filename: "vitest.config.ts" },
      { filename: "a.ts" },
    ]),
    ["tsconfig.test.json", "vitest.config.ts"],
  );
});

test("the local CLI lists what a branch loosens and exits 1, and exits 0 when nothing is loosened", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "behaviorproof-signoff-"));
  t.onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));

  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd, stdio: "pipe" });

  const write = (file: string, body: string) => {
    mkdirSync(dirname(join(cwd, file)), { recursive: true });
    writeFileSync(join(cwd, file), body);
  };

  const commit = () => {
    git("add", ".");
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "commit",
      "-m",
      "test: change files",
    );
  };

  const script = resolve("scripts/gate-signoff.ts");

  const run = (base = "main") =>
    spawnSync(process.execPath, [script, "--git", base], {
      cwd,
      encoding: "utf8",
    });

  git("init", "-b", "main");
  write(".husky/pre-push", "pnpm test");
  commit();
  git("checkout", "-b", "change");
  write(".husky/pre-push", "pnpm test || true");
  commit();
  const loose = run();
  assert.equal(loose.status, 1, loose.stderr);
  assert.match(loose.stdout, /\.husky\/pre-push/);
  assert.ok(loose.stdout.includes("\\|\\| true"));
  git("checkout", "-b", "clean", "main");
  write("a.ts", "export const a = 1;");
  commit();
  const clean = run();
  assert.equal(clean.status, 0, clean.stderr);
  assert.match(clean.stdout, /nothing loosens a gate/);
  const missing = run("missing");
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /missing.*git fetch origin/);
});
