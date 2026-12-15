// The caps capture can only check after reading (see
// .agents/ARCHITECTURE.md, "What capture can only count after reading").
// Small caps reach each boundary cheaply. Production never passes limits;
// test/capture.test.ts holds that.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "vitest";

import { parseCaptureArtifact } from "../src/artifact.js";
import {
  CAPTURE_LIMITS,
  captureRepository,
  captureSuite,
  type CaptureLimits,
} from "../src/capture.js";
import { gitReads } from "./git-reads.js";
import { tempDir } from "./temp-dir.js";

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

// One base commit and one head commit on `feature`. A null in `head` deletes
// the file. `unwritable` paths are too long for the file system, so they are
// added to the head commit through the index alone.
function repo(
  t: TestContext,
  base: Record<string, string>,
  head: Record<string, string | null>,
  unwritable: Record<string, string> = {},
): string {
  const cwd = tempDir(t, "behaviorproof-fit-");
  git(cwd, "init", "-b", "main");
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
  git(cwd, "commit", "-m", "base");
  git(cwd, "switch", "-c", "feature");

  for (const [file, content] of Object.entries(head)) {
    if (content === null) git(cwd, "rm", "-q", file);
    else write(file, content);
  }

  git(cwd, "add", "-A");

  for (const [file, content] of Object.entries(unwritable)) {
    const blob = execFileSync("git", ["hash-object", "-w", "--stdin"], {
      cwd,
      input: content,
      encoding: "utf8",
    }).trim();

    git(cwd, "update-index", "--add", "--cacheinfo", `100644,${blob},${file}`);
  }

  git(cwd, "commit", "--allow-empty", "-m", "head");

  return cwd;
}

const capped = (
  cwd: string,
  limits: Partial<CaptureLimits>,
  prBody = "",
  headRef = "feature",
) =>
  captureRepository(
    { cwd, baseRef: "main", headRef, prBody },
    { ...CAPTURE_LIMITS, ...limits },
  );

// The paths asked of Git, without their refs.
function pathsRead(run: () => void): string[] {
  return gitReads(run).asked.map((asked) =>
    asked.slice(asked.indexOf(":") + 1),
  );
}

const IMPORT = 'import { test, expect } from "@playwright/test";\n';

const e2e = (title: string, body = 'await page.goto("/");') =>
  `test(${JSON.stringify(title)}, async ({ page }) => { ${body} });\n`;

const suiteOf = (count: number, prefix = "case") =>
  IMPORT +
  Array.from({ length: count }, (_, index) => e2e(`${prefix} ${index}`)).join(
    "",
  );

const spec = (lines: string[]) =>
  `# Joining\n\n## Behaviours\n\n${lines.map((line) => `- ${line}`).join("\n")}\n`;

const behaviour = (key: string, given = "a session") =>
  `\`${key}\`: Given ${given}, when the user joins, then the session is live`;

const entry = (key: string) => ({
  key,
  feature: "Joining",
  given: "a session",
  when: "the user joins",
  then: ["the session is live"],
  testIds: [],
});

const marker = (text: string) =>
  `… [cut from ${text.length.toLocaleString("en-GB")} characters, sha256 ${createHash("sha256").update(text).digest("hex").slice(0, 12)}]`;

// --- Lists: keep the first entries up to the cap, count the rest ---

test("the tests at each ref: at the cap all are kept, one over and the first are kept with a count", (t) => {
  const at = capped(repo(t, {}, { "e2e/a.spec.ts": suiteOf(3) }), {
    refEntries: 3,
  });

  assert.equal(at.head.tests.length, 3);
  assert.equal("overCaps" in at, false);

  const over = capped(
    repo(
      t,
      { "e2e/b.spec.ts": suiteOf(4, "old") },
      {
        "e2e/a.spec.ts": suiteOf(4),
        "e2e/b.spec.ts": null,
      },
    ),
    { refEntries: 3 },
  );

  assert.deepEqual(
    over.head.tests.map((fact) => fact.title),
    ["case 0", "case 1", "case 2"],
  );
  assert.equal(over.base.tests.length, 3);
  assert.deepEqual(over.overCaps, [
    { list: "baseTests", found: 4, cap: 3 },
    { list: "headTests", found: 4, cap: 3 },
  ]);
});

test("the unreadable test entries: at the cap all are kept, one over and the first are kept with a count", (t) => {
  const dynamic = (count: number) =>
    IMPORT +
    "const name = process.env.NAME;\n" +
    Array.from(
      { length: count },
      (_, index) =>
        `test(\`\${name} ${index}\`, async ({ page }) => { await page.goto("/"); });\n`,
    ).join("");

  const at = capped(repo(t, {}, { "e2e/a.spec.ts": dynamic(3) }), {
    refEntries: 3,
  });

  assert.equal(at.head.unparsed?.length, 3);
  assert.equal("overCaps" in at, false);

  const over = capped(repo(t, {}, { "e2e/a.spec.ts": dynamic(4) }), {
    refEntries: 3,
  });

  assert.equal(over.head.unparsed?.length, 3);
  assert.deepEqual(over.overCaps, [{ list: "headUnparsed", found: 4, cap: 3 }]);

  const empty = capped(
    repo(
      t,
      {},
      { "e2e/a.spec.ts": dynamic(3), "e2e/b.spec.ts": "export {};\n" },
    ),
    { refEntries: 3 },
  );

  assert.deepEqual(
    empty.head.unparsed?.map(({ path }) => path),
    ["e2e/a.spec.ts", "e2e/a.spec.ts", "e2e/a.spec.ts"],
  );
  assert.deepEqual(empty.overCaps, [
    { list: "headUnparsed", found: 4, cap: 3 },
  ]);
});

test("the committed catalogue: at the cap every entry is kept, one over and the first are kept with a count", (t) => {
  const catalogue = (count: number) =>
    JSON.stringify(
      Array.from({ length: count }, (_, index) => entry(`k${index}`)),
    );

  const at = capped(
    repo(t, {}, { ".behaviorproof/catalogue.json": catalogue(3) }),
    { refEntries: 3 },
  );

  assert.equal(at.head.catalogue?.length, 3);
  assert.equal("overCaps" in at, false);

  const over = capped(
    repo(t, {}, { ".behaviorproof/catalogue.json": catalogue(4) }),
    { refEntries: 3 },
  );

  assert.deepEqual(
    over.head.catalogue?.map((item) => item.key),
    ["k0", "k1", "k2"],
  );
  assert.deepEqual(over.overCaps, [
    { list: "headCatalogue", found: 4, cap: 3 },
  ]);
});

test("the stated behaviours and unread spec entries: at the cap all are kept, one over and the first are kept with a count", (t) => {
  const stated = (count: number) =>
    Array.from({ length: count }, (_, index) => behaviour(`k${index}`));

  const unread = (count: number) =>
    Array.from({ length: count }, (_, index) => `not an entry ${index}`);

  const at = capped(
    repo(
      t,
      {},
      {
        ".behaviorproof/specs/a.md": spec([...stated(3), ...unread(3)]),
      },
    ),
    { refEntries: 3 },
  );

  assert.equal(at.head.specs?.length, 3);
  assert.equal(at.head.unreadSpecs?.length, 3);
  assert.equal("overCaps" in at, false);

  const over = capped(
    repo(
      t,
      {},
      {
        ".behaviorproof/specs/a.md": spec([...stated(4), ...unread(4)]),
      },
    ),
    { refEntries: 3 },
  );

  assert.deepEqual(
    over.head.specs?.map((item) => item.key),
    ["k0", "k1", "k2"],
  );
  assert.equal(over.head.unreadSpecs?.length, 3);
  assert.deepEqual(over.overCaps, [
    { list: "headSpecs", found: 4, cap: 3 },
    { list: "headUnreadSpecs", found: 4, cap: 3 },
  ]);
});

test("the pull request description: at the cap it travels, one over and it is left out with a count", (t) => {
  const cwd = repo(t, {}, { "src/app.ts": "export const app = 1;\n" });
  assert.equal(capped(cwd, { prBody: 10 }, "0123456789").prBody, "0123456789");
  const over = capped(cwd, { prBody: 10 }, "0123456789!");
  assert.equal(over.prBody, "");
  assert.deepEqual(over.overCaps, [{ list: "prBody", found: 11, cap: 10 }]);
});

// --- Fields that feed proof: the entry is left out, with a count ---

test("a test's step at the text cap travels, one over and the test is left out with a count", (t) => {
  const step = (length: number) =>
    `await test.step(${JSON.stringify("s".repeat(length))}, async () => { await page.goto("/"); });`;

  const at = capped(
    repo(t, {}, { "e2e/a.spec.ts": IMPORT + e2e("long step", step(200)) }),
    { text: 200 },
  );

  assert.equal(at.head.tests[0]?.steps[0], "s".repeat(200));
  assert.equal("overCaps" in at, false);

  const over = capped(
    repo(
      t,
      {},
      {
        "e2e/a.spec.ts":
          IMPORT + e2e("long step", step(201)) + e2e("short step", step(3)),
      },
    ),
    { text: 200 },
  );

  assert.deepEqual(
    over.head.tests.map((fact) => fact.title),
    ["short step"],
  );
  assert.deepEqual(over.overCaps, [
    { list: "headTests", field: "text", found: 201, cap: 200, dropped: 1 },
  ]);
});

test("a test's assertion names at the items cap travel, one over and the test is left out with a count", (t) => {
  const matchers = (count: number) =>
    Array.from(
      { length: count },
      (_, index) => `expect(page).custom${index}();`,
    ).join(" ");

  const at = capped(
    repo(
      t,
      {},
      { "e2e/a.spec.ts": IMPORT + e2e("many matchers", matchers(3)) },
    ),
    { items: 3 },
  );

  assert.equal(at.head.tests[0]?.assertions.length, 3);
  assert.equal("overCaps" in at, false);

  const over = capped(
    repo(
      t,
      {},
      { "e2e/a.spec.ts": IMPORT + e2e("many matchers", matchers(4)) },
    ),
    { items: 3 },
  );

  assert.deepEqual(over.head.tests, []);
  assert.deepEqual(over.overCaps, [
    { list: "headTests", field: "items", found: 4, cap: 3, dropped: 1 },
  ]);
});

test("setup helper names at the text cap travel, one over and the test is left out with a count", (t) => {
  const source = (length: number) => {
    const name = "s".repeat(length);

    return (
      IMPORT +
      `async function ${name}(page) { await page.addInitScript(() => {}); }\n` +
      e2e("shows the page", `await ${name}(page); await page.goto('/');`)
    );
  };

  const at = capped(repo(t, {}, { "e2e/a.spec.ts": source(200) }), {
    text: 200,
  });

  assert.deepEqual(parseCaptureArtifact(at).head.tests[0]?.setup, [
    "s".repeat(200),
  ]);
  assert.equal("overCaps" in at, false);

  const over = capped(repo(t, {}, { "e2e/a.spec.ts": source(201) }), {
    text: 200,
  });

  assert.deepEqual(parseCaptureArtifact(over).head.tests, []);
  assert.deepEqual(over.overCaps, [
    { list: "headTests", field: "text", found: 201, cap: 200, dropped: 1 },
  ]);
});

test("setup helper lists at the items cap travel, one over and the test is left out with a count", (t) => {
  const source = (count: number) => {
    const names = Array.from({ length: count }, (_, index) => `setup${index}`);

    return (
      IMPORT +
      names
        .map(
          (name) =>
            `async function ${name}(page) { await page.addInitScript(() => {}); }`,
        )
        .join("\n") +
      e2e(
        "shows the page",
        names.map((name) => `await ${name}(page);`).join(" ") +
          " await page.goto('/');",
      )
    );
  };

  const at = capped(repo(t, {}, { "e2e/a.spec.ts": source(3) }), { items: 3 });
  assert.deepEqual(parseCaptureArtifact(at).head.tests[0]?.setup, [
    "setup0",
    "setup1",
    "setup2",
  ]);
  assert.equal("overCaps" in at, false);

  const over = capped(repo(t, {}, { "e2e/a.spec.ts": source(4) }), {
    items: 3,
  });

  assert.deepEqual(parseCaptureArtifact(over).head.tests, []);
  assert.deepEqual(over.overCaps, [
    { list: "headTests", field: "items", found: 4, cap: 3, dropped: 1 },
  ]);
});

test("steps and asserted outcomes travel whole past twelve, so a change to the thirteenth is seen", (t) => {
  const body = Array.from(
    { length: 13 },
    (_, index) =>
      `await test.step("step ${index}", async () => {}); await expect(page.getByText("shown ${index}")).toBeVisible();`,
  ).join(" ");

  const capture = capped(
    repo(t, {}, { "e2e/a.spec.ts": IMPORT + e2e("a long journey", body) }),
    {},
  );

  assert.equal(capture.head.tests[0]?.steps.length, 13);
  assert.equal(capture.head.tests[0]?.expectations.length, 13);
});

test("a stated behaviour's text and then clauses at their caps travel, one over and it is left out with a count", (t) => {
  const at = capped(
    repo(
      t,
      {},
      {
        ".behaviorproof/specs/a.md": spec([behaviour("long", "g".repeat(100))]),
      },
    ),
    { text: 100 },
  );

  assert.equal(at.head.specs?.[0]?.given, "g".repeat(100));

  const over = capped(
    repo(
      t,
      {},
      {
        ".behaviorproof/specs/a.md": spec([
          behaviour("long", "g".repeat(101)),
          behaviour("short"),
          "`thens`: Given a session, when the user joins, then one and two and three",
        ]),
      },
    ),
    { text: 100, items: 2 },
  );

  assert.deepEqual(
    over.head.specs?.map((item) => item.key),
    ["short"],
  );
  assert.deepEqual(over.overCaps, [
    { list: "headSpecs", field: "text", found: 101, cap: 100, dropped: 1 },
    { list: "headSpecs", field: "items", found: 3, cap: 2, dropped: 1 },
  ]);
});

test("a test file's path at its cap is read, one over and it is not read, with a count", (t) => {
  // A test ID is its path plus 14 characters, so a 100-character text cap
  // allows test file paths of 86.
  const named = (length: number) =>
    `e2e/${"a".repeat(length - "e2e/".length - ".spec.ts".length)}.spec.ts`;

  const atPath = named(86);
  let at: ReturnType<typeof capped> | undefined;

  const readAt = pathsRead(() => {
    at = capped(repo(t, {}, { [atPath]: suiteOf(1) }), { text: 100 });
  });

  assert.ok(readAt.includes(atPath));
  assert.equal(at?.head.tests.length, 1);
  assert.equal(at && "overCaps" in at, false);

  const overPath = named(87);
  let over: ReturnType<typeof capped> | undefined;

  const readOver = pathsRead(() => {
    over = capped(
      repo(
        t,
        {},
        {
          [overPath]: suiteOf(1),
          ".behaviorproof/config.json": JSON.stringify({
            playwrightImports: ["@playwright/test"],
            ignore: ["e2e/hidden/"],
          }),
          [`e2e/hidden/${"h".repeat(80)}.spec.ts`]: suiteOf(1),
        },
      ),
      { text: 100 },
    );
  });

  assert.equal(readOver.includes(overPath), false);
  assert.deepEqual(over?.head.tests, []);
  assert.deepEqual(over?.overCaps, [
    { list: "headTestFiles", field: "path", found: 87, cap: 86, dropped: 1 },
  ]);
});

test("a changed file's path and a spec file's path past the cap are left out with a count, never read", (t) => {
  const changed = `data/${"c".repeat(91)}.json`;
  const specPath = `.behaviorproof/specs/${"s".repeat(77)}.md`;
  assert.equal(changed.length, 101);
  assert.equal(specPath.length, 101);
  let capture: ReturnType<typeof capped> | undefined;

  const read = pathsRead(() => {
    capture = capped(
      repo(
        t,
        {},
        {
          [changed]: "{}\n",
          [`data/${"c".repeat(90)}.json`]: "{}\n",
          [specPath]: spec([behaviour("k")]),
        },
      ),
      { text: 100 },
    );
  });

  assert.equal(read.includes(specPath), false);
  assert.deepEqual(
    capture?.codeChanges?.map((change) => change.path.length),
    [100],
  );
  assert.equal("specs" in capture!.head, false);
  assert.deepEqual(capture?.overCaps, [
    { list: "changedFiles", field: "path", found: 101, cap: 100, dropped: 2 },
    { list: "headSpecFiles", field: "path", found: 101, cap: 100, dropped: 1 },
  ]);
});

test("a long-path change is counted when either side of it is visible, and left out quietly only when the head config ignores both", (t) => {
  const config = JSON.stringify({
    playwrightImports: ["@playwright/test"],
    ignore: ["vendor/"],
  });

  const body = `${"a stable line of vendored data\n".repeat(40)}`;
  const outOfVendor = `data/${"r".repeat(91)}.json`;
  const ignoredBoth = `vendor/${"v".repeat(89)}.json`;
  assert.equal(outOfVendor.length, 101);
  assert.equal(ignoredBoth.length, 101);

  const capture = capped(
    repo(
      t,
      {
        ".behaviorproof/config.json": config,
        "vendor/moved.json": body,
      },
      {
        "vendor/moved.json": null,
        [outOfVendor]: body,
        [ignoredBoth]: "{}\n",
      },
    ),
    { text: 100 },
  );

  assert.deepEqual(capture.overCaps, [
    { list: "changedFiles", field: "path", found: 101, cap: 100, dropped: 1 },
  ]);
});

test("a path longer than 4,096 characters, which Git can hold but cannot show, never breaks the artifact", (t) => {
  const long = `e2e/${Array.from({ length: 20 }, () => "x".repeat(250)).join("/")}.spec.ts`;
  const capture = capped(repo(t, {}, {}, { [long]: suiteOf(1) }), {});
  assert.doesNotThrow(() => parseCaptureArtifact(capture));
  assert.deepEqual(capture.overCaps, [
    {
      list: "changedFiles",
      field: "path",
      found: long.length,
      cap: 4_096,
      dropped: 1,
    },
    {
      list: "headTestFiles",
      field: "path",
      found: long.length,
      cap: 4_082,
      dropped: 1,
    },
  ]);
});

test("a test or spec file's lines at the cap are read, one over and nothing in it is recorded, with a count", (t) => {
  const padded = (source: string, lines: number) =>
    source + "\n".repeat(lines - source.split("\n").length + 1);

  const testAt = padded(suiteOf(1), 5);
  const specAt = padded(spec([behaviour("k")]), 9);

  const at = capped(
    repo(
      t,
      {},
      {
        "e2e/a.spec.ts": testAt,
        ".behaviorproof/specs/a.md": specAt,
      },
    ),
    { lines: 9 },
  );

  assert.equal(at.head.tests.length, 1);
  assert.equal(at.head.specs?.length, 1);
  assert.equal("overCaps" in at, false);

  const over = capped(
    repo(
      t,
      {},
      {
        "e2e/a.spec.ts": padded(suiteOf(1), 10),
        ".behaviorproof/specs/a.md": padded(spec([behaviour("k")]), 10),
      },
    ),
    { lines: 9 },
  );

  assert.deepEqual(over.head.tests, []);
  assert.equal("specs" in over.head, false);
  assert.deepEqual(over.overCaps, [
    { list: "headTestFiles", field: "lines", found: 10, cap: 9, dropped: 1 },
    { list: "headSpecFiles", field: "lines", found: 10, cap: 9, dropped: 1 },
  ]);
});

// --- Display text: cut with a marker, never counted ---

test("long step helper names are cut without dropping proof or changing its hash", (t) => {
  const helper = "h".repeat(CAPTURE_LIMITS.text + 1);

  const source =
    IMPORT +
    `async function ${helper}(page) { await page.getByRole('button', { name: 'Ready' }).click(); }\n` +
    e2e(
      "opens a preview",
      `await ${helper}(page); await expect(page.getByRole('heading', { name: 'Preview' })).toBeVisible();`,
    );

  const cwd = repo(t, { "e2e/a.spec.ts": source }, {});
  const whole = capped(cwd, {}).head.tests[0]!;

  for (const text of [CAPTURE_LIMITS.text, 200]) {
    const capture = parseCaptureArtifact(capped(cwd, { text }));
    assert.equal(capture.overCaps, undefined);

    for (const side of [capture.base, capture.head]) {
      assert.equal(side.tests.length, 1);
      const fact = side.tests[0]!;
      assert.deepEqual(fact.steps, ['clicks the "Ready" button']);
      assert.deepEqual(fact.expectations, ['the "Preview" heading is visible']);
      assert.deepEqual(fact.stepHelpers, {
        'clicks the "Ready" button':
          helper.slice(0, text - marker(helper).length) + marker(helper),
      });
      assert.equal(fact.sourceHash, whole.sourceHash);
      assert.equal(fact.id, whole.id);
    }
  }
});

test("a test's title and suite names at the text cap travel, one over and they are cut with a marker that keeps them distinct", (t) => {
  const title = "t".repeat(200);
  const suite = "s".repeat(200);

  const source = (titleText: string, suiteText: string) =>
    `${IMPORT}test.describe(${JSON.stringify(suiteText)}, () => { ${e2e(titleText)} });\n`;

  const at = capped(repo(t, {}, { "e2e/a.spec.ts": source(title, suite) }), {
    text: 200,
  });

  assert.equal(at.head.tests[0]?.title, title);
  assert.deepEqual(at.head.tests[0]?.suite, [suite]);

  const longTitle = `${title}!`;
  const longSuite = `${suite}?`;
  const cwd = repo(t, {}, { "e2e/a.spec.ts": source(longTitle, longSuite) });
  const over = capped(cwd, { text: 200 });
  const fact = over.head.tests[0]!;
  assert.equal(fact.title.length, 200);
  assert.equal(
    fact.title,
    longTitle.slice(0, 200 - marker(longTitle).length) + marker(longTitle),
  );
  assert.equal(
    fact.suite[0],
    longSuite.slice(0, 200 - marker(longSuite).length) + marker(longSuite),
  );
  // The ID still comes from the whole title.
  assert.equal(fact.id, capped(cwd, {}).head.tests[0]?.id);
  assert.equal("overCaps" in over, false);
});

test("a test's quoted source at its cap travels, one over and it is cut with a marker", (t) => {
  const cwd = repo(
    t,
    {},
    {
      "e2e/a.spec.ts": IMPORT + e2e("long source", `// ${"x".repeat(400)}\n`),
    },
  );

  const whole = capped(cwd, {}).head.tests[0]!.source!;
  assert.equal(
    capped(cwd, { source: whole.length }).head.tests[0]?.source,
    whole,
  );
  const cut = capped(cwd, { source: whole.length - 1 }).head.tests[0]!.source!;
  assert.ok(cut.length <= whole.length - 1);
  const kept = cut.slice(0, cut.lastIndexOf("\n// … "));
  assert.ok(whole.startsWith(kept));
  assert.equal(
    cut,
    `${kept}\n// … ${(whole.length - kept.length).toLocaleString("en-GB")} more characters`,
  );
});

test("an unread spec entry's text past the text cap is cut with a marker", (t) => {
  const text = `not an entry ${"u".repeat(150)}`;

  const capture = capped(
    repo(t, {}, { ".behaviorproof/specs/a.md": spec([text]) }),
    { text: 100 },
  );

  assert.equal(
    capture.head.unreadSpecs?.[0]?.text,
    text.slice(0, 100 - marker(text).length) + marker(text),
  );
  assert.equal("overCaps" in capture, false);
});

// --- Committed files that cannot be read: a record, not a crash ---

test("a committed catalogue that is not valid is refused with its reason, and capture goes on", (t) => {
  const capture = capped(
    repo(
      t,
      { ".behaviorproof/catalogue.json": JSON.stringify([entry("")]) },
      {
        ".behaviorproof/catalogue.json": "not json",
        "e2e/a.spec.ts": suiteOf(1),
      },
    ),
    {},
  );

  assert.deepEqual(capture.base.catalogue, []);
  assert.deepEqual(capture.head.catalogue, []);
  assert.equal(capture.head.tests.length, 1);
  assert.deepEqual(
    capture.refused?.map(({ ref, file }) => [ref, file]),
    [
      ["base", "catalogue"],
      ["head", "catalogue"],
    ],
  );
  assert.match(capture.refused![0]!.reason, /^0\.key: /);
  assert.match(capture.refused![1]!.reason, /JSON/);
});

test("a committed config that is not valid is refused, and capture reads that ref with the default config", (t) => {
  const capture = capped(
    repo(
      t,
      {},
      {
        ".behaviorproof/config.json": JSON.stringify({
          playwrightImports: "@playwright/test",
          ignore: ["e2e/hidden/"],
        }),
        "e2e/hidden/a.spec.ts": suiteOf(1),
      },
    ),
    {},
  );

  assert.equal(capture.head.tests.length, 1);
  assert.deepEqual(
    capture.refused?.map(({ ref, file }) => [ref, file]),
    [["head", "config"]],
  );
  assert.match(capture.refused![0]!.reason, /^playwrightImports: /);
});

test("a reach map at its caps travels, one prefix over and only the map is refused", (t) => {
  const config = (prefixes: number) =>
    JSON.stringify({
      playwrightImports: ["@playwright/test"],
      ignore: ["e2e/hidden/"],
      reach: Object.fromEntries(
        Array.from({ length: prefixes }, (_, index) => [
          `src/${index}/`,
          ["k"],
        ]),
      ),
    });

  const at = capped(
    repo(t, {}, { ".behaviorproof/config.json": config(1_000) }),
    {},
  );

  assert.equal(Object.keys(at.head.reach ?? {}).length, 1_000);
  assert.equal("refused" in at, false);
  let over: ReturnType<typeof capped> | undefined;

  const read = pathsRead(() => {
    over = capped(
      repo(
        t,
        {},
        {
          ".behaviorproof/config.json": config(1_001),
          "e2e/hidden/a.spec.ts": suiteOf(1),
        },
      ),
      {},
    );
  });

  assert.equal("reach" in over!.head, false);
  // The rest of the config still holds: the ignored test is never read.
  assert.equal(read.includes("e2e/hidden/a.spec.ts"), false);
  assert.deepEqual(over?.refused, [
    { ref: "head", file: "reach", reason: "reach has more than 1000 prefixes" },
  ]);
});

test("a ref name past the text cap stops capture before it runs Git", (t) => {
  const cwd = repo(t, {}, {});
  const atCap = `b${"r".repeat(99)}`;
  const over = `${atCap}r`;
  git(cwd, "branch", atCap);
  git(cwd, "branch", over);
  assert.equal(capped(cwd, { text: 100 }, "", atCap).head.ref, atCap);

  const trace = path.join(tempDir(t, "behaviorproof-trace-"), "git.log");
  process.env.GIT_TRACE = trace;

  try {
    assert.throws(() => capped(cwd, { text: 100 }, "", over), {
      message:
        "The head ref name has 101 characters, more than the record's cap of 100.",
    });
  } finally {
    delete process.env.GIT_TRACE;
  }

  assert.equal(existsSync(trace), false);
});

test("the suite capture behind inventory and compare stops with the record's sentence past an extraction cap", (t) => {
  const cwd = repo(t, {}, { "e2e/a.spec.ts": suiteOf(4) });
  assert.throws(
    () =>
      captureSuite(
        { cwd, ref: "feature" },
        { ...CAPTURE_LIMITS, refEntries: 3 },
      ),
    {
      message:
        "feature has 4 tests, more than the record's cap of 3, so the record keeps the first 3 and cannot show the rest.",
    },
  );
  assert.equal(
    captureSuite({ cwd, ref: "feature" }, { ...CAPTURE_LIMITS, refEntries: 4 })
      .tests.length,
    4,
  );
});
