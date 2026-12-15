import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "vitest";
import { tempDir } from "./temp-dir.js";

// scripts/export-public.mjs builds the public repository's commits. These
// tests run it on a small workshop repository of their own, whose two guard
// tests stand in for the real ones.
const SCRIPT = path.resolve("scripts/export-public.mjs");

const FIXED_AUTHOR =
  "Ben Sheridan-Edwards <42347559+BenSheridanEdwards@users.noreply.github.com>";

// Every workshop commit here has an author date unlike its committer date,
// so a public commit dated from the wrong line is caught.
const AUTHOR_DATE = "2026-01-02T03:04:05+05:30";
const COMMITTER_DATE = "2026-02-03T04:05:06-01:00";
const COMMITTER_DATE_RAW = `${Date.parse(COMMITTER_DATE) / 1000} -0100`;

const guard = (body: string) =>
  ['import { test } from "vitest";', body, ""].join("\n");

const PASSING_GUARD = guard('test("the tree is public", () => {});');

const FAILING_GUARD = guard(
  'test("the tree is public", () => { throw new Error("a private name is published"); });',
);

const SKIPPED_GUARD = guard('test.skip("the tree is public", () => {});');

type Run = { status: number | null; stdout: string; stderr: string };

// One public commit and the repository the script wrote it into.
type Exported = { id: string; repository: string };

// The targets a refusal must leave as it found them.
type Targets = { missing: string; empty: string; repository: Exported };

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_DATE: AUTHOR_DATE,
      GIT_COMMITTER_DATE: COMMITTER_DATE,
    },
  }).trim();
}

// Git's output as it is: trim() would also drop a leading U+FEFF.
function gitRaw(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" });
}

// How many objects a repository holds, loose and packed.
function objects(repository: string): number {
  return git(repository, "count-objects", "-v")
    .split("\n")
    .filter((line) => /^(count|in-pack):/.test(line))
    .reduce((sum, line) => sum + Number(line.split(":")[1]), 0);
}

// A workshop repository with one commit: a public README, an executable
// script, a symlink, a private file that .gitattributes leaves out of the
// export, and the two guard tests.
function workshop(t: TestContext): string {
  const dir = tempDir(t, "behaviorproof-workshop-");

  git(dir, "init", "--quiet", "-b", "main");
  git(dir, "config", "user.name", "Workshop Author");
  git(dir, "config", "user.email", "workshop@example.invalid");

  writeFileSync(
    path.join(dir, ".gitattributes"),
    "/private.md export-ignore\n/.private-names export-ignore\n",
  );
  writeFileSync(path.join(dir, ".private-names"), "a-private-project\n");
  writeFileSync(path.join(dir, "README.md"), "# Public\n\nTwo lines.\n");
  writeFileSync(path.join(dir, "private.md"), "Owner's notes\n");
  writeFileSync(path.join(dir, "run.sh"), "#!/bin/sh\necho run\n");
  chmodSync(path.join(dir, "run.sh"), 0o755);
  symlinkSync("README.md", path.join(dir, "link"));
  mkdirSync(path.join(dir, "test"));
  writeFileSync(path.join(dir, "test/public-tree.test.ts"), PASSING_GUARD);
  writeFileSync(path.join(dir, "test/public-launch.test.ts"), PASSING_GUARD);
  commitAll(dir, "First");

  return dir;
}

// Add one entry to the workshop's index, bytes as given, and commit it.
function commitEntry(
  dir: string,
  mode: string,
  content: string,
  name: Buffer,
): string {
  const blob = execFileSync("git", ["hash-object", "-w", "--stdin"], {
    cwd: dir,
    input: content,
    encoding: "utf8",
  }).trim();

  execFileSync("git", ["update-index", "-z", "--index-info"], {
    cwd: dir,
    input: Buffer.concat([
      Buffer.from(`${mode} ${blob}\t`),
      name,
      Buffer.from([0]),
    ]),
  });
  git(dir, "commit", "--quiet", "-m", "Entry");

  return git(dir, "rev-parse", "HEAD");
}

function commitAll(dir: string, message: string): string {
  git(dir, "add", "--all");
  git(dir, "commit", "--quiet", "-m", message);

  return git(dir, "rev-parse", "HEAD");
}

// The workshop's HEAD tree minus every path .gitattributes marks
// export-ignore, built in a separate index, not by the script.
function treeWithoutIgnored(t: TestContext, from: string): string {
  const index = path.join(tempDir(t, "behaviorproof-index-"), "index");
  const env = { ...process.env, GIT_INDEX_FILE: index };

  const run = (args: string[], input?: string) =>
    execFileSync("git", args, { cwd: from, env, encoding: "utf8", input });

  run(["read-tree", "HEAD"]);

  const files = run(["ls-files", "-z"]);

  const attributes = run(
    ["check-attr", "-z", "--stdin", "export-ignore"],
    files,
  ).split("\0");

  const ignored: string[] = [];

  for (let at = 0; at + 2 < attributes.length; at += 3)
    if (attributes[at + 2] === "set") ignored.push(attributes[at]!);

  run(["update-index", "-z", "--force-remove", "--stdin"], ignored.join("\0"));

  return run(["write-tree"]).trim();
}

function exportPublic(
  args: string[],
  env: NodeJS.ProcessEnv = process.env,
): Run {
  const run = spawnSync("node", [SCRIPT, ...args], { encoding: "utf8", env });

  return { status: run.status, stdout: run.stdout, stderr: run.stderr };
}

const exportArgs = (
  from: string,
  repository: string,
  message = "BehaviorProof 0.9.0",
) => [
  "--workshop",
  from,
  "--commit",
  "HEAD",
  "--message",
  message,
  "--repository",
  repository,
];

function exported(
  t: TestContext,
  from: string,
  env?: NodeJS.ProcessEnv,
): Exported {
  const repository = path.join(tempDir(t, "behaviorproof-public-"), "public");
  const run = exportPublic(exportArgs(from, repository), env);

  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /^[0-9a-f]{40}\n$/);

  return { id: run.stdout.trim(), repository };
}

// What a refusal must leave untouched: a folder that did not exist, an empty
// folder, and a repository that already holds a public commit.
function targets(t: TestContext): Targets {
  const empty = tempDir(t, "behaviorproof-empty-");

  return {
    missing: path.join(tempDir(t, "behaviorproof-public-"), "not-yet"),
    empty,
    repository: exported(t, workshop(t)),
  };
}

function assertUntouched(found: Targets, before: number): void {
  assert.equal(existsSync(found.missing), false);
  assert.deepEqual(readdirSync(found.empty), []);
  assert.equal(objects(found.repository.repository), before);
  assert.equal(git(found.repository.repository, "for-each-ref"), "");
}

test("the same workshop commit gives the same public commit in two empty folders", (t) => {
  const from = workshop(t);
  const first = exported(t, from);
  const second = exported(t, from);

  assert.notEqual(first.repository, second.repository);
  assert.equal(first.id, second.id);
});

test("a changed tree gives a different public commit", (t) => {
  const from = workshop(t);
  const before = exported(t, from);

  writeFileSync(path.join(from, "README.md"), "# Public, changed\n");
  commitAll(from, "Second");

  assert.notEqual(exported(t, from).id, before.id);
});

test("the author and committer never come from git config, and the date is the workshop commit's committer date", (t) => {
  const from = workshop(t);
  const plain = exported(t, from);

  const config = path.join(tempDir(t, "behaviorproof-config-"), "gitconfig");

  writeFileSync(
    config,
    "[user]\n\tname = Someone Else\n\temail = someone@example.invalid\n",
  );
  git(from, "config", "user.name", "Another Name");
  git(from, "config", "user.email", "another@example.invalid");

  const configured = exported(t, from, {
    ...process.env,
    GIT_CONFIG_GLOBAL: config,
    GIT_AUTHOR_NAME: "Env Author",
    GIT_AUTHOR_EMAIL: "env@example.invalid",
    GIT_COMMITTER_NAME: "Env Committer",
    GIT_COMMITTER_EMAIL: "env@example.invalid",
  });

  assert.equal(configured.id, plain.id);

  const commit = git(configured.repository, "cat-file", "commit", plain.id);

  const people = commit
    .split("\n")
    .filter((line) => /^(author|committer) /.test(line));

  assert.deepEqual(people, [
    `author ${FIXED_AUTHOR} ${COMMITTER_DATE_RAW}`,
    `committer ${FIXED_AUTHOR} ${COMMITTER_DATE_RAW}`,
  ]);
  assert.doesNotMatch(commit, /Workshop|Someone|Another|Env |example\.invalid/);
  assert.doesNotMatch(commit, /^gpgsig|Signed-off-by|Co-authored-by/m);
});

test("line-ending settings in the workshop, global or system config do not change the id", (t) => {
  const from = workshop(t);
  const plain = exported(t, from);
  const config = path.join(tempDir(t, "behaviorproof-config-"), "gitconfig");

  writeFileSync(config, "[core]\n\tautocrlf = true\n\teol = crlf\n");
  git(from, "config", "core.autocrlf", "true");

  assert.equal(exported(t, from).id, plain.id);

  assert.equal(
    exported(t, from, {
      ...process.env,
      GIT_CONFIG_GLOBAL: config,
      GIT_CONFIG_SYSTEM: config,
    }).id,
    plain.id,
  );
});

test("the public tree, symlink and executable bit included, is the workshop tree without its export-ignore paths", (t) => {
  const from = workshop(t);
  const { id, repository } = exported(t, from);

  assert.deepEqual(
    git(
      repository,
      "ls-tree",
      "-r",
      "--format=%(objectmode) %(path)",
      id,
    ).split("\n"),
    [
      "100644 .gitattributes",
      "100644 README.md",
      "120000 link",
      "100755 run.sh",
      "100644 test/public-launch.test.ts",
      "100644 test/public-tree.test.ts",
    ],
  );
  assert.equal(git(repository, "cat-file", "-p", `${id}:link`), "README.md");
  assert.equal(
    git(repository, "rev-parse", `${id}^{tree}`),
    treeWithoutIgnored(t, from),
  );
});

test("a parent already in the repository becomes the public commit's only parent", (t) => {
  const from = workshop(t);
  const first = exported(t, from);

  writeFileSync(path.join(from, "README.md"), "# Public, pinned\n");
  commitAll(from, "Pin");

  const run = exportPublic([
    ...exportArgs(from, first.repository, "Pin the example workflows to 0.9.0"),
    "--parent",
    first.id,
  ]);

  assert.equal(run.status, 0, run.stderr);

  const second = run.stdout.trim();

  assert.equal(git(first.repository, "rev-parse", `${second}^@`), first.id);
  assert.equal(
    git(first.repository, "log", "--format=%s", second),
    ["Pin the example workflows to 0.9.0", "BehaviorProof 0.9.0"].join("\n"),
  );
});

test("it refuses a parent that is not in the repository, and creates no folder", (t) => {
  const from = workshop(t);
  const repository = path.join(tempDir(t, "behaviorproof-public-"), "public");
  const missing = "0123456789abcdef0123456789abcdef01234567";

  const run = exportPublic([
    ...exportArgs(from, repository, "Pin the example workflows to 0.9.0"),
    "--parent",
    missing,
  ]);

  assert.equal(run.status, 1);
  assert.equal(run.stdout, "");
  assert.equal(
    run.stderr,
    `export-public: The parent commit ${missing} is not in ${repository}. Write it there first, with the same --repository.\n`,
  );
  assert.equal(existsSync(repository), false);
});

test("it refuses a folder inside another repository's work tree, and writes nothing into that repository", (t) => {
  const from = workshop(t);
  const enclosing = tempDir(t, "behaviorproof-enclosing-");
  const inside = path.join(enclosing, "sub");

  git(enclosing, "init", "--quiet");
  git(enclosing, "config", "user.name", "Enclosing Author");
  git(enclosing, "config", "user.email", "enclosing@example.invalid");
  mkdirSync(inside);
  writeFileSync(path.join(inside, "file.txt"), "not a repository\n");
  commitAll(enclosing, "Base");

  const before = objects(enclosing);
  const run = exportPublic(exportArgs(from, inside));

  assert.equal(run.status, 1);
  assert.equal(run.stdout, "");
  assert.equal(
    run.stderr,
    `export-public: ${inside} is inside the Git repository at ${git(enclosing, "rev-parse", "--show-toplevel")}, not a repository itself. Name that repository's own folder, or an empty folder.\n`,
  );
  assert.equal(objects(enclosing), before);
  assert.deepEqual(readdirSync(inside), ["file.txt"]);
});

test("it refuses a path that is not valid UTF-8, naming the path, instead of rewriting it", (t) => {
  const from = workshop(t);
  const blob = git(from, "hash-object", "-w", "--stdin");

  // A Latin-1 name, written through the index: APFS keeps no such file.
  execFileSync("git", ["update-index", "--index-info"], {
    cwd: from,
    input: Buffer.concat([
      Buffer.from(`100644 ${blob}\tlat`),
      Buffer.from([0xe9]),
      Buffer.from("n.txt\n"),
    ]),
  });
  git(from, "commit", "--quiet", "-m", "Latin-1");

  const repository = path.join(tempDir(t, "behaviorproof-public-"), "public");
  const run = exportPublic(exportArgs(from, repository));

  assert.equal(run.status, 1);
  assert.equal(run.stdout, "");
  assert.equal(
    run.stderr,
    'export-public: The path "lat\\xe9n.txt" is not valid UTF-8, so nothing was written. Rename it in the workshop.\n',
  );
  assert.equal(existsSync(repository), false);
});

test("it refuses a commit message that matches a line of .private-names, case aside, and leaves every target as found", (t) => {
  const from = workshop(t);
  const found = targets(t);
  const before = objects(found.repository.repository);

  for (const target of [
    found.missing,
    found.empty,
    found.repository.repository,
  ]) {
    const run = exportPublic(
      exportArgs(from, target, "BehaviorProof 0.9.0 for A-Private-Project"),
    );

    assert.equal(run.status, 1);
    assert.equal(run.stdout, "");
    assert.equal(
      run.stderr,
      "export-public: The commit message matches a line of .private-names, so nothing was written. Write the message without that name.\n",
    );
  }

  assertUntouched(found, before);
});

test("it refuses a tree that fails a public guard, and leaves every target as found", (t) => {
  const from = workshop(t);

  writeFileSync(path.join(from, "test/public-tree.test.ts"), FAILING_GUARD);
  const id = commitAll(from, "Leak");
  const found = targets(t);
  const before = objects(found.repository.repository);

  for (const target of [
    found.missing,
    found.empty,
    found.repository.repository,
  ]) {
    const run = exportPublic(exportArgs(from, target));

    assert.equal(run.status, 1);
    assert.equal(run.stdout, "");
    assert.ok(
      run.stderr.startsWith(
        `export-public: The exported tree of ${id} fails the public guards, so nothing was written.`,
      ),
      run.stderr,
    );
    assert.match(run.stderr, /a private name is published/);
  }

  assertUntouched(found, before);
});

test("it refuses a tree whose public guards were skipped", (t) => {
  const from = workshop(t);

  writeFileSync(path.join(from, "test/public-launch.test.ts"), SKIPPED_GUARD);
  const id = commitAll(from, "Skip");
  const repository = path.join(tempDir(t, "behaviorproof-public-"), "public");
  const run = exportPublic(exportArgs(from, repository));

  assert.equal(run.status, 1);
  assert.equal(run.stdout, "");
  assert.ok(
    run.stderr.startsWith(
      `export-public: Some public guards of ${id} were skipped, so nothing was written.`,
    ),
    run.stderr,
  );
  assert.equal(existsSync(repository), false);
});

test("a path that starts with U+FEFF keeps it", (t) => {
  const from = workshop(t);

  commitEntry(from, "100644", "kept\n", Buffer.from("\uFEFFrootbom.txt"));

  const { id, repository } = exported(t, from);

  assert.ok(
    gitRaw(repository, "ls-tree", "-z", "--name-only", id)
      .split("\0")
      .includes("\uFEFFrootbom.txt"),
  );
  assert.equal(
    git(repository, "rev-parse", `${id}^{tree}`),
    treeWithoutIgnored(t, from),
  );
});

test("a link target that starts with U+FEFF keeps it", (t) => {
  const from = workshop(t);

  commitEntry(from, "120000", "\uFEFFREADME.md", Buffer.from("bomlink"));

  const { id, repository } = exported(t, from);

  assert.equal(
    gitRaw(repository, "cat-file", "-p", `${id}:bomlink`),
    "\uFEFFREADME.md",
  );
  assert.equal(
    git(repository, "rev-parse", `${id}^{tree}`),
    treeWithoutIgnored(t, from),
  );
});

// Where the file system tells letter case apart, the same name in other
// letters is another folder, so there is no second spelling to accept.
const CASE_SENSITIVE = !existsSync(tmpdir().toUpperCase());

test.skipIf(CASE_SENSITIVE)(
  "a repository named in other letter case is that repository, bare or not",
  (t) => {
    const from = workshop(t);
    const first = exported(t, from);
    const clone = path.join(tempDir(t, "behaviorproof-clone-"), "pubclone");

    git(path.dirname(clone), "init", "--quiet", "pubclone");

    for (const target of [first.repository, clone]) {
      const run = exportPublic(
        exportArgs(
          from,
          path.join(path.dirname(target), path.basename(target).toUpperCase()),
        ),
      );

      assert.equal(run.status, 0, run.stderr);
      assert.equal(run.stdout, `${first.id}\n`);
      assert.equal(git(target, "cat-file", "-t", first.id), "commit");
    }
  },
);

test("replace refs in the workshop do not change the export", (t) => {
  const from = workshop(t);
  const plain = exported(t, from);

  git(
    from,
    "replace",
    git(from, "rev-parse", "HEAD:README.md"),
    git(from, "hash-object", "-w", "--stdin"),
  );

  assert.equal(exported(t, from).id, plain.id);
});

test("global and system config do not reach the export", (t) => {
  const from = workshop(t);
  const plain = exported(t, from);
  const config = path.join(tempDir(t, "behaviorproof-config-"), "gitconfig");

  // Git refuses to work in the bare repository the export writes into.
  writeFileSync(config, "[safe]\n\tbareRepository = explicit\n");

  for (const name of ["GIT_CONFIG_GLOBAL", "GIT_CONFIG_SYSTEM"])
    assert.equal(
      exported(t, from, { ...process.env, [name]: config }).id,
      plain.id,
      name,
    );
});

test("it refuses a .gitattributes filter, and creates no folder", (t) => {
  const from = workshop(t);

  writeFileSync(
    path.join(from, ".gitattributes"),
    "/private.md export-ignore\n/.private-names export-ignore\n*.md filter=anything\n",
  );
  const id = commitAll(from, "Filter");
  const repository = path.join(tempDir(t, "behaviorproof-public-"), "public");
  const run = exportPublic(exportArgs(from, repository));

  assert.equal(run.status, 1);
  assert.equal(run.stdout, "");
  assert.equal(
    run.stderr,
    `export-public: .gitattributes at ${id} uses export-subst or a filter, so the export would not be the same everywhere.\n`,
  );
  assert.equal(existsSync(repository), false);
});

test("a commit that fails to write after the target was made leaves every target as found", (t) => {
  const from = workshop(t);

  // The guards pass; git fast-import cannot take a path with a line break.
  commitEntry(from, "100644", "split\n", Buffer.from("new\nline.txt"));
  const found = targets(t);
  const before = objects(found.repository.repository);

  for (const target of [
    found.missing,
    found.empty,
    found.repository.repository,
  ]) {
    const run = exportPublic(exportArgs(from, target));

    assert.equal(run.status, 1);
    assert.equal(run.stdout, "");
    assert.equal(
      run.stderr,
      'export-public: The path "new\\nline.txt" cannot be written by git fast-import.\n',
    );
  }

  assertUntouched(found, before);
});

// A second bare repository holding the workshop's history, so a call that
// is sent to it succeeds and writes there instead of failing.
function secondRepository(t: TestContext, from: string): string {
  const other = path.join(tempDir(t, "behaviorproof-other-"), "other.git");

  git(path.dirname(other), "clone", "--quiet", "--bare", from, other);

  return other;
}

const contents = (repository: string) => ({
  objects: objects(repository),
  refs: git(repository, "for-each-ref"),
});

test("GIT_COMMON_DIR, GIT_DIR or GIT_OBJECT_DIRECTORY in the environment does not move the export", (t) => {
  const from = workshop(t);
  const plain = exported(t, from);

  for (const [name, inside] of [
    ["GIT_COMMON_DIR", ""],
    ["GIT_DIR", ""],
    ["GIT_OBJECT_DIRECTORY", "objects"],
  ] as const)
    for (const target of [
      path.join(tempDir(t, "behaviorproof-public-"), "public"),
      plain.repository,
    ]) {
      const other = secondRepository(t, from);
      const before = contents(other);

      const run = exportPublic(exportArgs(from, target), {
        ...process.env,
        [name]: path.join(other, inside),
      });

      assert.equal(run.status, 0, `${name}: ${run.stderr}`);
      assert.equal(run.stdout, `${plain.id}\n`, name);
      assert.equal(git(target, "cat-file", "-t", plain.id), "commit", name);
      assert.deepEqual(contents(other), before, name);
    }
});

test("GIT_CEILING_DIRECTORIES in the environment does not hide an enclosing repository", (t) => {
  const from = workshop(t);
  const enclosing = tempDir(t, "behaviorproof-enclosing-");
  const inside = path.join(enclosing, "sub");

  git(enclosing, "init", "--quiet");
  mkdirSync(inside);
  writeFileSync(path.join(inside, "file.txt"), "not a repository\n");

  const run = exportPublic(exportArgs(from, inside), {
    ...process.env,
    GIT_CEILING_DIRECTORIES: enclosing,
  });

  assert.equal(run.status, 1);
  assert.equal(
    run.stderr,
    `export-public: ${inside} is inside the Git repository at ${git(enclosing, "rev-parse", "--show-toplevel")}, not a repository itself. Name that repository's own folder, or an empty folder.\n`,
  );
});

test("GIT_QUARANTINE_PATH in the environment does not stop the export", (t) => {
  const from = workshop(t);
  const plain = exported(t, from);

  const quarantined = exported(t, from, {
    ...process.env,
    GIT_QUARANTINE_PATH: tempDir(t, "behaviorproof-quarantine-"),
  });

  assert.equal(quarantined.id, plain.id);
});

test("GIT_TEMPLATE_DIR in the environment does not shape the new repository", (t) => {
  const from = workshop(t);
  const plain = exported(t, from);
  const template = tempDir(t, "behaviorproof-template-");

  // A template that would make the new repository borrow every object.
  mkdirSync(path.join(template, "objects/info"), { recursive: true });
  writeFileSync(
    path.join(template, "objects/info/alternates"),
    `${path.join(plain.repository, "objects")}\n`,
  );

  const templated = exported(t, from, {
    ...process.env,
    GIT_TEMPLATE_DIR: template,
  });

  assert.equal(templated.id, plain.id);
  assert.equal(
    existsSync(path.join(templated.repository, "objects/info/alternates")),
    false,
  );
  assert.equal(objects(templated.repository), objects(plain.repository));
});

test("GIT_DEFAULT_REF_FORMAT in the environment does not change how the new repository keeps refs", (t) => {
  const from = workshop(t);

  const reftable = exported(t, from, {
    ...process.env,
    GIT_DEFAULT_REF_FORMAT: "reftable",
  });

  // A reftable repository keeps its refs in reftable/; Git before 2.45 has
  // neither the format nor rev-parse --show-ref-format.
  assert.equal(existsSync(path.join(reftable.repository, "reftable")), false);
  assert.equal(
    existsSync(path.join(reftable.repository, "refs", "heads")),
    true,
  );
});

test("GIT_REFERENCE_BACKEND in the environment does not send ref reads or writes elsewhere", (t) => {
  const from = workshop(t);
  const plain = exported(t, from);
  const store = tempDir(t, "behaviorproof-refs-");

  const elsewhere = exported(t, from, {
    ...process.env,
    GIT_REFERENCE_BACKEND: `files://${store}`,
  });

  assert.equal(elsewhere.id, plain.id);
  assert.deepEqual(readdirSync(store), []);
});

// A workshop whose private workflows .gitattributes leaves out, so they
// reach the guards only as guard inputs.
function workshopWithPrivateWorkflows(t: TestContext): string {
  const from = workshop(t);

  writeFileSync(
    path.join(from, ".gitattributes"),
    "/private.md export-ignore\n/.private-names export-ignore\n/.github/workflows/* export-ignore\n/.github/actionlint.yaml export-ignore\n",
  );
  commitAll(from, "Private workflows");

  return from;
}

test("private workflows with non-ASCII names, a leading U+FEFF included, reach the guards", (t) => {
  const from = workshopWithPrivateWorkflows(t);
  const names = ["café.yml", "﻿bom.yml", "plain.yml"];

  writeFileSync(
    path.join(from, "test/public-launch.test.ts"),
    guard(
      [
        'import { readdirSync, readFileSync } from "node:fs";',
        'test("the guards see every private workflow", () => {',
        '  const names = readdirSync(".github/workflows").sort();',
        `  if (JSON.stringify(names) !== ${JSON.stringify(JSON.stringify([...names].sort()))})`,
        "    throw new Error(`received ${JSON.stringify(names)}`);",
        "  for (const name of names)",
        '    if (readFileSync(`.github/workflows/${name}`, "utf8") !== "name: a-private-project\\n")',
        "      throw new Error(`${name} lost its content`);",
        "});",
      ].join("\n"),
    ),
  );
  commitAll(from, "Guard");

  // Through the index, after the last commitAll, which would drop them.
  for (const name of names)
    commitEntry(
      from,
      "100644",
      "name: a-private-project\n",
      Buffer.from(`.github/workflows/${name}`),
    );

  exported(t, from);
});

// Commit a path the tree lists but whose blob the repository does not have,
// as in a damaged repository or an offline partial clone.
function commitMissingBlob(from: string, file: string): string {
  const missing = "0123456789abcdef0123456789abcdef01234567";

  git(
    from,
    "update-index",
    "--add",
    "--cacheinfo",
    `100644,${missing},${file}`,
  );

  const id = git(
    from,
    "commit-tree",
    git(from, "write-tree", "--missing-ok"),
    "-p",
    "HEAD",
    "-m",
    "Missing blob",
  );

  git(from, "update-ref", "HEAD", id);

  return id;
}

// A listed guard input whose blob is missing is refused by name, nothing is
// written, and the scratch folder with the private inputs does not outlive
// the refusal.
for (const file of [
  ".github/workflows/gone.yml",
  ".github/actionlint.yaml",
  ".private-names",
])
  test(`a listed guard input that cannot be read, ${file}, is a refusal naming it that leaves no scratch folder`, (t) => {
    const from = workshopWithPrivateWorkflows(t);
    const id = commitMissingBlob(from, file);
    const scratch = tempDir(t, "behaviorproof-tmp-");

    const repository = path.join(tempDir(t, "behaviorproof-public-"), "public");

    const run = exportPublic(exportArgs(from, repository), {
      ...process.env,
      TMPDIR: scratch,
    });

    assert.equal(run.status, 1);
    assert.equal(run.stdout, "");
    assert.equal(
      run.stderr,
      `export-public: The guard input ${file} at ${id} cannot be read, so nothing was written.\n`,
    );
    assert.equal(existsSync(repository), false);
    assert.deepEqual(readdirSync(scratch), []);
  });

test("no GIT_ variable reaches the guards, whatever its letter case", (t) => {
  const from = workshop(t);

  writeFileSync(
    path.join(from, "test/public-launch.test.ts"),
    guard(
      [
        'const own = ["GIT_ATTR_NOSYSTEM", "GIT_CONFIG_NOSYSTEM", "GIT_CONFIG_GLOBAL", "GIT_NO_REPLACE_OBJECTS"];',
        'test("the guards get only the export\'s own GIT_ variables", () => {',
        "  const passed = Object.keys(process.env).filter(",
        '    (name) => name.toUpperCase().startsWith("GIT_") && !own.includes(name),',
        "  );",
        '  if (passed.length) throw new Error(`passed through: ${passed.join(", ")}`);',
        "});",
      ].join("\n"),
    ),
  );
  commitAll(from, "Environment guard");

  // Windows reads environment names without regard to case; macOS and Linux
  // keep Git_Dir as its own name, so here it shows only in what is passed on.
  exported(t, from, {
    ...process.env,
    Git_Dir: "/nowhere",
    GIT_DIR: "/nowhere",
  });
});
