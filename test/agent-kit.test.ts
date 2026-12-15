import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "vitest";

import { KIT_MARKER, LOCAL_MARKER } from "../src/agent-kit/skeletons.js";

// CLAUDE.md is local and stays out of the public tree.
const kitFiles = [
  "AGENTS.md",
  ...(existsSync("CLAUDE.md") ? ["CLAUDE.md"] : []),
  ".agents/domain.md",
  ".agents/issue-tracker.md",
  ".agents/examples/README.md",
  ".agents/adr/README.md",
];

const localFiles = [
  ".agents/NORTH_STAR.md",
  ".agents/CONTEXT.md",
  ".agents/CONVENTIONS.md",
  ".agents/ARCHITECTURE.md",
  ".agents/DEFINITION_OF_DONE.md",
  ".agents/examples/good-test.md",
  ".agents/examples/bad-test.md",
  ".agents/examples/pr-body.md",
];

test("kit files carry the kit marker", () => {
  for (const file of kitFiles) {
    const text = readFileSync(file, "utf8");
    assert.match(
      text,
      new RegExp(KIT_MARKER.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
      `${file} should be marked kit`,
    );
  }

  assert.match(
    readFileSync("scripts/check-agents.ts", "utf8"),
    /behaviorproof-kit/,
  );
});

test("local files carry the local marker", () => {
  for (const file of localFiles) {
    const text = readFileSync(file, "utf8");
    assert.match(
      text,
      new RegExp(LOCAL_MARKER.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
      `${file} should be marked local`,
    );
  }
});

test("ADR contents stay local", () => {
  // Every ADR, not one sample; the folder's README is kit.
  const adrs = readdirSync(".agents/adr").filter(
    (name) => name.endsWith(".md") && name !== "README.md",
  );

  assert.ok(adrs.length >= 10, `found only ${adrs.length} ADRs`);

  for (const name of adrs) {
    const text = readFileSync(`.agents/adr/${name}`, "utf8");
    assert.match(
      text,
      new RegExp(LOCAL_MARKER.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
      `${name} should be marked local`,
    );
    assert.doesNotMatch(
      text,
      new RegExp(KIT_MARKER.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
      `${name} should not be marked kit`,
    );
  }
});
