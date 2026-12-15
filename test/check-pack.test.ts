import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "vitest";
import { tempDir } from "./temp-dir.js";

for (const missing of [false, true]) {
  test(`pack check ${missing ? "refuses a missing module" : "accepts every module"}`, (t) => {
    const original = readFileSync("package.json");

    const files = execFileSync(
      "npm",
      ["pack", "--dry-run", "--json", "--ignore-scripts"],
      {
        encoding: "utf8",
      },
    );

    const listing = JSON.parse(files);

    if (missing)
      listing[0].files = listing[0].files.filter(
        (file: { path: string }) => file.path !== "dist/github-report.js",
      );
    const input = path.join(tempDir(t, "bp-pack-"), "pack.json");
    writeFileSync(input, JSON.stringify(listing));

    const result = spawnSync(
      process.execPath,
      ["--import", "tsx", "scripts/check-pack.ts", "--from", input],
      { encoding: "utf8" },
    );

    assert.deepEqual(readFileSync("package.json"), original);
    assert.equal(result.status, missing ? 1 : 0);

    if (missing)
      assert.match(result.stdout + result.stderr, /dist\/github-report.js/);
  });
}

test("pack script uses the checker", () => {
  assert.equal(
    JSON.parse(readFileSync("package.json", "utf8")).scripts["pack:check"],
    "tsx scripts/check-pack.ts",
  );
});
