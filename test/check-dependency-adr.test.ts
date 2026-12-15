import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "vitest";

const script = path.resolve("scripts/check-dependency-adr.ts");

function repository(t: TestContext) {
  const cwd = mkdtempSync(path.join(tmpdir(), "behaviorproof-dependencies-"));
  t.onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));

  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd, stdio: "pipe" });

  const write = (file: string, content: string) => {
    mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    writeFileSync(path.join(cwd, file), content);
  };

  const manifest = {
    dependencies: { typescript: "6.0.3", zod: "4.1.12" },
    devDependencies: { vitest: "5.0.5" },
  };

  const save = () => write("package.json", JSON.stringify(manifest));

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

  git("init", "-b", "main");
  save();
  write(
    ".agents/adr/0001-start.md",
    "# Start\nUse `@typescript/native` for typechecks.\n",
  );
  commit();
  git("checkout", "-b", "change");

  const run = (base = "main") => {
    const result = spawnSync(
      process.execPath,
      ["--import", import.meta.resolve("tsx"), script, base],
      { cwd, encoding: "utf8" },
    );

    return { status: result.status, output: result.stdout + result.stderr };
  };

  const add = (runtime = false) => {
    Object.assign(runtime ? manifest.dependencies : manifest.devDependencies, {
      "left-pad": "1.3.0",
    });
    save();
  };

  return { write, manifest, save, commit, run, add };
}

test("a new dependency without an ADR fails, naming the package and next ADR number", (t) => {
  const repo = repository(t);
  repo.add();
  repo.commit();
  const run = repo.run();
  assert.equal(run.status, 1);
  assert.match(run.output, /deps:check:.*left-pad/);
  assert.match(run.output, /\.agents\/adr\/0002-/);
});

test("a new dependency passes when an ADR names it", (t) => {
  const repo = repository(t);
  repo.add();
  repo.write(
    ".agents/adr/0002-adopt-left-pad.md",
    "Use `left-pad` for padding.\n",
  );
  repo.commit();
  const run = repo.run();
  assert.equal(run.status, 0, run.output);
  assert.match(run.output, /1 new dependencies, each named by an ADR/);
  Object.assign(repo.manifest.devDependencies, {
    "@typescript/native": "npm:typescript@7.0.2",
  });
  repo.save();
  repo.commit();
  const existingAdr = repo.run();
  assert.equal(existingAdr.status, 0, existingAdr.output);
  assert.match(existingAdr.output, /2 new dependencies, each named by an ADR/);
});

test("a third runtime dependency fails even when an ADR names it", (t) => {
  const repo = repository(t);
  repo.add(true);
  repo.write(".agents/adr/0002-adopt-left-pad.md", "Use `left-pad`.\n");
  repo.commit();
  const run = repo.run();
  assert.equal(run.status, 1);
  assert.match(run.output, /allows two runtime dependencies/);
  assert.match(run.output, /\.agents\/CONVENTIONS\.md/);

  for (const name of ["left-pad", "typescript", "zod"])
    assert.ok(run.output.includes(name), run.output);
});

test("a version bump, removal, or move to devDependencies needs no ADR", (t) => {
  const repo = repository(t);
  repo.manifest.dependencies.zod = "4.2.0";
  repo.save();
  repo.commit();
  let run = repo.run();
  assert.equal(run.status, 0, run.output);
  repo.write(
    "package.json",
    JSON.stringify({
      devDependencies: { typescript: "6.0.3", vitest: "5.0.5" },
    }),
  );
  repo.commit();
  run = repo.run();
  assert.equal(run.status, 0, run.output);
  assert.match(run.output, /no new dependencies/);
});

test("plain names, longer backticked names, and files outside the ADR directory do not count", (t) => {
  const repo = repository(t);
  repo.add();
  repo.write(".agents/adr/0002-padding.md", "left-pad and `left-pad-extra`\n");
  repo.write("docs/left-pad.md", "Use `left-pad`.\n");
  repo.commit();
  const run = repo.run();
  assert.equal(run.status, 1);
  assert.match(run.output, /deps:check:.*left-pad/);
});

test("the check ignores an uncommitted new dependency", (t) => {
  const repo = repository(t);
  repo.add();
  const run = repo.run();
  assert.equal(run.status, 0, run.output);
  assert.match(run.output, /no new dependencies/);
});

test("a workspace packages list fails closed", (t) => {
  const repo = repository(t);
  repo.write("pnpm-workspace.yaml", "packages:\n  - 'apps/*'\n");
  repo.commit();
  const run = repo.run();
  assert.equal(run.status, 1);
  assert.match(run.output, /reads only the root package.json/);
});

test("an unknown base fails closed with a fetch hint", (t) => {
  const run = repository(t).run("no-such-ref");
  assert.equal(run.status, 1);
  assert.match(run.output, /cannot find the merge base with no-such-ref/);
  assert.match(run.output, /git fetch origin/);
});

test("PR contract runs dependency-adr against the base", () => {
  assert.ok(
    readFileSync("scripts/check-pr-contract.ts", "utf8").includes(
      'command: ["pnpm", "run", "deps:check", base]',
    ),
  );
});
