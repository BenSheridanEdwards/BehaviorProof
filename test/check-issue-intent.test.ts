// behaviorproof-local
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "vitest";

const script = path.resolve("scripts/check-issue-intent.ts");
const prd = "docs/prd/approval-binding.md";
const adr = ".agents/adr/0003-approval-bound-to-sha-and-digest.md";

const body = (
  intent = "Check issue intent",
  goal = "Trust intent",
  conflicts = "None",
) =>
  `### Intent\n\n${intent}\n\n### North-star goal\n\n${goal}\n\n### Conflicts\n\n${conflicts}`;

function runner(t: TestContext) {
  const cwd = fs.mkdtempSync(path.join(tmpdir(), "issue-intent-"));
  t.onTestFinished(() => fs.rmSync(cwd, { recursive: true, force: true }));

  for (const file of [prd, adr]) {
    fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    fs.writeFileSync(path.join(cwd, file), "Exists\n");
  }

  return (text: string | undefined) => {
    const env = { ...process.env };
    delete env.ISSUE_BODY;

    if (text !== undefined) env.ISSUE_BODY = text;

    const result = spawnSync(process.execPath, [script], {
      cwd,
      env,
      encoding: "utf8",
    });

    assert.equal(result.status, 0, result.stderr);

    // SAFETY: The child runs this repository's script; the tests assert its JSON contract.
    return JSON.parse(result.stdout) as {
      label: string;
      comment: string | null;
    };
  };
}

test("an issue with an empty intent is labelled needs-spec", (t) => {
  const run = runner(t);

  for (const text of [
    body("_No response_"),
    body("  "),
    body().replace(/### Intent[^]*?(?=### North)/, ""),
    undefined,
    body("<!-- hidden -->"),
    body("\n# Other\nNot intent"),
  ]) {
    const result = run(text);
    assert.equal(result.label, "add");
    assert.match(result.comment ?? "", /Intent/);
  }

  for (const text of [body("Intent", ""), body("Intent", "Goal", "")]) {
    const result = run(text);
    assert.equal(result.label, "add");
    assert.match(result.comment ?? "", /North-star goal|Conflicts/);
  }
});

test("an issue that names a PRD conflict with no PRD diff is labelled needs-spec and needs the maintainer's sign-off", (t) => {
  const result = runner(t)(body("Intent", "Goal", prd));
  assert.equal(result.label, "add");
  assert.match(result.comment ?? "", /^<!-- issue-intent -->/);
  assert.match(result.comment ?? "", /PRD diff is missing/);
  assert.match(result.comment ?? "", /needs the maintainer's sign-off/);
});

test("a complete issue has the needs-spec label removed", (t) => {
  const run = runner(t);

  for (const text of [
    body(),
    body().replaceAll("### ", "## "),
    body().replace("Intent", "intent"),
    body("Intent", "Goal", "nOnE"),
  ]) {
    assert.deepEqual(run(text), { label: "remove", comment: null });
  }

  for (const diff of ["pull/1", "compare/main...change"]) {
    const result = run(
      body(
        "Intent",
        "Goal",
        `${prd} https://github.com/BenSheridanEdwards/BehaviorProof/${diff}`,
      ),
    );

    assert.equal(result.label, "remove");
    assert.match(result.comment ?? "", /needs the maintainer's sign-off/);
  }
});

test("an issue whose conflict cannot be checked is labelled needs-spec", (t) => {
  const run = runner(t);

  for (const conflicts of ["maybe the approval PRD", "docs/prd/missing.md"]) {
    const result = run(body("Intent", "Goal", conflicts));
    assert.equal(result.label, "add");

    if (conflicts.includes("missing"))
      assert.ok(result.comment?.includes(conflicts));
  }

  assert.deepEqual(run(body("Intent", "Goal", adr)), {
    label: "remove",
    comment: null,
  });
});
