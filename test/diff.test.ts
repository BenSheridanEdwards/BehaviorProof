import assert from "node:assert/strict";
import { test } from "vitest";

import { lineDiff } from "../src/diff.js";

test("marks removed and added lines and keeps the rest as context", () => {
  const before = "a\nb\nc\nd";
  const after = "a\nc\nd\ne";

  assert.equal(lineDiff(before, after), " a\n-b\n c\n d\n+e");
});

test("identical blocks are all context", () => {
  assert.equal(lineDiff("x\ny", "x\ny"), " x\n y");
});
