import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "vitest";

import { parseConfig } from "../src/artifact.js";
import { resolveReach } from "../src/reach.js";
import { fixtureCatalogue } from "./fixture-catalogue.js";

// The dogfood reach map: this repository's own config maps the
// fixture's Live Sessions app to the behaviours its suite proves. This golden
// is the map's contract. A new fixture file has to be classified here on
// purpose, mapped or deliberately unmapped.
const config = parseConfig(
  JSON.parse(readFileSync(".behaviorproof/config.json", "utf8")),
);

const catalogue = fixtureCatalogue(
  readFileSync(".behaviorproof/catalogue.json", "utf8"),
);

const ALL = catalogue.map((entry) => entry.key).sort();

const FIXTURE_BEHAVIOURS = catalogue
  .flatMap(({ key, testIds }) =>
    testIds.some((id) => id.startsWith("fixture/e2e/")) ? [key] : [],
  )
  .sort();

const GOLDEN = {
  // The router serves every page, including the error page.
  "fixture/server.mjs": FIXTURE_BEHAVIOURS,
  // The shared page shell wraps every page.
  "fixture/app/layout.mjs": FIXTURE_BEHAVIOURS,
  "fixture/app/sessions.mjs": ["expired-session-refusal", "session-list"],
  "fixture/app/live.mjs": ["listener-reconnect", "session-heading-live"],
  "fixture/app/guest.mjs": ["guest-join-hidden", "session-heading-guest"],
  "fixture/app/new-session.mjs": ["session-creation"],
  "fixture/app/not-found.mjs": ["malformed-link"],
  // Each page's browser code reaches what its page reaches.
  "fixture/app/browser/sessions.js": [
    "expired-session-refusal",
    "session-list",
  ],
  "fixture/app/browser/live.js": ["listener-reconnect", "session-heading-live"],
  "fixture/app/browser/new-session.js": ["session-creation"],
  // Deliberately unmapped: no accepted behaviour proves the mute control.
  "fixture/app/browser/mute.js": [],
} satisfies Record<string, string[]>;

// The map names the product's headline renderer separately from these paths.
const OWN_CODE = ["src/report.ts", "dist/report.js", "bin/behaviorproof.mjs"];

test("the dogfood reach map resolves every fixture app file to the behaviours its suite proves", () => {
  for (const [path, keys] of Object.entries(GOLDEN))
    assert.deepEqual(resolveReach(path, config.reach), keys, path);
});

test("the dogfood reach map links the headline renderer to the product test's accepted behaviour", () => {
  assert.deepEqual(resolveReach("src/report-headline.ts", config.reach), [
    "bp-bf976ff4",
  ]);
});

test("the dogfood reach map leaves the report wrapper and CLI unmapped on purpose", () => {
  for (const path of OWN_CODE)
    assert.deepEqual(resolveReach(path, config.reach), [], path);
});

test("every production file in the fixture app is classified in the golden", () => {
  const files = execFileSync("git", ["ls-files", "fixture"], {
    encoding: "utf8",
  })
    .split("\n")
    // The recorder is test tooling, not the fixture product.
    .filter(
      (path) =>
        path &&
        !path.startsWith("fixture/e2e/") &&
        !path.startsWith("fixture/recorder/"),
    );

  assert.deepEqual(files.sort(), Object.keys(GOLDEN).sort());
});

test("the dogfood reach map covers exactly the fixture suite’s accepted behaviours", () => {
  const mapped = new Set(
    Object.entries(config.reach)
      .filter(([path]) => path.startsWith("fixture/"))
      .flatMap(([, keys]) => keys),
  );

  assert.deepEqual([...mapped].sort(), ALL);
});
