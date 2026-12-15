import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync, symlinkSync } from "node:fs";
import path from "node:path";
import { test } from "vitest";
import { tempDir } from "./temp-dir.js";

const root = process.cwd();

for (const kind of ["clean", "untracked", "stale", "changed"]) {
  test(`dist check refuses ${kind} files unless clean`, (t) => {
    const cwd = tempDir(t, "bp-dist-");
    const git = (...args: string[]) => execFileSync("git", args, { cwd });
    mkdirSync(path.join(cwd, "src"));
    writeFileSync(path.join(cwd, "package.json"), '{"type":"module"}');
    symlinkSync(
      path.join(root, "node_modules"),
      path.join(cwd, "node_modules"),
    );
    writeFileSync(
      path.join(cwd, "tsconfig.json"),
      readFileSync("tsconfig.json"),
    );
    writeFileSync(path.join(cwd, "src/a.ts"), "export const a = 1;\n");
    git("init");
    git("config", "user.name", "Test");
    git("config", "user.email", "test@example.com");
    execFileSync(
      process.execPath,
      [
        path.join(root, "node_modules/typescript/bin/tsc"),
        "-p",
        "tsconfig.json",
      ],
      { cwd },
    );

    if (kind === "stale") {
      for (const ext of ["js", "d.ts"])
        writeFileSync(path.join(cwd, `dist/old.${ext}`), "");
    }

    git("add", "src", "dist", "tsconfig.json");
    git("commit", "-m", "fixture");

    if (kind === "untracked") {
      writeFileSync(path.join(cwd, "src/b.ts"), "export const b = 2;\n");
      execFileSync(
        process.execPath,
        [path.join(root, "node_modules/typescript/bin/tsc")],
        { cwd },
      );
    }

    if (kind === "changed") writeFileSync(path.join(cwd, "dist/a.js"), "wrong");

    const result = spawnSync(
      process.execPath,
      [
        "--import",
        path.join(root, "node_modules/tsx/dist/loader.mjs"),
        path.join(root, "scripts/check-dist.ts"),
      ],
      { cwd, encoding: "utf8" },
    );

    assert.equal(result.status, kind === "clean" ? 0 : 1);

    if (kind !== "clean")
      assert.match(
        result.stdout + result.stderr,
        new RegExp(
          kind === "stale"
            ? "dist/old"
            : kind === "untracked"
              ? "dist/b.js.*untracked|untracked.*dist/b.js"
              : "dist/a.js",
        ),
      );
  });
}

test("dist script uses the checker", () => {
  assert.equal(
    JSON.parse(readFileSync("package.json", "utf8")).scripts["dist:check"],
    "tsx scripts/check-dist.ts",
  );
});
