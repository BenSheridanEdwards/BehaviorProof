import assert from "node:assert/strict";
import { test } from "vitest";
import { extractTests } from "../src/extract.js";

const imports = "import {test, expect} from '@playwright/test';";

const intact =
  "await expect(page.getByRole('link', {name:'Export invoices'})).toBeVisible();";

const read = (source: string) =>
  extractTests("e2e/filter.spec.ts", imports + source);

const row = (check: string, method = "test") =>
  `test.describe('Reports', () => ${method}('F shows the failed export', async ({page}) => {
    await page.keyboard.press('f');
    await expect(page.getByRole('listitem')).toHaveCount(1);
    ${check}
  }))`;

test("keeps the same report test across edits and restoration", () => {
  const source = row(intact);
  const [clean] = read(source).facts;
  assert.ok(clean);
  assert.deepEqual(clean.suite, ["Reports"]);
  const [weak] = read(row("")).facts;
  assert.ok(weak);
  assert.equal(weak.id, clean.id);
  assert.notEqual(weak.sourceHash, clean.sourceHash);
  assert.equal(weak.assertions.length + 1, clean.assertions.length);
  assert.deepEqual(read(source).facts, [clean]);

  const braces = source
    .replace("() => ", "() => { ")
    .replace(/\}\)\)$/, "}); })");

  assert.equal(read(braces).facts[0]?.id, clean.id);
  const [skip] = read(row(intact, "test.skip")).facts;
  assert.ok(skip?.skipped);
  assert.equal(skip.id, clean.id);

  const [declared] = read(
    row(intact.replace("Export invoices", "Import contacts")),
  ).facts;

  assert.equal(declared?.id, clean.id);
  assert.notEqual(declared?.sourceHash, clean.sourceHash);
});

test("reports duplicate identities instead of choosing an assertion", () => {
  const other = row("");

  const block = other
    .replace("() => ", "() => { ")
    .replace(/\}\)\)$/, "}); })");

  for (const second of [other, row(intact), block]) {
    for (const pair of [
      [row(intact), second],
      [second, row(intact)],
    ]) {
      const result = read(pair.join(";\n"));
      assert.deepEqual(result.facts, []);
      assert.match(result.unparsed[0]?.reason ?? "", /duplicate/i);
    }
  }
});

test("ignores shadowed bindings and uncalled helpers", () => {
  assert.deepEqual(read(`function helper() { ${row(intact)} }`).facts, []);
  assert.deepEqual(read(`{ const test = fake; ${row(intact)} }`).facts, []);
  assert.deepEqual(read("test.describe('Reports', () => helper())").facts, []);
});
