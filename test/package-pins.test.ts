import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import {
  symlinkSync,
  mkdirSync,
  copyFileSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { test } from "vitest";
import { tempDir } from "./temp-dir.js";

// Capture parses tests with the bundled TypeScript, so installs must get the
// exact version we test with. A range would let them pick up a newer parser.
test("typescript is pinned to one exact version in package.json and the lockfile", () => {
  // SAFETY: This repo's package.json has string-valued dependencies.
  const { dependencies } = JSON.parse(readFileSync("package.json", "utf8")) as {
    dependencies: Record<string, string>;
  };

  const pin = dependencies["typescript"] ?? "";
  assert.match(
    pin,
    /^\d+\.\d+\.\d+$/,
    `typescript is "${pin}", not an exact version`,
  );

  const lock = readFileSync("pnpm-lock.yaml", "utf8");
  assert.ok(
    lock.includes(
      `      typescript:\n        specifier: ${pin}\n        version: ${pin}\n`,
    ),
    `pnpm-lock.yaml does not record typescript ${pin} as an exact specifier`,
  );
});

test("prepare tolerates husky being absent from production installs", () => {
  // SAFETY: This repo's package.json defines prepare as a command string.
  const { scripts } = JSON.parse(readFileSync("package.json", "utf8")) as {
    scripts: { prepare: string };
  };

  assert.match(scripts.prepare, /\|\| true$/);
});

for (const json of [false, true]) {
  test(`the packed manifest carries no install-time script after a ${json ? "JSON" : "plain"} pack`, (t) => {
    const directory = tempDir(t, "pack-manifest-");

    const original = readFileSync("package.json", "utf8");

    writeFileSync(join(directory, "package.json"), original);
    mkdirSync(join(directory, "scripts"));
    mkdirSync(join(directory, "node_modules"));
    symlinkSync(
      resolve("node_modules/zod"),
      join(directory, "node_modules/zod"),
    );

    copyFileSync(
      "scripts/pack-manifest.ts",
      join(directory, "scripts/pack-manifest.ts"),
    );

    const stdout = execFileSync(
      "npm",
      ["pack", "--pack-destination", directory, ...(json ? ["--json"] : [])],
      {
        cwd: directory,
        env: {
          ...process.env,
          PATH: `${resolve("node_modules/.bin")}:${process.env.PATH}`,
        },
        stdio: "pipe",
      },
    );

    if (json) assert.ok(Array.isArray(JSON.parse(stdout.toString())));

    const packed = execFileSync(
      "tar",
      [
        "-xOf",
        join(directory, `behaviorproof-${JSON.parse(original).version}.tgz`),
        "package/package.json",
      ],
      { encoding: "utf8" },
    );

    assert.equal(
      readFileSync(join(directory, "package.json"), "utf8"),
      original,
    );

    for (const script of ["preinstall", "install", "postinstall", "prepare"])
      assert.equal(
        Object.hasOwn(JSON.parse(packed).scripts, script),
        false,
        script,
      );
  });
}
