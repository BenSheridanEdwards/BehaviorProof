import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "vitest";
import { checkLicences, main } from "../scripts/check-licences.js";

const listing = (license?: string) => ({
  group: [{ name: "planted", ...(license === undefined ? {} : { license }) }],
});

test("the runtime dependencies all carry an allowed licence", () => {
  const result = spawnSync("pnpm", ["licenses", "list", "--prod", "--json"], {
    encoding: "utf8",
  });

  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout);
  assert.match(result.stdout, /"typescript"/);
  assert.match(result.stdout, /"zod"/);
  assert.deepEqual(checkLicences(data), []);
});

test("a forbidden or missing licence fails and names the package", () => {
  for (const license of ["GPL-3.0", "UNKNOWN", "UNLICENSED", undefined]) {
    assert.match(checkLicences(listing(license)).join(" "), /planted/);
    assert.match(
      checkLicences(listing(license)).join(" "),
      new RegExp(license ?? "missing"),
    );
  }
});

test("OR permits one allowed side and AND requires every side", () => {
  assert.deepEqual(checkLicences(listing("(GPL-3.0 OR MIT)")), []);
  assert.match(checkLicences(listing("MIT AND GPL-3.0")).join(" "), /planted/);
  assert.deepEqual(checkLicences(listing("MIT AND (ISC OR GPL-3.0)")), []);
  assert.match(checkLicences(listing("MIT OR")).join(" "), /planted/);
});

test("malformed and empty listings fail closed", () => {
  for (const data of [null, [], {}, { MIT: [{}] }])
    assert.ok(checkLicences(data).length);
});

test("the command returns exit 1 and names the package", () => {
  const messages: string[] = [];
  assert.equal(
    main(listing("GPL-3.0"), (message) => messages.push(message)),
    1,
  );
  assert.match(messages.join(" "), /planted.*GPL-3.0/);
});
