// Files capture cannot read whole (.agents/ARCHITECTURE.md, "What
// capture cannot read whole"). Small read caps reach each boundary cheaply,
// and a missing object stands in for any other Git failure. Reads are
// observed through Git's own trace, with no hook in capture.
import type { BehaviorProofConfig } from "../src/artifact.js";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "vitest";

import { parseCaptureArtifact } from "../src/artifact.js";
import { refusalReason } from "../src/caps.js";
import {
  CAPTURE_LIMITS,
  captureRepository,
  captureSuite,
  type CaptureLimits,
} from "../src/capture.js";
import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { renderInventory } from "../src/inventory.js";
import { createBehaviourReport } from "../src/policy.js";
import { renderReport } from "../src/report.js";
import { gitReads } from "./git-reads.js";
import { tempDir } from "./temp-dir.js";

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

// One base commit and one head commit on `feature`. A null in `head` deletes
// the file.
function repo(
  t: TestContext,
  base: Record<string, string>,
  head: Record<string, string | null>,
): string {
  const cwd = tempDir(t, "behaviorproof-unread-");
  git(cwd, "init", "-q", "-b", "main");
  git(cwd, "config", "user.name", "Test");
  git(cwd, "config", "user.email", "test@example.com");

  const write = (file: string, content: string) => {
    mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    writeFileSync(path.join(cwd, file), content);
  };

  for (const [file, content] of Object.entries({
    "README.txt": "base\n",
    ...base,
  }))
    write(file, content);
  git(cwd, "add", "-A");
  git(cwd, "commit", "-q", "-m", "base");
  git(cwd, "switch", "-q", "-c", "feature");
  write("README.txt", "head\n");

  for (const [file, content] of Object.entries(head)) {
    if (content === null) git(cwd, "rm", "-q", file);
    else write(file, content);
  }

  git(cwd, "add", "-A");
  git(cwd, "commit", "-q", "-m", "head");

  return cwd;
}

// Removes a file's object, so the tree still holds the path and `git show`
// fails: any Git failure other than "not at this ref".
function dropObject(cwd: string, ref: string, file: string): void {
  const sha = git(cwd, "rev-parse", `${ref}:${file}`);
  rmSync(path.join(cwd, ".git", "objects", sha.slice(0, 2), sha.slice(2)));
}

const capped = (cwd: string, limits: Partial<CaptureLimits>) =>
  captureRepository(
    { cwd, baseRef: "main", headRef: "feature", prBody: "" },
    { ...CAPTURE_LIMITS, ...limits },
  );

// The Git commands capture ran, through Git's own trace.
function traced(run: () => void): string[] {
  return gitReads(run).ran;
}

const IMPORT = 'import { test, expect } from "@playwright/test";\n';

const e2e = (title: string) =>
  `test(${JSON.stringify(title)}, async ({ page }) => { await page.goto("/"); });\n`;

// Pads a text with a comment line to exactly `bytes` bytes.
const sized = (text: string, bytes: number) => {
  const room = bytes - Buffer.byteLength(text) - 3;
  assert.ok(room >= 0, `${text.length} is already past ${bytes}`);

  return `${text}//${"p".repeat(room)}\n`;
};

const config = (extra: Partial<BehaviorProofConfig> = {}) =>
  JSON.stringify({ playwrightImports: ["@playwright/test"], ...extra });

test("a test file at the read cap is read, and one past it is left out with its size and path, never skipped quietly", (t) => {
  const atCap = sized(IMPORT + e2e("fits"), 200);
  const over = sized(IMPORT + e2e("too large"), 201);
  const largest = sized(IMPORT + e2e("largest"), 250);
  let capture: ReturnType<typeof capped> | undefined;

  const { ran, asked } = gitReads(() => {
    capture = capped(
      repo(
        t,
        {},
        {
          "e2e/a.spec.ts": atCap,
          "e2e/b.spec.ts": over,
          "e2e/c.spec.ts": largest,
        },
      ),
      { fileBytes: 200 },
    );
  });

  assert.deepEqual(
    capture?.head.tests.map((fact) => fact.title),
    ["fits"],
  );
  assert.deepEqual(capture?.overCaps, [
    {
      list: "headTestFiles",
      field: "bytes",
      found: 250,
      cap: 200,
      dropped: 2,
      path: "e2e/c.spec.ts",
    },
  ]);
  assert.doesNotThrow(() => parseCaptureArtifact(capture));

  // Batch info gives each size once, without reading files past the cap.
  for (const file of ["a", "b", "c"])
    assert.equal(
      asked.filter((object) => object === `feature:e2e/${file}.spec.ts`).length,
      1,
    );
  assert.deepEqual(
    ran.filter((line) => /^git (show feature:e2e\/|cat-file -s)/.test(line)),
    [],
  );
});

test("a base test file past the read cap is counted at the base, including one only the head ignores", (t) => {
  const capture = capped(
    repo(
      t,
      {
        ".behaviorproof/config.json": config(),
        "e2e/old/big.spec.ts": sized(IMPORT + e2e("old"), 201),
      },
      { ".behaviorproof/config.json": config({ ignore: ["e2e/old/"] }) },
    ),
    { fileBytes: 200 },
  );

  assert.equal(capture.base.newlyIgnored, undefined);
  assert.deepEqual(capture.overCaps, [
    {
      list: "baseTestFiles",
      field: "bytes",
      found: 201,
      cap: 200,
      dropped: 1,
      path: "e2e/old/big.spec.ts",
    },
  ]);
});

test("a spec file, a followed module and a changed source file past the read cap are each counted where capture reads them", (t) => {
  const spec = (title: string) =>
    `# Joining\n\n## Behaviours\n\n- \`k\`: Given a session, when ${title}, then it is live\n`;

  const capture = capped(
    repo(
      t,
      {
        "lib/page.ts": sized("export const open = () => 1;\n", 201),
        "src/pw.ts": 'import { test } from "@playwright/test";\n',
      },
      {
        ".behaviorproof/specs/fits.md": sized(spec("one joins"), 200),
        ".behaviorproof/specs/big.md": sized(spec("two join"), 201),
        "e2e/a.spec.ts":
          IMPORT + 'import { open } from "../lib/page";\n' + e2e("opens"),
        "src/big.ts": sized("export const big = 1;\n", 201),
        // Too large at the head, but it imports Playwright at the base, so it
        // is an E2E file whatever the head says.
        "src/pw.ts": sized('import { test } from "@playwright/test";\n', 201),
      },
    ),
    { fileBytes: 200 },
  );

  assert.deepEqual(
    capture.head.specs?.map((entry) => entry.when),
    ["one joins"],
  );
  assert.deepEqual(capture.overCaps, [
    {
      list: "headSpecFiles",
      field: "bytes",
      found: 201,
      cap: 200,
      dropped: 1,
      path: ".behaviorproof/specs/big.md",
    },
    {
      list: "headHelperModules",
      field: "bytes",
      found: 201,
      cap: 200,
      dropped: 1,
      path: "lib/page.ts",
    },
    {
      list: "changedFiles",
      field: "bytes",
      found: 201,
      cap: 200,
      dropped: 1,
      path: "src/big.ts",
    },
  ]);
});

test("a committed catalogue or config past the read cap is refused with its size, and the config falls back to the default", (t) => {
  const entries = JSON.stringify([
    {
      key: "k",
      feature: "Joining",
      given: "a session",
      when: "the user joins",
      then: ["the session is live"],
      testIds: [],
    },
  ]);

  const capture = capped(
    repo(
      t,
      { ".behaviorproof/catalogue.json": `${entries}${" ".repeat(300)}` },
      {
        ".behaviorproof/catalogue.json": entries,
        ".behaviorproof/config.json": `${config({ ignore: ["e2e/"] })}${" ".repeat(300)}`,
        "e2e/a.spec.ts": IMPORT + e2e("still read"),
      },
    ),
    { fileBytes: 200 },
  );

  assert.deepEqual(capture.refused, [
    {
      ref: "base",
      file: "catalogue",
      path: ".behaviorproof/catalogue.json",
      reason: `it has ${(entries.length + 300).toLocaleString("en-GB")} bytes, more than capture's read of 200`,
    },
    {
      ref: "head",
      file: "config",
      path: ".behaviorproof/config.json",
      reason: `it has ${(config({ ignore: ["e2e/"] }).length + 300).toLocaleString("en-GB")} bytes, more than capture's read of 200`,
    },
  ]);
  // The default config ignores nothing, so the head's test is still read.
  assert.deepEqual(
    capture.head.tests.map((fact) => fact.title),
    ["still read"],
  );
  assert.equal(capture.head.catalogue?.length, 1);
});

test("a file the ref holds that Git cannot read is refused with its path and Git's reason, counted when more than one fails", (t) => {
  const cwd = repo(
    t,
    {
      ".behaviorproof/catalogue.json": "[]\n",
      ".behaviorproof/specs/s.md":
        "# Joining\n\n## Behaviours\n\n- `k`: Given a session, when the user joins, then it is live\n",
      "e2e/a.spec.ts": IMPORT + e2e("a"),
      "e2e/b.spec.ts": IMPORT + e2e("b"),
      "e2e/c.spec.ts":
        IMPORT + 'import { open } from "../lib/page";\n' + e2e("c"),
      "lib/page.ts": "export const open = () => 1;\n",
    },
    {},
  );

  for (const file of [
    ".behaviorproof/catalogue.json",
    ".behaviorproof/specs/s.md",
    "e2e/a.spec.ts",
    "e2e/b.spec.ts",
    "lib/page.ts",
  ])
    dropObject(cwd, "main", file);
  const capture = capped(cwd, {});
  const bad = (ref: string, file: string) => `bad object ${ref}:${file}`;
  assert.deepEqual(capture.refused, [
    {
      ref: "base",
      file: "catalogue",
      path: ".behaviorproof/catalogue.json",
      reason: bad(
        git(cwd, "rev-parse", "main").trim(),
        ".behaviorproof/catalogue.json",
      ),
    },
    {
      ref: "base",
      file: "test",
      path: "e2e/a.spec.ts",
      reason: bad(git(cwd, "rev-parse", "main").trim(), "e2e/a.spec.ts"),
      files: 2,
    },
    {
      ref: "base",
      file: "module",
      path: "lib/page.ts",
      reason: bad(git(cwd, "rev-parse", "main").trim(), "lib/page.ts"),
    },
    {
      ref: "head",
      file: "catalogue",
      path: ".behaviorproof/catalogue.json",
      reason: bad("feature", ".behaviorproof/catalogue.json"),
    },
    {
      ref: "head",
      file: "test",
      path: "e2e/a.spec.ts",
      reason: bad("feature", "e2e/a.spec.ts"),
      files: 2,
    },
    {
      ref: "head",
      file: "spec",
      path: ".behaviorproof/specs/s.md",
      reason: bad("feature", ".behaviorproof/specs/s.md"),
    },
    {
      ref: "head",
      file: "module",
      path: "lib/page.ts",
      reason: bad("feature", "lib/page.ts"),
    },
  ]);
  assert.equal(capture.overCaps, undefined);
  assert.doesNotThrow(() => parseCaptureArtifact(capture));
});

test("a changed source file Git cannot read is refused, and one that is not at a ref stays a quiet absence", (t) => {
  // The diff capture keeps stops after 1 MiB, before it reaches src/, so
  // only the source rule meets the missing object. Nothing is deleted, so
  // Git's rename detection reads no object either.
  const cwd = repo(
    t,
    {},
    {
      "a-large.txt": `${"a line of generated data\n".repeat(50_000)}`,
      "src/page.ts": "export const page = 1;\n",
      "src/new.ts": "export const fresh = 1;\n",
    },
  );

  dropObject(cwd, "feature", "src/page.ts");
  const capture = capped(cwd, {});
  assert.deepEqual(capture.refused, [
    {
      ref: "head",
      file: "source",
      path: "src/page.ts",
      reason: "bad object feature:src/page.ts",
    },
  ]);
  assert.equal(capture.overCaps, undefined);
  assert.deepEqual(capture.codeChanges?.map((change) => change.path).sort(), [
    "README.txt",
    "a-large.txt",
    "src/new.ts",
    "src/page.ts",
  ]);
});

test("a changed test file capture did not read is named once, as unread, never also as a test change", (t) => {
  // The kept diff stops in a-large.txt, before Git meets the missing object.
  const cwd = repo(
    t,
    { "e2e/kept.spec.ts": IMPORT + e2e("kept") },
    {
      "a-large.txt": `${"a line of generated data\n".repeat(50_000)}`,
      "e2e/added.spec.ts": sized(IMPORT + e2e("added"), 201),
      "e2e/kept.spec.ts": sized(IMPORT + e2e("kept"), 202),
      "e2e/missing.spec.ts": IMPORT + e2e("missing"),
      "e2e/read.spec.ts": IMPORT + e2e("read"),
    },
  );

  dropObject(cwd, "feature", "e2e/missing.spec.ts");
  const capture = capped(cwd, { fileBytes: 200 });
  assert.deepEqual(
    capture.testChanges.map(({ path, status, title }) => [path, status, title]),
    [["e2e/read.spec.ts", "added", "read"]],
  );
  assert.deepEqual(capture.overCaps, [
    {
      list: "headTestFiles",
      field: "bytes",
      found: 202,
      cap: 200,
      dropped: 2,
      path: "e2e/kept.spec.ts",
    },
  ]);
  assert.deepEqual(
    capture.refused?.map((refusal) => "path" in refusal && refusal.path),
    ["e2e/missing.spec.ts"],
  );
});

test("a changed test file past the line cap, or past a test listing that did not fit, is never also a test change", (t) => {
  const read = IMPORT + e2e("read");

  const long = repo(
    t,
    {},
    {
      "e2e/long.spec.ts": `${read}${"\n".repeat(20)}`,
      "e2e/read.spec.ts": read,
    },
  );

  assert.deepEqual(
    capped(long, { lines: read.split("\n").length }).testChanges.map(
      ({ path, status }) => [path, status],
    ),
    [["e2e/read.spec.ts", "added"]],
  );

  const many = repo(
    t,
    Object.fromEntries(
      Array.from({ length: 30 }, (_, index) => [
        `e2e/f${String(index).padStart(2, "0")}.spec.ts`,
        IMPORT + e2e(`f${index}`),
      ]),
    ),
    {
      "e2e/f00.spec.ts": IMPORT + e2e("f0 changed"),
      "e2e/f29.spec.ts": IMPORT + e2e("f29 changed"),
    },
  );

  const capture = capped(many, { listingBytes: 200 });
  assert.deepEqual(capture.testChanges, []);
  assert.deepEqual(
    capture.overCaps?.map(({ list }) => list),
    ["baseTestFiles", "headTestFiles"],
  );
});

test("a changed file whose Git object is missing is refused with the diff Git wrote before it, not a crash", (t) => {
  const cwd = repo(
    t,
    { "data/table.csv": "a,b\n" },
    { "data/table.csv": "a,b\n1,2\n", "z.txt": "last\n" },
  );

  const sha = git(cwd, "rev-parse", "feature:data/table.csv");
  dropObject(cwd, "feature", "data/table.csv");
  const capture = capped(cwd, {});
  assert.deepEqual(capture.refused, [
    {
      ref: "head",
      file: "change",
      path: "data/table.csv",
      reason: `unable to read ${sha}`,
    },
  ]);
  assert.deepEqual(
    capture.codeChanges?.map((change) => change.path),
    ["README.txt", "data/table.csv", "z.txt"],
  );
  const patch = capture.diffs[0]?.patch ?? "";
  assert.match(patch, /^diff --git a\/README\.txt b\/README\.txt\n/);
  assert.ok(patch.endsWith("\n[diff truncated]"), patch);
  assert.doesNotThrow(() => parseCaptureArtifact(capture));
  assert.equal(
    refusalReason(capture.refused![0]!),
    `Capture could not read the changed file data/table.csv at the head ref (unable to read ${sha}), so the diff this record carries stops short and may show a rename as a deletion and an addition.`,
  );
});

test("a rename whose object is missing reads as a deletion and an addition, refused at each ref that lacks one, and an exact rename stays one", (t) => {
  const lines = Array.from(
    { length: 40 },
    (_, line) => `export const v${line} = ${line};`,
  );

  const cwd = repo(
    t,
    {
      "src/a.ts": `${lines.join("\n")}\n`,
      "src/gone.ts": "export const gone = 1;\n",
      "src/moved.ts": "export const moved = 1;\n",
    },
    {
      "src/a.ts": null,
      "src/moved.ts": null,
      "src/renamed.ts": "export const moved = 1;\n",
      "src/b.ts": `${lines.join("\n")}\nexport const more = 1;\n`,
      "src/gone.ts": null,
    },
  );

  dropObject(cwd, "main", "src/gone.ts");
  dropObject(cwd, "feature", "src/b.ts");
  const capture = capped(cwd, {});
  assert.deepEqual(
    capture.codeChanges?.map(({ path, status }) => [path, status]),
    [
      ["README.txt", "modified"],
      ["src/a.ts", "deleted"],
      ["src/b.ts", "added"],
      ["src/gone.ts", "deleted"],
      ["src/renamed.ts", "renamed"],
    ],
  );
  assert.deepEqual(
    capture.refused?.map((refusal) => [
      refusal.ref,
      refusal.file,
      "path" in refusal && refusal.path,
    ]),
    [
      ["base", "source", "src/gone.ts"],
      ["base", "change", "src/gone.ts"],
      ["head", "source", "src/b.ts"],
      ["head", "change", "src/b.ts"],
    ],
  );
  assert.doesNotThrow(() => parseCaptureArtifact(capture));
});

test("a pull request whose objects are all there never asks Git which objects are missing", (t) => {
  const cwd = repo(
    t,
    { "src/a.ts": "export const a = 1;\n" },
    { "src/a.ts": "export const a = 2;\n" },
  );

  const ran = traced(() => capped(cwd, {}));
  assert.equal(
    ran.filter((line) => /--raw|--batch-check/.test(line)).length,
    0,
  );
});

test("the suite capture behind inventory and compare stops with the sentence when a file is past the read cap", (t) => {
  const cwd = repo(t, {}, { "e2e/b.spec.ts": sized(IMPORT + e2e("big"), 201) });
  assert.throws(
    () =>
      captureSuite(
        { cwd, ref: "feature" },
        { ...CAPTURE_LIMITS, fileBytes: 200 },
      ),
    {
      message:
        "1 test file at feature is larger than capture's read of 200 bytes (e2e/b.spec.ts has 201 bytes), so capture did not read it and this record cannot show its tests.",
    },
  );
});

test("a test file that does not parse is named once, as unparsed, never as support code or deleted tests", (t) => {
  const helper = (generic: boolean) =>
    generic
      ? "const pick = <T>(items: T[]): T => items[0]!;\n"
      : "const pick = (items: string[]) => items[0]!;\n";

  const cwd = repo(
    t,
    {
      "e2e/home.spec.ts": IMPORT + helper(false) + e2e("home") + e2e("footer"),
      "e2e/later.spec.ts": IMPORT + e2e("later"),
    },
    {
      "e2e/home.spec.ts": IMPORT + helper(true) + e2e("home") + e2e("footer"),
      "e2e/later.spec.ts": `${IMPORT}${e2e("later")}const = ;\n`,
      "e2e/broken.spec.ts": `${IMPORT}test("broken", async ({ page }) => {\n`,
    },
  );

  const capture = capped(cwd, {});

  assert.deepEqual(
    capture.head.tests.map(({ path, title }) => [path, title]),
    [
      ["e2e/home.spec.ts", "home"],
      ["e2e/home.spec.ts", "footer"],
    ],
  );
  assert.deepEqual(capture.head.unparsed, [
    {
      path: "e2e/broken.spec.ts",
      line: 3,
      reason: "test file does not parse, so its tests cannot be read",
      changed: true,
      inSuite: true,
    },
    {
      path: "e2e/later.spec.ts",
      line: 3,
      reason: "test file does not parse, so its tests cannot be read",
      changed: true,
      inSuite: true,
    },
  ]);
  assert.deepEqual(
    capture.testChanges.map(({ path, status, title }) => [path, status, title]),
    [
      [
        "e2e/home.spec.ts",
        "modified",
        "Shared Playwright support code in e2e/home.spec.ts",
      ],
    ],
  );
});

test("a test file whose syntax error hides its Playwright import is named as unparsed, never as deleted tests, and a broken unit test is not named", (t) => {
  const cwd = repo(
    t,
    {
      "e2e/later.spec.ts": IMPORT + e2e("later"),
      "e2e/notes.spec.ts": IMPORT + e2e("notes"),
    },
    {
      "e2e/later.spec.ts": `/* header\n${IMPORT}${e2e("later")}`,
      "e2e/notes.spec.ts": `const intro = \`\n${IMPORT}${e2e("notes")}`,
      "src/sum.test.js":
        "// @flow\nconst sum = (a: number, b: number): number => a + b;\n",
    },
  );

  const capture = capped(cwd, {});

  assert.deepEqual(
    capture.head.unparsed?.map(({ path, reason }) => [path, reason]),
    [
      [
        "e2e/later.spec.ts",
        "test file does not parse, so its tests cannot be read",
      ],
      [
        "e2e/notes.spec.ts",
        "test file does not parse, so its tests cannot be read",
      ],
    ],
  );
  assert.deepEqual(capture.testChanges, []);
});

test("a newly ignored test file whose syntax error hides its Playwright import is still named as ignored", (t) => {
  const cwd = repo(
    t,
    { "e2e/later.spec.ts": `/* header\n${IMPORT}${e2e("later")}` },
    {
      ".behaviorproof/config.json": JSON.stringify({
        playwrightImports: ["@playwright/test"],
        ignore: ["e2e/later.spec.ts"],
      }),
    },
  );

  assert.deepEqual(capped(cwd, {}).base.newlyIgnored, [
    { path: "e2e/later.spec.ts", tests: 1 },
  ]);
});

test("a newly ignored JSX spec is read as JSX, so its Playwright import and test are still found", (t) => {
  const cwd = repo(
    t,
    {
      "e2e/view.spec.jsx": `const banner = <a href="/">Don\`t go</a>;\nconst { test } = require("@playwright/test");\n${e2e("view")}`,
    },
    {
      ".behaviorproof/config.json": JSON.stringify({
        playwrightImports: ["@playwright/test"],
        ignore: ["e2e/view.spec.jsx"],
      }),
    },
  );

  assert.deepEqual(capped(cwd, {}).base.newlyIgnored, [
    { path: "e2e/view.spec.jsx", tests: 1 },
  ]);
});

test("a changed file named like a test that yields no tests is named as unparsed with its reason, and a support file stays a support file", (t) => {
  const cwd = repo(
    t,
    {},
    {
      ".behaviorproof/config.json": JSON.stringify({
        playwrightImports: ["@playwright/test", "./fixtures"],
      }),
      "e2e/fixtures.ts":
        'import { test as base, expect } from "@playwright/test";\nexport const authedTest = base.extend({});\nexport { expect };\n',
      "e2e/admin.spec.ts":
        'import { authedTest, expect } from "./fixtures";\nauthedTest("admin opens the audit log", async ({ page }) => {\n  await page.goto("/admin");\n});\n',
      "e2e/notes.spec.ts": e2e("notes"),
      "e2e/broken.test.ts": "export const broken = true;\nconst = ;\n",
    },
  );

  const capture = capped(cwd, {});

  assert.deepEqual(capture.head.tests, []);
  assert.deepEqual(capture.head.unparsed, [
    {
      path: "e2e/admin.spec.ts",
      line: 1,
      reason:
        "no test found in this test file, so capture read no tests from it",
      changed: true,
    },
    {
      path: "e2e/broken.test.ts",
      line: 2,
      reason: "test file does not parse, so its tests cannot be read",
      changed: true,
    },
    {
      path: "e2e/notes.spec.ts",
      line: 1,
      reason:
        "test file imports no configured Playwright module, so capture read no tests from it",
      changed: true,
    },
  ]);
  assert.deepEqual(capture.base.unparsed, []);
  assert.deepEqual(
    capture.testChanges.map(({ path, status, title }) => [path, status, title]),
    [
      [
        "e2e/fixtures.ts",
        "added",
        "Shared Playwright support code in e2e/fixtures.ts",
      ],
    ],
  );
});

test("a test file whose tests stop being read still shows them as deleted, and one whose tests did not change stays a support file change", (t) => {
  const cwd = repo(
    t,
    {
      "e2e/home.spec.ts": IMPORT + e2e("home"),
      "e2e/later.spec.ts": IMPORT + e2e("later"),
    },
    {
      "e2e/home.spec.ts": `${IMPORT}const it2 = test;\nit2("home", async () => {});\n`,
      "e2e/later.spec.ts": `${IMPORT}// a comment\n${e2e("later")}`,
    },
  );

  const capture = capped(cwd, {});

  assert.deepEqual(capture.head.unparsed, []);
  assert.deepEqual(
    capture.testChanges.map(({ path, status, title }) => [path, status, title]),
    [
      ["e2e/home.spec.ts", "deleted", "home"],
      [
        "e2e/later.spec.ts",
        "modified",
        "Shared Playwright support code in e2e/later.spec.ts",
      ],
    ],
  );
});

test("an empty file named like a test is named as unparsed, and a spec that takes a renamed test function from an unconfigured fixtures module says it imports no configured module", (t) => {
  const cwd = repo(
    t,
    {},
    {
      "e2e/fixtures.ts":
        'import { test as base } from "@playwright/test";\nexport const authedTest = base.extend({});\n',
      "e2e/admin.spec.ts":
        'import { authedTest } from "./fixtures";\nauthedTest("admin opens the audit log", async ({ page }) => {\n  await page.goto("/admin");\n});\n',
      "e2e/new.spec.ts": "",
    },
  );

  const capture = capped(cwd, {});

  assert.deepEqual(capture.head.unparsed, [
    {
      path: "e2e/admin.spec.ts",
      line: 1,
      reason:
        "test file imports no configured Playwright module, so capture read no tests from it",
      changed: true,
    },
    {
      path: "e2e/new.spec.ts",
      line: 1,
      reason:
        "test file imports no configured Playwright module, so capture read no tests from it",
      changed: true,
    },
  ]);
  assert.deepEqual(
    capture.testChanges.map(({ path }) => path),
    ["e2e/fixtures.ts"],
  );
});

test("a changed test file outside e2e/ that imports an unconfigured Playwright library is named as unread with the import to configure, and a unit test stays out", (t) => {
  const browserTest = `import { test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";

test("saving a note shows it in the list", async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto("http://localhost:4173/");
  await page.getByRole("button", { name: "Save" }).click();
  assert.equal(await page.getByText("Saved").count(), 1);
  await browser.close();
});
`;

  const base = {
    // Keep the helper's README unchanged without adding config.
    "README.txt": "head\n",
    "src/app.ts": 'export const label = "Save";\n',
    "tests/notes-browser.test.ts": browserTest,
    "src/math.test.ts":
      'import { test } from "vitest";\ntest("adds", () => {});\n',
  };

  const head = {
    "src/app.ts": 'export const label = "Save note";\n',
    "tests/notes-browser.test.ts": `${browserTest}\ntest("a new note starts empty", () => {});\n`,
    "tests/drafts-browser.test.ts": browserTest,
    "src/math.test.ts":
      'import { test } from "vitest";\ntest("adds two", () => {});\n',
  };

  const cwd = repo(t, base, head);
  const capture = capped(cwd, {});

  const reason =
    "test file imports playwright, which playwrightImports does not list, so capture read no tests from it; add playwright to playwrightImports to read them";

  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
  );

  const record = renderReport(report, { enforcement: "blocking" });

  assert.deepEqual(capture.testChanges, []);
  assert.deepEqual(capture.head.unparsed, [
    { path: "tests/drafts-browser.test.ts", line: 1, reason, changed: true },
    { path: "tests/notes-browser.test.ts", line: 1, reason, changed: true },
  ]);
  assert.deepEqual(capture.codeChanges, [
    { path: "src/app.ts", status: "modified" },
  ]);
  assert.notEqual(record, "Production code changed; no E2E proof changed.");
  assert.ok(
    !record.includes("Production code changed; no E2E proof changed."),
    record,
  );
  assert.ok(
    record.includes("**2 test files unread · 1 app file changed**"),
    record,
  );
  assert.ok(
    record.includes(
      `- \`tests/notes-browser.test.ts:1\` — ${reason} · **undeclared**`,
    ),
    record,
  );
  assert.deepEqual(report.hardFailureReasons, [
    'Changed test file tests/drafts-browser.test.ts has no tests capture can read, and the PR description does not declare it under "E2E support changes".',
    'Changed test file tests/notes-browser.test.ts has no tests capture can read, and the PR description does not declare it under "E2E support changes".',
  ]);

  const configured = repo(
    t,
    {
      ...base,
      ".behaviorproof/config.json": JSON.stringify({
        playwrightImports: ["@playwright/test", "playwright"],
      }),
    },
    head,
  );

  const configuredCapture = capped(configured, {});
  assert.deepEqual(configuredCapture.head.unparsed, []);
  // Configuring Playwright admits the browser tests, not the plain test.
  assert.deepEqual(
    configuredCapture.head.tests.map(({ path, title }) => [path, title]),
    [
      ["tests/drafts-browser.test.ts", "saving a note shows it in the list"],
      ["tests/notes-browser.test.ts", "saving a note shows it in the list"],
    ],
  );
});

test("unconfigured Playwright imports name renamed tests and tests in e2e/, while deleted, dynamic, broken and other browser tests stay out", (t) => {
  const browserTest =
    'import { test } from "node:test";\nimport { chromium } from "playwright-core";\ntest("a note is saved", async () => { await chromium.launch(); });\n';

  const cwd = repo(
    t,
    {
      "tests/old.test.ts": browserTest,
      "tests/deleted.test.ts": browserTest.replace(
        "a note is saved",
        "a draft is saved",
      ),
    },
    {
      "tests/old.test.ts": null,
      "tests/renamed.test.ts": browserTest,
      "tests/deleted.test.ts": null,
      "e2e/notes.spec.ts": browserTest.replace("playwright-core", "playwright"),
      "tests/dynamic.test.ts":
        'const { chromium } = await import("playwright");\n',
      "tests/broken.test.ts": `${browserTest}const = ;\n`,
      "tests/puppeteer.test.ts": 'import browser from "puppeteer";\n',
      "tests/selenium.test.ts":
        'import { Builder } from "selenium-webdriver";\n',
      "tests/quoted.test.ts":
        "const source = 'import { chromium } from \"playwright\";';\n",
    },
  );

  assert.ok(
    git(cwd, "diff", "--name-status", "-M", "main", "feature").includes(
      "R100\ttests/old.test.ts\ttests/renamed.test.ts",
    ),
  );
  const capture = capped(cwd, {});
  assert.deepEqual(capture.testChanges, []);
  assert.deepEqual(capture.head.unparsed, [
    {
      path: "e2e/notes.spec.ts",
      line: 1,
      reason:
        "test file imports playwright, which playwrightImports does not list, so capture read no tests from it; add playwright to playwrightImports to read them",
      changed: true,
    },
    {
      path: "tests/renamed.test.ts",
      line: 1,
      reason:
        "test file imports playwright-core, which playwrightImports does not list, so capture read no tests from it; add playwright-core to playwrightImports to read them",
      changed: true,
    },
  ]);
  const suite = captureSuite({ cwd, ref: "feature" });
  assert.deepEqual(suite.tests, []);
  assert.deepEqual(suite.unparsed, []);
});

test("the suite capture counts test files that import an unconfigured Playwright library, by library", (t) => {
  const browserTest = (library: string) =>
    `import { test } from "node:test";\nimport assert from "node:assert/strict";\nimport { chromium } from "${library}";\ntest("saving a note shows it in the list", async () => {\n  const page = await (await chromium.launch()).newPage();\n  await page.getByRole("button", { name: "Save" }).click();\n  assert.equal(await page.getByText("Saved").count(), 1);\n});\n`;

  const files = {
    "tests/notes-browser.test.ts": browserTest("playwright"),
    "tests/drafts-browser.test.ts": browserTest("playwright"),
    "tests/launch.test.ts": browserTest("playwright-core"),
    // An import inside a string is not an import.
    "tests/quoted.test.ts":
      "const source = 'import { chromium } from \"playwright\";';\n",
    // Dynamic imports are outside this hint's scope.
    "tests/dynamic.test.ts":
      'const { chromium } = await import("playwright");\n',
    "src/math.test.ts":
      'import { test } from "vitest";\ntest("adds", () => {});\n',
  };

  const suite = captureSuite({ cwd: repo(t, {}, files), ref: "feature" });
  assert.deepEqual(suite.tests, []);
  assert.deepEqual(suite.unparsed, []);
  assert.deepEqual(suite.unconfiguredImports, [
    { library: "playwright", files: 2 },
    { library: "playwright-core", files: 1 },
  ]);

  const configured = captureSuite({
    cwd: repo(
      t,
      {},
      {
        ...files,
        ".behaviorproof/config.json": JSON.stringify({
          playwrightImports: ["@playwright/test", "playwright"],
        }),
      },
    ),
    ref: "feature",
  });

  assert.equal(configured.tests.length, 2);
  assert.deepEqual(configured.unconfiguredImports, [
    { library: "playwright-core", files: 1 },
  ]);

  const allConfigured = captureSuite({
    cwd: repo(
      t,
      {},
      {
        ...files,
        ".behaviorproof/config.json": JSON.stringify({
          playwrightImports: [
            "@playwright/test",
            "playwright",
            "playwright-core",
          ],
        }),
      },
    ),
    ref: "feature",
  });

  assert.equal(allConfigured.tests.length, 3);
  assert.equal("unconfiguredImports" in allConfigured, false);
});

// The record a spec-only pull request gets, from capture through policy
// (.agents/ARCHITECTURE.md, "Production code"). Approval clears it, as it
// clears a changed test file that does not parse.
test("a pull request that changes only a test file capture reads no tests from says a test file is unread, must declare it as a support file was, and then waits for approval", (t) => {
  const fixtures =
    'import { test as base, expect } from "@playwright/test";\nexport const authedTest = base.extend({});\nexport { expect };\n';

  const spec = (assertion: string) =>
    `import { authedTest, expect } from "./fixtures";\nauthedTest("admin opens the audit log", async ({ page }) => {\n  await page.goto("/admin");\n${assertion}});\n`;

  const base = {
    ".behaviorproof/config.json": JSON.stringify({
      playwrightImports: ["@playwright/test", "./fixtures"],
      ignore: ["README.txt"],
    }),
    "e2e/fixtures.ts": fixtures,
    "e2e/admin.spec.ts": spec(
      '  await expect(page.getByText("Audit")).toBeVisible();\n',
    ),
  };

  const reason =
    "no test found in this test file, so capture read no tests from it";

  for (const [head, path] of [
    [{ "e2e/admin.spec.ts": spec("") }, "e2e/admin.spec.ts"],
    [
      { "e2e/admin.spec.ts": null, "e2e/admin-audit.spec.ts": spec("") },
      "e2e/admin-audit.spec.ts",
    ],
  ] as const) {
    const cwd = repo(t, base, head);
    // Undeclared, the deleted assertion is a hard failure, as it was on main
    // when the file read as a support file.
    const capture = capped(cwd, {});

    const report = createBehaviourReport(
      capture,
      reviewDeterministically(capture),
    );

    const record = renderReport(report, { enforcement: "blocking" });

    assert.deepEqual(capture.testChanges, [], path);
    assert.deepEqual(
      capture.head.unparsed,
      [{ path, line: 1, reason, changed: true }],
      path,
    );
    assert.deepEqual(
      report.hardFailureReasons,
      [
        `Changed test file ${path} has no tests capture can read, and the PR description does not declare it under "E2E support changes".`,
      ],
      path,
    );
    assert.ok(
      record.includes(
        "\n**Behaviour change is not established: BehaviorProof could not read all the evidence.** · blocking: cannot be approved until repaired\n",
      ),
      record,
    );
    assert.match(
      record,
      /^- \*\*Change counts:\*\* \*\*1 test file unread\*\*$/m,
    );
    assert.ok(
      record.includes(
        `> - **1 unread test file not declared in the PR description:** \`${path}\`.\n`,
      ),
      record,
    );
    assert.ok(
      record.includes(`  - \`${path}:1\` — ${reason} · **undeclared**\n`),
      record,
    );

    // Declared under "E2E support changes", it waits for approval.
    const declared = captureRepository(
      {
        cwd,
        baseRef: "main",
        headRef: "feature",
        prBody: `## Behaviour changes\n\nNone\n\n## E2E support changes\n\n- \`${path}\` moves the audit check to a shared helper.`,
      },
      CAPTURE_LIMITS,
    );

    const declaredReport = createBehaviourReport(
      declared,
      reviewDeterministically(declared),
    );

    const declaredRecord = renderReport(declaredReport, {
      enforcement: "blocking",
    });

    assert.deepEqual(declaredReport.hardFailureReasons, [], path);
    assert.equal(declaredReport.reviewRequired, true, path);
    assert.ok(
      declaredRecord.includes(
        "\n**Behaviour change is not established: BehaviorProof could not read all the evidence.** · blocking: waiting for approval\n",
      ),
      declaredRecord,
    );
    assert.ok(
      declaredRecord.includes(`  - \`${path}:1\` — ${reason}\n`),
      declaredRecord,
    );
  }
});

// A spec whose text names the configured import is read as a test file even
// when it does not parse. A change to one is still a changed test file
// capture could not read, whichever path named it. The suite capture
// names it too, so the whole-suite count and the inventory keep it, and, as
// on main, it waits for approval with no declaration.
test("a pull request that changes only a test file that does not parse, and names the configured import, says a test file is unread", (t) => {
  const spec = IMPORT + e2e("home") + e2e("footer") + e2e("about");
  const broken = `${spec}const = ;\n`;
  const reason = "test file does not parse, so its tests cannot be read";

  // Only the spec changes: the config keeps the helper's README out.
  const config = JSON.stringify({
    playwrightImports: ["@playwright/test"],
    ignore: ["README.txt"],
  });

  // Modified, renamed, and added.
  for (const [base, head, path] of [
    [spec, { "e2e/home.spec.ts": broken }, "e2e/home.spec.ts"],
    [
      spec,
      { "e2e/home.spec.ts": null, "e2e/start.spec.ts": broken },
      "e2e/start.spec.ts",
    ],
    [null, { "e2e/home.spec.ts": broken }, "e2e/home.spec.ts"],
  ] as const) {
    const cwd = repo(
      t,
      {
        ".behaviorproof/config.json": config,
        ...(base ? { "e2e/home.spec.ts": base } : {}),
      },
      head,
    );

    const capture = capped(cwd, {});

    const report = createBehaviourReport(
      capture,
      reviewDeterministically(capture),
    );

    const record = renderReport(report, { enforcement: "blocking" });
    const suite = captureSuite({ cwd, ref: "feature" });

    assert.ok(
      record.includes(
        "\n**Behaviour change is not established: BehaviorProof could not read all the evidence.** · blocking: waiting for approval\n",
      ),
      record,
    );
    assert.match(
      record,
      /^- \*\*Change counts:\*\* \*\*1 test file unread\*\*$/m,
    );
    assert.deepEqual(
      capture.head.unparsed,
      [{ path, line: 5, reason, changed: true, inSuite: true }],
      path,
    );
    assert.deepEqual(capture.testChanges, [], path);
    assert.deepEqual(report.hardFailureReasons, [], path);
    assert.ok(record.includes(`  - \`${path}:5\` — ${reason}\n`), record);
    assert.equal(report.summary.suite?.unread, suite.unparsed!.length, path);
    assert.ok(record.includes(" · 1 unread — see `inventory.md`"), record);
    assert.equal(renderInventory(capture.head), renderInventory(suite), path);
  }

  // A pull request that leaves the broken spec alone changes nothing in it.
  const cwd = repo(
    t,
    { ".behaviorproof/config.json": config, "e2e/home.spec.ts": broken },
    {},
  );

  const capture = capped(cwd, {});

  const record = renderReport(
    createBehaviourReport(capture, reviewDeterministically(capture)),
    { enforcement: "blocking" },
  );

  assert.deepEqual(capture.head.unparsed, [
    { path: "e2e/home.spec.ts", line: 5, reason },
  ]);
  assert.ok(!record.includes("test file unread"), record);
});

test("standing unread entries stay out of the changed unread test list", (t) => {
  const spec = (assertion: string) =>
    `import { authedTest, expect } from "./fixtures";\nauthedTest("admin opens the audit log", async ({ page }) => {\n  await page.goto("/admin");\n${assertion}});\n`;

  // Twelve dynamic titles, each an unread entry at the base and the head.
  const standing = `import { test } from "@playwright/test";\n${Array.from(
    { length: 12 },
    (_, n) =>
      `for (const n of rows${n}) test(n, async ({ page }) => { await page.goto("/"); });`,
  ).join("\n")}\n`;

  const cwd = repo(
    t,
    {
      ".behaviorproof/config.json": JSON.stringify({
        playwrightImports: ["@playwright/test", "./fixtures"],
        ignore: ["README.txt"],
      }),
      "e2e/a-rows.spec.ts": standing,
      "e2e/fixtures.ts":
        'import { test as base, expect } from "@playwright/test";\nexport const authedTest = base.extend({});\nexport { expect };\n',
      "e2e/admin.spec.ts": spec(
        '  await expect(page.getByText("Audit")).toBeVisible();\n',
      ),
    },
    { "e2e/admin.spec.ts": spec("") },
  );

  const capture = capped(cwd, {});

  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
  );

  const record = renderReport(report, { enforcement: "blocking" });

  assert.equal(report.unparsed.length, 13);

  const unread = record
    .slice(record.indexOf("- **Unread test entries:**"))
    .split("\n")
    .slice(1, 15);

  assert.equal(
    unread[0],
    "  - `e2e/admin.spec.ts:1` — no test found in this test file, so capture read no tests from it · **undeclared**",
  );
  assert.doesNotMatch(record, /a-rows.spec.ts|…and/);
  assert.match(record, /12 unread/);
  assert.ok(
    record.includes("blocking: cannot be approved until repaired"),
    record,
  );
});

// The exception ARCHITECTURE names: a file named like a test whose only
// tests capture cannot read, a dynamic title say, keeps those entries and is
// still a support file change. Whether it should be is an open question.
const rows = (list: string) =>
  `${IMPORT}for (const n of ${list}) {\n  test("row " + n, async ({ page }) => { await page.goto("/"); });\n}\n`;

test("a changed file named like a test whose only test has a dynamic title keeps that entry and is still a support file change", (t) => {
  const cwd = repo(
    t,
    { "e2e/rows.spec.ts": rows("[1]") },
    { "e2e/rows.spec.ts": rows("[1, 2]") },
  );

  const capture = capped(cwd, {});

  assert.equal(capture.head.unparsed!.length, 1);
  assert.equal(capture.head.unparsed![0]!.path, "e2e/rows.spec.ts");
  assert.equal(capture.head.unparsed![0]!.changed, undefined);
  assert.deepEqual(
    capture.testChanges.map(({ path, status, title }) => [path, status, title]),
    [
      [
        "e2e/rows.spec.ts",
        "modified",
        "Shared Playwright support code in e2e/rows.spec.ts",
      ],
    ],
  );
});

// The record a pull request gets, from capture through policy.
const recordOf = (cwd: string) => {
  const capture = capped(cwd, {});

  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
  );

  return {
    capture,
    report,
    record: renderReport(report, { enforcement: "blocking" }),
  };
};

test("a test file whose only tests have dynamic titles at the base and none at the head stays a support file change, and JSON keeps the base entry", (t) => {
  // The shared lines let Git pair the rename.
  const rows =
    'export const rows = [\n  "open the admin page",\n  "read every row of the audit log",\n  "sort the rows by date",\n  "filter the rows by user",\n  "close the admin page",\n];\n';

  const dynamic = `import { test } from "@playwright/test"; for (const n of rows) test(n, async () => {});\n${rows}`;
  const importOnly = `import { test } from "@playwright/test";\n${rows}`;

  for (const [head, path, status] of [
    [{ "e2e/d.spec.ts": importOnly }, "e2e/d.spec.ts", "modified"],
    [{ "e2e/d.spec.ts": rows }, "e2e/d.spec.ts", "modified"],
    [
      { "e2e/d.spec.ts": null, "e2e/rows.spec.ts": importOnly },
      "e2e/rows.spec.ts",
      "renamed",
    ],
  ] as const) {
    const { capture, report, record } = recordOf(
      repo(t, { "e2e/d.spec.ts": dynamic }, head),
    );

    assert.deepEqual(capture.head.unparsed, [], path);
    assert.deepEqual(
      capture.testChanges.map((change) => [change.path, change.status]),
      [[path, status]],
      path,
    );
    assert.equal(report.hardFailureReasons.length, 1, path);
    assert.ok(
      record.includes("\n- **Change counts:** **1 test helper changed · "),
      record,
    );
    assert.ok(
      record.includes(" · blocking: cannot be approved until repaired\n"),
      record,
    );
    assert.ok(report.unparsed.some((entry) => entry.path === "e2e/d.spec.ts"));
    assert.doesNotMatch(record, /Unread test entries/);
  }
});

test("a deleted test file that yields no tests is still a deleted support file, and must be declared", (t) => {
  const { capture, report, record } = recordOf(
    repo(
      t,
      {
        ".behaviorproof/config.json": JSON.stringify({
          playwrightImports: ["@playwright/test", "./fixtures"],
        }),
        "e2e/fixtures.ts":
          'import { test as base } from "@playwright/test";\nexport const authedTest = base.extend({});\n',
        "e2e/admin.spec.ts":
          'import { authedTest } from "./fixtures";\nauthedTest("admin opens the audit log", async ({ page }) => {\n  await page.goto("/admin");\n});\n',
      },
      { "e2e/admin.spec.ts": null },
    ),
  );

  assert.deepEqual(capture.base.unparsed, []);
  assert.deepEqual(capture.head.unparsed, []);
  assert.equal(report.hardFailureReasons.length, 1);
  assert.ok(
    record.includes("\n- `e2e/admin.spec.ts` (deleted) · **undeclared**\n"),
    record,
  );
  assert.ok(!record.includes("test file unread"), record);
});

test("a renamed test file that yields no tests at either ref is named at its new path, once", (t) => {
  const spec = (title: string) =>
    `import { test } from "@playwright/test";\nexport const steps = [\n  "open the admin page",\n  "read the audit log",\n  ${JSON.stringify(title)},\n];\n`;

  const { capture, record } = recordOf(
    repo(
      t,
      { "e2e/admin.spec.ts": spec("close it") },
      {
        "e2e/admin.spec.ts": null,
        "e2e/audit.spec.ts": spec("close the log"),
      },
    ),
  );

  assert.deepEqual(capture.testChanges, []);
  assert.deepEqual(capture.base.unparsed, []);
  assert.deepEqual(capture.head.unparsed, [
    {
      path: "e2e/audit.spec.ts",
      line: 1,
      reason:
        "no test found in this test file, so capture read no tests from it",
      changed: true,
    },
  ]);
  assert.ok(record.includes("**1 test file unread · "), record);
});

test("the whole-suite unread count leaves out a changed test file with no tests, so it matches the suite capture at the same ref", (t) => {
  const cwd = repo(
    t,
    { "e2e/rows.spec.ts": rows("[1]") },
    {
      "e2e/utils.test.ts":
        'import { it, expect } from "vitest";\nit("adds", () => expect(1 + 1).toBe(2));\n',
    },
  );

  const { capture, report, record } = recordOf(cwd);
  const suite = captureSuite({ cwd, ref: "feature" });

  assert.equal(capture.head.unparsed!.length, 2);
  assert.equal(suite.unparsed!.length, 1);
  assert.equal(report.summary.suite?.unread, suite.unparsed!.length);
  assert.ok(record.includes(" · 1 unread — see `inventory.md`"), record);
});

test("the report's inventory matches the standalone inventory at the same head, without a changed test file with no tests", (t) => {
  const cwd = repo(
    t,
    { "e2e/rows.spec.ts": rows("[1]") },
    {
      "e2e/utils.test.ts":
        'import { it, expect } from "vitest";\nit("adds", () => expect(1 + 1).toBe(2));\n',
    },
  );

  const out = tempDir(t, "behaviorproof-unread-cli-");

  const cli = (...args: string[]) =>
    spawnSync(process.execPath, ["--import", "tsx", "src/cli.ts", ...args], {
      cwd: path.resolve("."),
      encoding: "utf8",
    });

  const captured = cli(
    "capture",
    "--cwd",
    cwd,
    "--base",
    "main",
    "--head",
    "feature",
    "--out",
    path.join(out, "capture.json"),
  );

  assert.equal(captured.status, 0, captured.stderr);

  const reported = cli(
    "report",
    "--capture",
    path.join(out, "capture.json"),
    "--agent",
    "none",
    "--out",
    path.join(out, "report"),
  );

  assert.equal(reported.status, 0, reported.stderr);

  const inventoried = cli(
    "inventory",
    "--cwd",
    cwd,
    "--ref",
    "feature",
    "--out",
    path.join(out, "standalone.md"),
  );

  assert.equal(inventoried.status, 0, inventoried.stderr);

  const linked = readFileSync(path.join(out, "report", "inventory.md"), "utf8");
  const record = readFileSync(path.join(out, "report", "report.md"), "utf8");
  assert.equal(linked, readFileSync(path.join(out, "standalone.md"), "utf8"));
  assert.ok(linked.includes(" · 1 entry unread"), linked);
  assert.ok(linked.includes("## Unread entries — 1\n"), linked);
  assert.ok(record.includes(" · 1 unread — see `inventory.md`"), record);
});

test("a test file whose test titles loop over an empty list says so at the call, not that it has no test call", (t) => {
  const cwd = repo(
    t,
    {},
    {
      "e2e/roles.spec.ts": `${IMPORT}const roles: string[] = [];\nfor (const role of roles) {\n  test(\`visitor with \${role} sees the home page\`, async ({ page }) => { await page.goto("/"); });\n}\n`,
      "e2e/teams.spec.ts": `${IMPORT}for (const team of []) {\n  test.describe(\`team \${team}\`, () => {\n    test("opens", async ({ page }) => { await page.goto("/"); });\n  });\n}\n`,
    },
  );

  const { capture, record } = recordOf(cwd);

  const reason =
    "test title loops over an empty list, so capture read no tests from this test file";

  assert.deepEqual(capture.head.unparsed, [
    { path: "e2e/roles.spec.ts", line: 4, reason, changed: true },
    { path: "e2e/teams.spec.ts", line: 3, reason, changed: true },
  ]);
  assert.deepEqual(capture.testChanges, []);
  assert.ok(record.includes(`- \`e2e/roles.spec.ts:4\` — ${reason}`), record);
  assert.ok(record.includes("**2 test files unread"), record);
});

// A file named like a test with no configured import is read for its reason
// only within the line cap, so its entry can never name a line past it.
test("a test file with no configured import past the line cap is counted, not listed with a line past the cap", (t) => {
  const cwd = repo(
    t,
    {},
    { "e2e/large.spec.ts": "\n".repeat(9) + "const =;\n" },
  );

  const capture = capped(cwd, { lines: 9 });

  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
  );

  const record = renderReport(report, { enforcement: "blocking" });

  assert.doesNotThrow(() =>
    parseCaptureArtifact(JSON.parse(JSON.stringify(capture))),
  );
  assert.deepEqual(capture.head.unparsed, []);
  assert.deepEqual(capture.testChanges, []);
  assert.deepEqual(capture.overCaps, [
    { list: "headTestFiles", field: "lines", found: 10, cap: 9, dropped: 1 },
  ]);
  assert.ok(
    record.includes(
      "1 test file at the head ref has more than 9 lines (the most is 10), so capture did not read it and this record cannot show its tests.",
    ),
    record,
  );

  // At the cap, a syntax error at the end of the file sits on the empty line
  // after the last line break, one past the count.
  const atCap = repo(
    t,
    {},
    { "e2e/end.spec.ts": "\n".repeat(8) + "function a() {\n" },
  );

  const ended = capped(atCap, { lines: 9 });

  const endedRecord = renderReport(
    createBehaviourReport(ended, reviewDeterministically(ended)),
    { enforcement: "blocking" },
  );

  assert.doesNotThrow(() =>
    parseCaptureArtifact(JSON.parse(JSON.stringify(ended))),
  );
  assert.deepEqual(ended.head.unparsed, []);
  assert.deepEqual(ended.testChanges, []);
  assert.deepEqual(ended.overCaps, [
    { list: "headTestFiles", field: "lines", found: 10, cap: 9, dropped: 1 },
  ]);
  assert.ok(
    endedRecord.includes(
      "1 test file at the head ref has more than 9 lines (the most is 10), so capture did not read it and this record cannot show its tests.",
    ),
    endedRecord,
  );
});

test("a test file that names the configured import and ends in a syntax error at the line cap is counted, not listed with a line past the cap", (t) => {
  const atCap = repo(
    t,
    {},
    {
      "e2e/end.spec.ts":
        "\n".repeat(7) +
        'import { test } from "@playwright/test";\nfunction a() {\n',
    },
  );

  const capture = capped(atCap, { lines: 9 });

  const record = renderReport(
    createBehaviourReport(capture, reviewDeterministically(capture)),
    { enforcement: "blocking" },
  );

  assert.doesNotThrow(() =>
    parseCaptureArtifact(JSON.parse(JSON.stringify(capture))),
  );
  assert.deepEqual(capture.head.unparsed, []);
  assert.deepEqual(capture.testChanges, []);
  assert.deepEqual(capture.overCaps, [
    { list: "headTestFiles", field: "lines", found: 10, cap: 9, dropped: 1 },
  ]);
  assert.ok(
    record.includes(
      "1 test file at the head ref has more than 9 lines (the most is 10), so capture did not read it and this record cannot show its tests.",
    ),
    record,
  );

  // One line shorter, the syntax error is within the cap and is named.
  const under = repo(
    t,
    {},
    {
      "e2e/end.spec.ts":
        "\n".repeat(6) +
        'import { test } from "@playwright/test";\nfunction a() {\n',
    },
  );

  const read = capped(under, { lines: 9 });
  assert.deepEqual(
    read.head.unparsed!.map(({ path, line, reason }) => [path, line, reason]),
    [
      [
        "e2e/end.spec.ts",
        9,
        "test file does not parse, so its tests cannot be read",
      ],
    ],
  );
});

test("changing an assertion inside a dynamic test cannot confirm none", (t) => {
  const path = "e2e/dynamic.spec.ts";

  const source = `${IMPORT}test(process.env.TITLE, async ({ page }) => {
    await page.goto('/checkout');
    await expect(page.getByText('before')).toBeVisible();
  });`;

  const cwd = repo(
    t,
    { [path]: source },
    { [path]: source.replace("'before'", "'after'") },
  );

  const input = captureRepository({
    cwd,
    baseRef: "main",
    headRef: "feature",
    prBody: "## Behaviour changes\n\nNone",
  });

  const record = renderReport(
    createBehaviourReport(input, reviewDeterministically(input)),
  );

  assert.match(
    record,
    /^\*\*Behaviour change is not established: BehaviorProof could not read all the evidence\.\*\*/m,
  );
});

test.for([false, true])(
  "a test file cap blocks agreement even if no test file changed (%s)",
  (changed, t) => {
    const path = "e2e/first.spec.ts";
    const workflow = ".github/workflows/ci.yml";

    const cwd = repo(
      t,
      {
        ".behaviorproof/config.json": JSON.stringify({
          ignore: ["README.txt"],
        }),
        [path]: IMPORT + e2e("first"),
        "e2e/second.spec.ts": IMPORT + e2e("second"),
        [workflow]: "name: before\n",
      },
      changed
        ? { [path]: IMPORT + e2e("changed") }
        : { [workflow]: "name: after\n" },
    );

    const input = capped(cwd, { testFiles: 1 });
    input.prBody = "## Behaviour changes\n\nNone";

    const record = renderReport(
      createBehaviourReport(input, reviewDeterministically(input)),
    );

    assert.match(record, /^\*\*Behaviour change is not established:/m);
  },
);
