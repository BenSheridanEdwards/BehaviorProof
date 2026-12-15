import { assessmentRecord } from "./assessment-record-case.js";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "vitest";

test("record goldens keep internal words out of visible text", () => {
  const files = [
    ...readdirSync("docs/proof", { recursive: true })
      .map(String)
      .filter(
        (file) =>
          file.endsWith(".md") && !/^dogfood\/(0[1-9]|1[0-4])-/.test(file),
      )
      .map((file) => `docs/proof/${file}`),
    ...readdirSync("test/fixtures", { recursive: true })
      .map(String)
      .filter((file) => /record.*\.md$/.test(file))
      .map((file) => `test/fixtures/${file}`),
  ];

  for (const file of files) {
    const record = readFileSync(file, "utf8");

    if (
      !record.includes("<!-- behaviorproof") &&
      !record.includes("## New behaviours proven by E2E")
    )
      continue;

    // Some fixtures append the separate inventory after the record.
    const visible = record
      .replace(/\n# E2E behaviour inventory[\s\S]*$/, "")
      .replace(/<details[\s\S]*?<\/details>/g, "");

    assert.doesNotMatch(
      visible,
      /statically|orientation|readability|regenerated|BP-/i,
      file,
    );

    // The runnable record fixtures track current wording. Other proof files
    // show what earlier pull requests recorded at the time.
    if (
      /^(?:test\/fixtures\/|docs\/proof\/(?:demo-report|dogfood)\/)/.test(file)
    )
      assert.doesNotMatch(
        visible,
        /support files?|reach map|reach unknown|reaches? no known behaviour|mapped to|new behaviours? pinned|shared code in this test file changed|\bdurable\b/i,
        file,
      );
  }
});

test("assessment keeps internal words out of visible text", (t) => {
  const { section } = assessmentRecord(t);
  assert.ok(section);
  assert.doesNotMatch(
    section,
    /JEV|verdict|judge|statically|orientation|readability|regenerated|BP-/i,
  );
});
