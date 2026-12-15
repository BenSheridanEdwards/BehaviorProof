import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "vitest";
import { PUBLIC_WORKFLOWS } from "./workflow-files.js";

const doc = readFileSync("docs/quality-gates.md", "utf8");

const runnersSection = () => {
  const section = doc.split("\n## CI runners\n")[1]?.split("\n## ")[0];
  assert.ok(section, "docs/quality-gates.md has a CI runners section");

  return section;
};

test("the CI runners section names the public workflows and exactly their runner", () => {
  const section = runnersSection();

  const runners = new Set(
    PUBLIC_WORKFLOWS.flatMap((file) =>
      [
        ...readFileSync(`.github/workflows/${file}`, "utf8").matchAll(
          /runs-on: (.+)/g,
        ),
      ].map(([, runner]) => runner!.trim()),
    ),
  );

  assert.deepEqual([...runners], ["ubuntu-latest"]);

  for (const file of PUBLIC_WORKFLOWS)
    assert.ok(section.includes(`\`.github/workflows/${file}\``), file);

  assert.deepEqual(
    new Set(section.match(/\b[\w-]+-latest\b/g)),
    new Set(["ubuntu-latest"]),
  );
});

// The public repository's readers are strangers. The private repository's
// runner notes live in a file the export leaves out.
test("the CI runners section says nothing about the maintainer's own runners", () => {
  assert.doesNotMatch(
    runnersSection(),
    /self-hosted|cua|dagger|\bMacs?\b|allowance|minutes|local-ci/i,
  );
});
