import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "vitest";
import { tempDir } from "./temp-dir.js";

const script = path.resolve("scripts/check-release-tag.ts");

// Runs the script as the release workflow does, in a folder whose
// package.json has the given version.
function check(t: Parameters<typeof tempDir>[0], tag: string, version: string) {
  const dir = tempDir(t, "behaviorproof-release-tag-");
  writeFileSync(path.join(dir, "package.json"), JSON.stringify({ version }));

  return spawnSync("node", [script, tag], { cwd: dir, encoding: "utf8" });
}

test("a tag equal to the package.json version passes", (t) => {
  const run = check(t, "v1.2.3", "1.2.3");

  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /v1\.2\.3 matches package\.json version 1\.2\.3/);
});

test("a tag for another version is refused and names both versions", (t) => {
  const run = check(t, "v1.2.4", "1.2.3");

  assert.equal(run.status, 1);
  assert.match(run.stderr, /Refusing v1\.2\.4: package\.json says 1\.2\.3/);
});

for (const tag of ["1.2.3", "v1.2", "v1.2.3-rc.1", "v1.2.3.4", "", "vx.y.z"])
  test(`a tag that is not vX.Y.Z is refused: "${tag}"`, (t) => {
    const run = check(t, tag, "1.2.3");

    assert.equal(run.status, 1);
    assert.match(run.stderr, /a release tag is v followed by three numbers/);
  });
