import assert from "node:assert/strict";
import {
  readdirSync,
  readFileSync,
  mkdtempSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "vitest";
import { checkAdrs } from "../scripts/check-adr.js";

const name = "0020-example.md";

const valid =
  "---\nstatus: proposed\ndate: 2026-11-13\n---\n## Context\nNeed.\n## Decision\nChoice.\n## Consequences\nCost.\n";

test("the committed ADRs pass the shape check", () => {
  const dir = ".agents/adr";
  assert.deepEqual(
    checkAdrs(
      readdirSync(dir).map((name) => ({
        name,
        text: readFileSync(join(dir, name), "utf8"),
      })),
    ),
    [],
  );
});

test("ADRs 0001 to 0013 keep their own shape", () => {
  assert.deepEqual(checkAdrs([{ name: "0005-old.md", text: "Free form" }]), []);
});

for (const [part, text] of [
  ["date", valid.replace("date: 2026-11-13\n", "")],
  ["date", valid.replace("2026-11-13", "2026-02-30")],
  ["status", valid.replace("proposed", "unknown")],
  ["front matter", "\n" + valid],
  ["Consequences", valid.replace("## Consequences\nCost.", "")],
  [
    "Context",
    valid.replace("## Context\nNeed.", "```md\n## Context\nNeed.\n```"),
  ],
  ["Context", valid.replace("## Context", "### Context")],
  ["Decision", valid.replace("Choice.", "")],
  [
    "order",
    valid
      .replace("## Context", "## Decision")
      .replace("## Decision\nChoice.", "## Context\nChoice."),
  ],
  ["superseded-by", valid.replace("proposed", "superseded")],
  [
    "superseded-by",
    valid.replace("proposed", "superseded\nsuperseded-by: 0099"),
  ],
] as const) {
  test("an ADR fails with invalid " + part + ": " + text.slice(0, 60), () => {
    const errors = checkAdrs([{ name, text }]);
    assert.ok(
      errors.some((error) => error.includes(name) && error.includes(part)),
      errors.join("\n"),
    );
  });
}

test("names and numbers cannot bypass the check", () => {
  for (const bad of ["20-x.md", "0020_x.md"])
    assert.ok(checkAdrs([{ name: bad, text: valid }]).length);
  assert.ok(
    checkAdrs([
      { name, text: valid },
      { name: "0020-other.md", text: valid },
    ]).some((error) => error.includes("unique")),
  );
});

test("a superseded ADR names an existing replacement", () => {
  assert.deepEqual(
    checkAdrs([
      {
        name,
        text: "---\nstatus: superseded\ndate: 2026-11-13\nsuperseded-by: 0005\n---",
      },
      { name: "0005-old.md", text: "Old" },
    ]),
    [],
  );
});

test("the CLI exits 1 and names the file and missing part", () => {
  const dir = mkdtempSync(join(tmpdir(), "adr-shape-"));

  try {
    writeFileSync(join(dir, name), valid.replace("date: 2026-11-13\n", ""));

    const result = spawnSync(
      "pnpm",
      ["exec", "tsx", "scripts/check-adr.ts", dir],
      { encoding: "utf8" },
    );

    assert.equal(result.status, 1);
    assert.match(result.stderr, /0020-example.md.*date/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
