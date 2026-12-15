import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { test, type TestContext } from "vitest";
import { ESLint } from "eslint";
import { fileURLToPath } from "node:url";
import { tempDir } from "./temp-dir.js";

const script = path.resolve("scripts/check-vendored-anti-slop.ts");
const tsx = import.meta.resolve("tsx");

const header =
  "path\tsha256\tcommitted_lines\tupstream_lines\tupstream_sha256\n";

const hash = (text: string): string =>
  createHash("sha256").update(text).digest("hex");

function fixture(t: TestContext) {
  const cwd = tempDir(t, "behaviorproof-vendor-");
  const root = path.join(cwd, "tools/oxlint/anti-slop");
  mkdirSync(path.join(root, "vendor"), { recursive: true });
  const complete = "first\nsecond\n";
  const partial = 'throw new Error("Vendored code ran");\n';
  writeFileSync(path.join(root, "vendor/UPSTREAM.md"), complete);
  writeFileSync(path.join(root, "partial.ts"), partial);
  writeFileSync(path.join(root, "UPSTREAM.md"), "Local provenance.\n");
  writeFileSync(
    path.join(root, "MANIFEST.tsv"),
    header +
      `vendor/UPSTREAM.md\t${hash(complete)}\t2\t2\t${hash(complete)}\n` +
      `partial.ts\t${hash(partial)}\t1\t2\t${hash(partial + "next\n")}\n`,
  );

  return { cwd, root };
}

function run(cwd: string) {
  const result = spawnSync(process.execPath, ["--import", tsx, script], {
    cwd,
    encoding: "utf8",
  });

  return { status: result.status, output: result.stdout + result.stderr };
}

function manifest(root: string, edit: (text: string) => string): void {
  const file = path.join(root, "MANIFEST.tsv");
  writeFileSync(file, edit(readFileSync(file, "utf8")));
}

test("matching files pass, count complete and partial files, and stay unread as code", (t) => {
  const { cwd, root } = fixture(t);
  const before = readFileSync(path.join(root, "partial.ts"));
  const result = run(cwd);
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /1 complete, 1 partial/);
  assert.deepEqual(readFileSync(path.join(root, "partial.ts")), before);
});

const failures: [string, (root: string) => void, RegExp][] = [
  [
    "a changed byte in nested provenance",
    (root) => appendFileSync(path.join(root, "vendor/UPSTREAM.md"), "x"),
    /vendor\/UPSTREAM.md: sha256 differs/,
  ],
  [
    "a changed byte in a partial file",
    (root) => appendFileSync(path.join(root, "partial.ts"), "x"),
    /partial.ts: sha256 differs/,
  ],
  [
    "an unlisted nested file",
    (root) => writeFileSync(path.join(root, "vendor/extra.ts"), "extra\n"),
    /vendor\/extra.ts: not in manifest/,
  ],
  [
    "a missing file",
    (root) => unlinkSync(path.join(root, "partial.ts")),
    /partial.ts: missing file/,
  ],
  [
    "a complete file that differs from upstream",
    (root) =>
      manifest(root, (text) =>
        text.replace(/\t2\t2\t\w+/, `\t2\t2\t${"0".repeat(64)}`),
      ),
    /vendor\/UPSTREAM.md: upstream sha256 differs/,
  ],
  [
    "a false line count",
    (root) => manifest(root, (text) => text.replace("\t1\t2\t", "\t2\t2\t")),
    /partial.ts: line count differs/,
  ],
  [
    "a duplicate row",
    (root) => manifest(root, (text) => text + text.split("\n")[1] + "\n"),
    /vendor\/UPSTREAM.md: duplicate row/,
  ],
  [
    "a path outside the vendor directory",
    (root) =>
      manifest(root, (text) => text.replace("partial.ts", "../outside.ts")),
    /\.\.\/outside.ts: missing file/,
  ],
  [
    "a symlink to a file outside the vendor directory",
    (root) => symlinkSync(script, path.join(root, "linked.ts")),
    /linked.ts: not a regular file or directory/,
  ],
  [
    "a missing manifest",
    (root) => unlinkSync(path.join(root, "MANIFEST.tsv")),
    /MANIFEST.tsv/,
  ],
  [
    "a malformed manifest",
    (root) => manifest(root, () => header + "invalid\n"),
    /Invalid/,
  ],
];

for (const [name, edit, expected] of failures) {
  test(`vendor check rejects ${name}`, (t) => {
    const { cwd, root } = fixture(t);
    edit(root);
    const result = run(cwd);
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, expected);
  });
}

test("ESLint leaves vendored bytes to the hash check", async () => {
  assert.equal(
    await new ESLint().isPathIgnored("tools/oxlint/anti-slop/index.ts"),
    true,
  );
});

test("Biome leaves vendored bytes to the hash check", (t) => {
  const cwd = tempDir(t, "behaviorproof-biome-");

  for (const file of ["biome.json", ".gitignore"]) {
    if (existsSync(file)) copyFileSync(file, path.join(cwd, file));
  }

  const init = spawnSync("git", ["init", "-q"], { cwd });
  assert.equal(init.status, 0);
  const original = "const a = {b:'x'}\n";
  const vendor = path.join(cwd, "tools/oxlint/anti-slop/index.ts");
  const control = path.join(cwd, "src/control.ts");

  for (const file of [vendor, control]) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, original);
  }

  const biomeBin = fileURLToPath(
    import.meta.resolve("@biomejs/biome/bin/biome"),
  );

  const result = spawnSync(
    process.execPath,
    [biomeBin, "format", "--write", "."],
    { cwd, encoding: "utf8" },
  );

  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(readFileSync(vendor, "utf8"), original);
  assert.notEqual(readFileSync(control, "utf8"), original);
});
