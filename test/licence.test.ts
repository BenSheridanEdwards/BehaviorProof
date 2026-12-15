import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "vitest";

test("the npm package names the licence and includes its terms", () => {
  const manifest = JSON.parse(readFileSync("package.json", "utf8"));

  assert.equal(manifest.license, "Apache-2.0");
  assert.equal(manifest.author, "Ben Sheridan-Edwards");
  assert.ok(manifest.files.includes("LICENSE"));
  assert.ok(manifest.files.includes("NOTICE"));
});

test("the licence and notice identify Apache 2.0 and the copyright holder", () => {
  const licence = readFileSync("LICENSE");
  const notice = readFileSync("NOTICE", "utf8");

  // Official Apache text, including its final LF.
  assert.equal(
    createHash("sha256").update(licence).digest("hex"),
    "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30",
  );
  assert.match(notice, /^BehaviorProof$/m);
  assert.match(notice, /^Copyright 2026 Ben Sheridan-Edwards$/m);
});

test("the README names the licence of everything published and names no private commit", () => {
  const readme = readFileSync("README.md", "utf8");
  const section = readme.split(/^## Licence\r?$/m)[1]?.split(/^## /m)[0];

  assert.ok(section, "README.md needs a Licence section");
  const text = section.replace(/\s+/g, " ");

  assert.match(text, /\[Apache License 2\.0\]\(LICENSE\)/);
  assert.match(text, /\[NOTICE\]\(NOTICE\)/);
  assert.match(
    text,
    /Everything published, in this repository and in the npm package, is under the Apache License 2\.0/,
  );
  assert.match(
    text,
    /Versions before 0\.9\.0 were developed in a private repository under other terms and are not part of this one\./,
  );
  // The public repository starts at 0.9.0, so it has none of the private
  // history's commits to name.
  assert.doesNotMatch(text, /`[0-9a-f]{7,40}`/);
  assert.doesNotMatch(text, /needs a separate commercial licence/);
});

test("the licence ADR records the Apache 2.0 merge", () => {
  const adr = readFileSync(".agents/adr/0022-apache-2-licence.md", "utf8");

  assert.match(
    adr,
    /PolyForm Noncommercial applied from `f70a08c` until `0aba7c9`/,
  );
  assert.match(adr, /Apache License 2\.0 from `0aba7c9` onwards/);
});

test("CONTRIBUTING.md uses Apache 2.0 for contributions and requires DCO sign-off", () => {
  const guide = readFileSync("CONTRIBUTING.md", "utf8");

  const section = guide
    .split(/^## Licence and contributor terms\r?$/m)[1]
    ?.split(/^## /m)[0];

  assert.ok(section, "CONTRIBUTING.md needs a contributor terms section");
  const text = section.replace(/\s+/g, " ");

  assert.match(
    text,
    /contributions under the \[Apache License 2\.0\]\(LICENSE\)/,
  );
  assert.match(text, /keep the copyright/);
  assert.match(text, /Signed-off-by.*each commit.*git commit -s/);
  assert.match(text, /Developer Certificate of Origin/);
  assert.match(text, /Commits without the line are not accepted/);
  assert.doesNotMatch(text, /under any terms/);
});

test("the changelog no longer says the contributor terms are unpublished", () => {
  const changelog = readFileSync("CHANGELOG.md", "utf8");

  assert.doesNotMatch(changelog, /contributor terms that are not published/i);
});
