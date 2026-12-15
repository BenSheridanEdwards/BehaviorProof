import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "vitest";
import { CAPTURE_LIMITS, captureRepository } from "../src/capture.js";
import { run } from "../src/cli.js";
import { commitStatusDescription } from "../src/github-report.js";
import { REACH_SETUP_SENTENCE } from "../src/markdown.js";
import type { BehaviourReport } from "../src/types.js";
import { tempDir } from "./temp-dir.js";

// #377: a pull request that only edits comments or whitespace in production
// code says so, instead of "Production code changed".

const COMMENT_ONLY =
  "Only comments or whitespace changed in production code; no E2E proof changed.";

// These repositories have no reach map, so a production code record also says
// BehaviorProof cannot link the code to its tests (#614).
const CODE_CHANGED = "Production code changed; no E2E proof changed.";

type Files = Record<string, string>;

/**
 * The visible record and the advisory commit status for a pull request from
 * `base` to `head`.
 */
async function reported(
  t: TestContext,
  base: Files,
  head: Files,
  catalogue = false,
): Promise<{ record: string; status: string; blockingStatus: string }> {
  const cwd = tempDir(t, "behaviorproof-comment-only-");

  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

  const write = (files: Files) => {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(path.join(cwd, path.dirname(file)), { recursive: true });
      writeFileSync(path.join(cwd, file), text);
    }

    git("add", ".");

    return git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "commit",
      "-q",
      "-m",
      "snapshot",
    );
  };

  const scratch = tempDir(t, "behaviorproof-comment-only-out-");

  const report = async (baseRef: string, headRef: string, name: string) => {
    const capture = captureRepository({ cwd, baseRef, headRef, prBody: "" });
    const captureFile = path.join(scratch, `${name}.json`);
    const out = path.join(scratch, name);
    writeFileSync(captureFile, JSON.stringify(capture));
    const args = ["report", "--capture", captureFile, "--out", out];
    assert.equal(await run([...args, "--cwd", cwd, "--agent", "none"]), 0);

    return out;
  };

  git("init", "-q", "-b", "main");
  write(base);
  let baseRef = git("rev-parse", "HEAD");

  // With `catalogue`, the base commits the catalogue its own report proposes,
  // so the record is not held up by a missing catalogue.
  if (catalogue) {
    const proposed = await report(baseRef, baseRef, "catalogue");

    write({
      ".behaviorproof/catalogue.json": readFileSync(
        path.join(proposed, "catalogue.json"),
        "utf8",
      ),
    });
    baseRef = git("rev-parse", "HEAD");
  }

  write(head);
  const out = await report(baseRef, git("rev-parse", "HEAD"), "report");

  // SAFETY: the report command just wrote this file from a BehaviourReport.
  const reportJson = JSON.parse(
    readFileSync(path.join(out, "report.json"), "utf8"),
  ) as BehaviourReport;

  return {
    record: readFileSync(path.join(out, "report.md"), "utf8")
      .split("\n")
      .filter((line) => line && !line.startsWith("<!--"))
      .join("\n"),
    status: commitStatusDescription(reportJson, {
      enforcement: "advisory",
      approved: false,
      green: true,
    }),
    blockingStatus: commitStatusDescription(reportJson, {
      enforcement: "blocking",
      approved: false,
      green: !reportJson.reviewRequired,
    }),
  };
}

/** The record's visible line for a pull request from `base` to `head`. */
async function recordLine(
  t: TestContext,
  base: Files,
  head: Files,
): Promise<string> {
  return (await reported(t, base, head)).record;
}

const add = [
  "export function add(a: number, b: number) {",
  "  // Adds two numbers and returns the",
  "  // sum.",
  "  return a + b;",
  "}",
  "",
].join("\n");

test("a rewrapped comment in a TypeScript file is reported as comment-only", async (t) => {
  const head = add.replace("the\n  // sum.", "the sum.");

  assert.equal(
    await recordLine(t, { "src/math.ts": add }, { "src/math.ts": head }),
    `${COMMENT_ONLY} \`src/math.ts\`.`,
  );
});

test("a block comment and whitespace change in a JavaScript file is reported as comment-only", async (t) => {
  const base = "/* old */\nexport const x = 1;\n";
  const head = "/**\n * new\n */\n\nexport   const x = 1;\n";

  assert.equal(
    await recordLine(t, { "src/x.js": base }, { "src/x.js": head }),
    `${COMMENT_ONLY} \`src/x.js\`.`,
  );
});

test("a code change next to a comment change is production code", async (t) => {
  const head = add.replace("// sum.", "// total.").replace("a + b", "b + a");

  assert.equal(
    await recordLine(t, { "src/math.ts": add }, { "src/math.ts": head }),
    `${CODE_CHANGED} \`src/math.ts\`.\n${REACH_SETUP_SENTENCE}`,
  );
});

test("one comment-only file and one code file together are production code", async (t) => {
  const base = { "src/a.ts": add, "src/b.ts": "export const b = 1;\n" };

  const head = {
    "src/a.ts": add.replace("// sum.", "// total."),
    "src/b.ts": "export const b = 2;\n",
  };

  assert.equal(
    await recordLine(t, base, head),
    `${CODE_CHANGED} \`src/a.ts\`, \`src/b.ts\`.\n${REACH_SETUP_SENTENCE}`,
  );
});

for (const [name, base, head] of [
  [
    "a comment-like string",
    'export const s = "// one";\n',
    'export const s = "// two";\n',
  ],
  [
    "whitespace inside a template literal",
    "export const s = `a b`;\n",
    "export const s = `a  b`;\n",
  ],
  [
    "a regular expression with slashes",
    "export const r = /\\/\\/ one/;\n",
    "export const r = /\\/\\/ two/;\n",
  ],
  [
    "an escaped directive",
    '"use strict";\nexport const f = function () { return this; };\n',
    '"use\\x20strict";\nexport const f = function () { return this; };\n',
  ],
  [
    "a JSX pragma comment",
    "/** @jsx h */\nexport const x = 1;\n",
    "/** @jsx React.createElement */\nexport const x = 1;\n",
  ],
  [
    "a bundler hint comment",
    "export const m = (u: string) => import(u);\n",
    "export const m = (u: string) => import(/* webpackIgnore: true */ u);\n",
  ],
  [
    "a file that does not parse",
    "export const x = (;\n// one\n",
    "export const x = (;\n// two\n",
  ],
] as const) {
  test(`a change to ${name} is production code`, async (t) => {
    assert.equal(
      await recordLine(t, { "src/s.ts": base }, { "src/s.ts": head }),
      `${CODE_CHANGED} \`src/s.ts\`.\n${REACH_SETUP_SENTENCE}`,
    );
  });
}

test("a comment change in a language capture cannot read is production code", async (t) => {
  assert.equal(
    await recordLine(
      t,
      { "src/app.py": "# one\nx = 1\n" },
      { "src/app.py": "# two\nx = 1\n" },
    ),
    `${CODE_CHANGED} \`src/app.py\`.\n${REACH_SETUP_SENTENCE}`,
  );
});

test("an added comment-only file is production code", async (t) => {
  assert.equal(
    await recordLine(
      t,
      { "src/a.ts": "export const a = 1;\n" },
      { "src/a.ts": "export const a = 1;\n", "src/b.ts": "// note\n" },
    ),
    `${CODE_CHANGED} \`src/b.ts\`.\n${REACH_SETUP_SENTENCE}`,
  );
});

// A repository with one Playwright test and no committed catalogue gets the
// full record, so these tests read its headline, counts and Code changed
// section. With the catalogue committed, they read the commit status.
const SPEC = {
  "e2e/greet.spec.ts": [
    'import { test, expect } from "@playwright/test";',
    "",
    'test("a visitor sees a greeting", async ({ page }) => {',
    '  await page.goto("/");',
    '  await expect(page.getByText("Hello")).toBeVisible();',
    "});",
    "",
  ].join("\n"),
};

const greet = [
  "// Says hello to the",
  "// visitor.",
  'export const greet = () => "Hello";',
  "",
].join("\n");

function summaryLine(record: string): string {
  return record.split("\n").find((line) => line.startsWith("**"))!;
}

test("a comment-only edit is not counted as changed code in the full record", async (t) => {
  const { record } = await reported(
    t,
    { ...SPEC, "src/greet.ts": greet },
    {
      ...SPEC,
      "src/greet.ts": greet.replace("the\n// visitor.", "the visitor."),
    },
  );

  assert.equal(
    summaryLine(record),
    "**Behaviour change is not established.** · advisory",
  );
  assert.match(
    record,
    /^- \*\*Change counts:\*\* \*\*only comments or whitespace changed in 1 app file\*\*$/m,
  );
  assert.ok(
    record.includes(
      "- Only comments or whitespace changed in production code: `src/greet.ts`",
    ),
    record,
  );
  assert.ok(!record.includes("BehaviorProof can't yet link app code"), record);
  assert.ok(!record.includes("code file changed"), record);
});

// The count names each comment-only path by the kind the record gives it on
// its other lines: a script is a script, not an app file.
for (const [files, count] of [
  [["src/greet.ts"], "1 app file"],
  [["scripts/build.ts"], "1 script"],
  [["test/greet.ts"], "1 unit-test file"],
  [["vite.config.ts"], "1 build file"],
  [
    ["src/greet.ts", "test/greet.ts", "vite.config.ts", "scripts/build.ts"],
    "1 app file, 1 unit-test file, 1 build file and 1 script",
  ],
] as const) {
  test(`a comment-only edit to ${files.join(", ")} counts ${count}`, async (t) => {
    const edited = (from: string) =>
      Object.fromEntries(files.map((file) => [file, from]));

    const { record } = await reported(
      t,
      { ...SPEC, ...edited(greet) },
      {
        ...SPEC,
        ...edited(greet.replace("the\n// visitor.", "the visitor.")),
      },
    );

    assert.match(
      record,
      new RegExp(
        `^- \\*\\*Change counts:\\*\\* \\*\\*only comments or whitespace changed in ${count}\\*\\*$`,
        "m",
      ),
    );
  });
}

test("the commit status for a comment-only edit does not say code changed", async (t) => {
  // A test that checks nothing leaves a suite gap, so the status asks for a look.
  const suite = {
    "e2e/greet.spec.ts": `${SPEC["e2e/greet.spec.ts"]}
test("a visitor opens the page", async ({ page }) => {
  await page.goto("/");
});
`,
  };

  const base = { ...suite, "src/greet.ts": greet };

  const commentOnly = {
    ...suite,
    "src/greet.ts": greet.replace("visitor", "guest"),
  };

  const changed = { ...suite, "src/greet.ts": greet.replace("Hello", "Hi") };

  const comments = await reported(t, base, commentOnly, true);
  const code = await reported(t, base, changed, true);
  assert.equal(
    comments.status,
    "Advisory: only comments or whitespace changed in code; no E2E proof changed",
  );
  assert.equal(
    comments.blockingStatus,
    "Only comments or whitespace changed in code; no E2E proof changed. Sign-off needed in the PR report",
  );
  assert.equal(code.status, "Advisory: code changed; no E2E proof changed");
  assert.equal(
    code.blockingStatus,
    "Code changed; no E2E proof changed. Sign-off needed in the PR report",
  );
});

test("a comment-only file beside a real code edit is counted apart from it", async (t) => {
  const { record } = await reported(
    t,
    { ...SPEC, "src/greet.ts": greet, "src/b.ts": "export const b = 1;\n" },
    {
      ...SPEC,
      "src/greet.ts": greet.replace("visitor", "guest"),
      "src/b.ts": "export const b = 2;\n",
    },
  );

  assert.equal(
    summaryLine(record),
    "**Behaviour change is not established.** · advisory",
  );
  assert.match(
    record,
    /^- \*\*Change counts:\*\* \*\*1 app file changed · only comments or whitespace changed in 1 app file\*\*$/m,
  );
  assert.ok(
    record.includes("- Comments or whitespace only: `src/greet.ts`"),
    record,
  );
  assert.ok(
    record.includes(
      "- BehaviorProof can't yet link app code to the tests that cover it in this repository. [How to link app code to its tests](https://github.com/BenSheridanEdwards/BehaviorProof#reach-map)\n  - `src`: 0 new · 1 changed · 0 deleted",
    ),
    record,
  );
  assert.ok(!record.includes("Only comments or whitespace changed"), record);
});

test("a change under .github is not production code but stays on one quiet line", async (t) => {
  const workflow = "name: BehaviorProof\non: pull_request\n";

  const base = { ...SPEC, ".github/workflows/behaviorproof.yml": workflow };

  const head = {
    ...SPEC,
    ".github/workflows/behaviorproof.yml": `${workflow}permissions: {}\n`,
  };

  const { record } = await reported(t, base, head);
  assert.ok(!record.includes("code file"), record);
  assert.ok(!record.includes("BehaviorProof can't yet link app code"), record);
  assert.ok(
    record.includes(
      "**Files under `.github/` changed:** `.github/workflows/behaviorproof.yml`",
    ),
    record,
  );
  const { status } = await reported(t, base, head, true);
  assert.ok(!status.includes("code changed"), status);

  const owners = await recordLine(
    t,
    { ".github/CODEOWNERS": "* @owner\n" },
    { ".github/CODEOWNERS": "* @other\n" },
  );

  assert.ok(
    owners.includes("Changed: CI, 1 file (`.github/CODEOWNERS`)."),
    owners,
  );
  assert.ok(!owners.includes("Production code changed"), owners);
});

test("a Playwright helper under .github is an E2E support file, not a .github line", async (t) => {
  const helper = (label: string) =>
    `import type { Page } from "@playwright/test";\nimport { expect } from "@playwright/test";\nexport async function greet(page: Page) {\n  await expect(page.getByText("${label}")).toBeVisible();\n}\n`;

  const { record } = await reported(
    t,
    { ...SPEC, ".github/e2e-support/greet.ts": helper("Hello") },
    { ...SPEC, ".github/e2e-support/greet.ts": helper("Hi") },
  );

  assert.ok(record.includes("test helper changed"), record);
  assert.ok(!record.includes("**Files under `.github/` changed:**"), record);
});

const page = [
  "<!doctype html>",
  "<html>",
  "  <body>",
  "    <!-- The greeting the",
  "         visitor sees. -->",
  "    <p>Hello<!-- inline --></p>",
  "  </body>",
  "</html>",
  "",
].join("\n");

test("an HTML edit inside comments is reported as comment-only", async (t) => {
  const head = page
    .replace("the\n         visitor sees.", "the visitor sees.")
    .replace("<!-- inline -->", "<!-- note -->")
    .replace("  <body>\n", "  <body>\n    <!-- added -->\n");

  assert.equal(
    await recordLine(t, { "src/index.html": page }, { "src/index.html": head }),
    `${COMMENT_ONLY} \`src/index.html\`.`,
  );
});

test("an .htm file and a whitespace-keeping page still read an inline comment edit as comment-only", async (t) => {
  const head = page.replace("<!-- inline -->", "<!-- note -->");

  assert.equal(
    await recordLine(t, { "src/index.htm": page }, { "src/index.htm": head }),
    `${COMMENT_ONLY} \`src/index.htm\`.`,
  );

  const pre = page.replace("<p>", "<pre>").replace("</p>", "</pre>");

  assert.equal(
    await recordLine(
      t,
      { "src/pre.html": pre },
      { "src/pre.html": pre.replace("<!-- inline -->", "<!-- note -->") },
    ),
    `${COMMENT_ONLY} \`src/pre.html\`.`,
  );
});

// Each pair is a base and a head that would read alike if capture removed
// the comment. Capture must call every one a code change.
const swap = (text: string): [string, string] => [
  page.replace("<!-- inline -->", text.replaceAll("NAME", "one")),
  page.replace("<!-- inline -->", text.replaceAll("NAME", "two")),
];

const ownLine = (opening: string, closing: string): [string, string] => {
  const base = page
    .replace("    <p>", `    ${opening}`)
    .replace("</p>", closing);

  return [base, base.replace("  <body>\n", "  <body>\n    <!-- added -->\n")];
};

for (const [name, [base, head]] of [
  [
    "a text edit beside a comment edit",
    [page, page.replace("inline", "x").replace("Hello", "Hi")],
  ],
  ["a whitespace edit in text", [page, page.replace("<p>Hello", "<p> Hello")]],
  [
    "comment-like text in a script",
    swap('<script>const s = "<!-- NAME -->";</script>'),
  ],
  ["comment-like text in an attribute", swap('<b title="<!-- NAME -->">x</b>')],
  ["a conditional comment", swap("<!--[if IE]>NAME<![endif]-->")],
  ["a server-side include", swap('<!--#include virtual="NAME.html" -->')],
  ["a build block", swap("<!-- build:js NAME.js -->")],
  ["an inject block", swap("<!-- inject:NAME -->")],
  ["a Knockout binding", swap("<!-- ko if: NAME --><!-- /ko -->")],
  ["a source map comment", swap("<!-- sourceMappingURL=NAME.map -->")],
  ["an unclosed comment", swap("<!-- NAME")],
  ["a Jinja include", swap("<!-- {% include 'NAME.html' %} -->")],
  ["a template expression", swap("<!-- {{ NAME }} -->")],
  ["a server template tag", swap("<!-- <% NAME %> -->")],
  ["a Thymeleaf block", swap("<!--/*/ <b>NAME</b> /*/-->")],
  ["an ESI tag", swap('<!--esi <esi:include src="NAME" /> -->')],
  ["an AngularJS directive", swap("<!-- directive: NAME -->")],
  [
    "a comment closed early by --!>",
    swap("<!-- a --!></p><p>NAME</p><p><!-- b -->"),
  ],
  [
    "a comment closed early by <!-->",
    swap("<!--></p><p>NAME</p><p><!-- b -->"),
  ],
  [
    "a comment closed early by <!--->",
    swap("<!---></p><p>NAME</p><p><!-- b -->"),
  ],
  ["an own-line comment in a pre element", ownLine("<pre>", "</pre>")],
  ["an own-line comment in a textarea", ownLine("<textarea>", "</textarea>")],
  [
    "an own-line comment in a listing element",
    ownLine("<listing>", "</listing>"),
  ],
  [
    "an own-line comment beside a white-space style",
    ownLine('<p style="white-space: pre">', "</p>"),
  ],
  [
    "an own-line comment beside a Tailwind whitespace class",
    ownLine('<p class="whitespace-pre-line">', "</p>"),
  ],
] as const) {
  test(`an HTML change with ${name} is production code`, async (t) => {
    assert.equal(
      await recordLine(
        t,
        { "src/index.html": base },
        { "src/index.html": head },
      ),
      `${CODE_CHANGED} \`src/index.html\`.\n${REACH_SETUP_SENTENCE}`,
    );
  });
}

test("past its cap the .github list keeps the first files and names the cut", (t) => {
  const cwd = tempDir(t, "behaviorproof-github-cap-");

  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

  const commit = () =>
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "commit",
      "-q",
      "-m",
      "snapshot",
    );

  git("init", "-q", "-b", "main");
  mkdirSync(path.join(cwd, ".github"));
  writeFileSync(path.join(cwd, "README.md"), "base\n");
  git("add", ".");
  commit();
  const baseRef = git("rev-parse", "HEAD");
  writeFileSync(path.join(cwd, ".github/a.yml"), "a: 1\n");
  writeFileSync(path.join(cwd, ".github/b.yml"), "b: 1\n");
  git("add", ".");
  commit();

  const capture = captureRepository(
    { cwd, baseRef, headRef: git("rev-parse", "HEAD"), prBody: "" },
    { ...CAPTURE_LIMITS, githubChanges: 1 },
  );

  assert.deepEqual(capture.githubChanges, [
    { path: ".github/a.yml", status: "added" },
  ]);
  assert.deepEqual(
    capture.overCaps?.filter(
      (overCap) => "list" in overCap && overCap.list === "githubChanges",
    ),
    [{ list: "githubChanges", found: 2, cap: 1 }],
  );
});
