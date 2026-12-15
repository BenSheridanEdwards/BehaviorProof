import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "vitest";
import { tempDir } from "./temp-dir.js";

const entry = {
  key: "checkout",
  feature: "Shop",
  given: "a cart",
  when: "paying",
  then: ["paid"],
  testIds: ["one"],
};

function repository(t: TestContext) {
  const cwd = tempDir(t, "history-");

  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8" });

  git("init");
  git("config", "user.name", "History Test");
  git("config", "user.email", "history@example.test");
  mkdirSync(path.join(cwd, ".behaviorproof"));

  const commit = (entries: (typeof entry)[], subject: string) => {
    writeFileSync(
      path.join(cwd, ".behaviorproof/catalogue.json"),
      JSON.stringify(entries),
    );
    git("add", ".behaviorproof/catalogue.json");
    git("commit", "-m", subject);

    return git("rev-parse", "--short=7", "HEAD").trim();
  };

  return { cwd, commit };
}

function history(cwd: string, key = "checkout") {
  return spawnSync(
    process.execPath,
    ["--import", "tsx", "src/cli.ts", "history", "--key", key, "--cwd", cwd],
    { encoding: "utf8" },
  );
}

test("history lists each accepted change to one key, newest first, with its PR", (t) => {
  const { cwd, commit } = repository(t);
  commit([entry], "accept (#11)");
  const changed = { ...entry, then: ["receipt"] };
  commit([changed], "accept (#12)");
  commit([{ ...changed, testIds: ["one", "two"] }], "accept (#13)");
  commit([], "accept (#14)");
  const result = history(cwd);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /# History of `checkout`/);
  assert.match(result.stdout, /#14 · removed:/);
  assert.match(result.stdout, /#13 · tests changed: 1 → 2 test IDs/);
  assert.match(
    result.stdout,
    /#12 · wording changed: was .*paid.*now .*receipt/,
  );
  assert.match(result.stdout, /#11 · added:/);
  assert.ok(result.stdout.indexOf("#14") < result.stdout.indexOf("#11"));
});

test("a change to another key gives no line", (t) => {
  const { cwd, commit } = repository(t);
  commit([entry], "accept (#11)");
  commit([entry, { ...entry, key: "other" }], "unrelated (#99)");
  const result = history(cwd);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    result.stdout.split("\n").filter((line) => line.startsWith("- ")).length,
    1,
  );
  assert.doesNotMatch(result.stdout, /#99/);
});

test("a key that was never accepted says so and exits 1", (t) => {
  const { cwd, commit } = repository(t);
  commit([entry], "accept (#11)");
  const result = history(cwd, "absent");
  assert.equal(result.status, 1, result.stderr);
  assert.equal(
    result.stdout,
    "No accepted change to `absent` in the git history of .behaviorproof/catalogue.json.\n",
  );
});

test("a commit with no PR in its subject is named by its short SHA", (t) => {
  const { cwd, commit } = repository(t);
  const sha = commit([entry], "accept");
  const result = history(cwd);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.stdout.includes(`· ${sha} ·`));
});

test("history names merge pull requests", (t) => {
  const { cwd, commit } = repository(t);
  commit([entry], "Merge pull request #42 from topic");
  assert.match(history(cwd).stdout, /· #42 · added:/);
});

test("history reads the root catalogue from a subdirectory", (t) => {
  const { cwd, commit } = repository(t);
  commit([entry], "accept (#11)");
  const sub = path.join(cwd, "sub");
  mkdirSync(sub);
  const result = history(sub);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /#11 · added:/);
});

test("history reads a catalogue over one MiB", (t) => {
  const { cwd, commit } = repository(t);

  const entries = Array.from({ length: 6000 }, (_, index) => ({
    ...entry,
    key: `key-${index}`,
    given: "a cart ".repeat(20),
  }));

  assert.ok(Buffer.byteLength(JSON.stringify(entries)) > 1024 * 1024);
  commit(entries, "accept (#11)");
  const result = history(cwd, "key-5999");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /#11 · added:/);
});

test("history help shows key as required", () => {
  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", "src/cli.ts", "history", "--help"],
    { encoding: "utf8" },
  );

  assert.equal(result.status, 0);
  assert.match(result.stdout, /history --key <value> \[--cwd <dir>\]/);
});

test("a shallow clone says older changes may be missing", (t) => {
  const { cwd, commit } = repository(t);
  commit([entry], "accept");
  const clone = path.join(tempDir(t, "shallow-"), "clone");
  execFileSync("git", ["clone", "--depth", "1", `file://${cwd}`, clone]);
  const result = history(clone);
  assert.equal(result.status, 1, result.stderr);
  assert.doesNotMatch(result.stdout, /added:/);
  assert.match(
    result.stdout,
    /This clone is shallow, so older changes may be missing. Fetch the full history and run it again./,
  );
});

test("an unreadable catalogue commit is named and skipped", (t) => {
  const { cwd, commit } = repository(t);
  commit([entry], "accept (#11)");
  writeFileSync(path.join(cwd, ".behaviorproof/catalogue.json"), "{}");
  execFileSync("git", ["commit", "-am", "broken (#12)"], { cwd });
  commit([{ ...entry, then: ["receipt"] }], "accept (#13)");
  const result = history(cwd);
  assert.equal(result.status, 0, result.stderr);
  assert.match(
    result.stdout,
    /#12 · the catalogue at this commit could not be read/,
  );
  assert.match(
    result.stdout,
    /#13 · wording changed: was .*paid.*now .*receipt/,
  );
});

test("past 1,000 catalogue commits the output says only the newest were read", (t) => {
  const { cwd } = repository(t);
  let input = "";

  for (let i = 1; i <= 1001; i++) {
    const text = JSON.stringify([{ ...entry, then: [`paid ${i}`] }]);
    input += `commit refs/heads/main\ncommitter History <history@example.test> ${1700000000 + i} +0000\ndata 6\naccept\nM 100644 inline .behaviorproof/catalogue.json\ndata ${Buffer.byteLength(text)}\n${text}\n\n`;
  }

  execFileSync("git", ["fast-import", "--quiet"], { cwd, input });
  execFileSync("git", ["symbolic-ref", "HEAD", "refs/heads/main"], { cwd });
  const result = history(cwd);
  assert.equal(result.status, 0, result.stderr);
  assert.match(
    result.stdout,
    /Only the newest 1,000 changes to the catalogue were read./,
  );
  assert.equal(
    result.stdout.split("\n").filter((line) => line.startsWith("- ")).length,
    999,
  );
  assert.doesNotMatch(result.stdout, /added:|then paid 1”/);
});

test("a shallow starting point is not an added event", (t) => {
  const { cwd, commit } = repository(t);
  commit([entry], "accept (#11)");
  commit([{ ...entry, then: ["receipt"] }], "change (#12)");
  commit([{ ...entry, then: ["emailed receipt"] }], "change (#13)");
  const clone = path.join(tempDir(t, "shallow-start-"), "clone");
  execFileSync("git", ["clone", "--depth", "2", `file://${cwd}`, clone]);
  const result = history(clone);
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout, /added:|#12/);
  assert.match(
    result.stdout,
    /#13 · wording changed: was .*receipt.*now .*emailed receipt/,
  );
});

test("an unknown key ignores unreadable catalogue commits", (t) => {
  const { cwd, commit } = repository(t);
  commit([entry], "accept (#11)");
  writeFileSync(path.join(cwd, ".behaviorproof/catalogue.json"), "{}");
  execFileSync("git", ["commit", "-am", "broken (#12)"], { cwd });
  const result = history(cwd, "absent");
  assert.equal(result.status, 1, result.stderr);
  assert.equal(
    result.stdout,
    "No accepted change to `absent` in the git history of .behaviorproof/catalogue.json.\n",
  );
});
