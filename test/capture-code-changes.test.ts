import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "vitest";
import { DEFAULT_CONFIG, parseCaptureArtifact } from "../src/artifact.js";
import { CAPTURE_LIMITS, captureRepository } from "../src/capture.js";
import { run } from "../src/cli.js";
import { tempDir } from "./temp-dir.js";

const hook = ".claude/hooks/block-gate-bypass.sh";

test("Swift comment edits use the comment-only record without hiding code or string edits", async (t) => {
  const cwd = tempDir(t, "behaviorproof-swift-comments-");

  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

  git("init", "-q", "-b", "main");
  mkdirSync(path.join(cwd, "src"));

  const cases = [
    [
      "doc",
      '/// before\nlet text = "http://host/*text*/"\n',
      '/// after\n// more\nlet text = "http://host/*text*/"\n',
      true,
    ],
    [
      "nested",
      "/* before /* nested */ end */ let n = 1\n",
      "/* after /* other */ end */\nlet n = 1\n",
      true,
    ],
    [
      "raw",
      'let text = #"// literal /*text*/"# // before\n',
      'let text = #"// literal /*text*/"# // after\n',
      true,
    ],
    [
      "multiline",
      'let text = """\n// literal\n/* literal */\n""" // before\n',
      'let text = """\n// literal\n/* literal */\n""" // after\n',
      true,
    ],
    ["string", 'let text = "// before"\n', 'let text = "// after"\n', false],
    [
      "raw-string",
      'let text = ##"before"##\n',
      'let text = ##"after"##\n',
      false,
    ],
    [
      "multiline-string",
      'let text = """\nbefore\n"""\n',
      'let text = """\nafter\n"""\n',
      false,
    ],
    ["code", "// before\nlet n = 1\n", "// after\nlet n = 2\n", false],
    [
      "interpolation-comment",
      '// before\nlet text = "\\(value)"\n',
      '// after\nlet text = "\\(value)"\n',
      true,
    ],
    ["joined", "let name = first second\n", "let name = firstsecond\n", false],
    ["operator", "let result = a + +b\n", "let result = a ++ b\n", false],
    [
      "interpolation",
      'let value = "\\(read("http://old"))"\n',
      'let value = "\\(read("http://new"))"\n',
      false,
    ],
    [
      "raw-regex",
      "let pattern = #/before//old/#\n",
      "let pattern = #/before//new/#\n",
      false,
    ],
    [
      "unread",
      "let n = 1 /* unterminated",
      "let n = 1 /* still unterminated",
      false,
    ],
  ] as const;

  for (const [name, before] of cases)
    writeFileSync(path.join(cwd, `src/${name}.swift`), before);
  git("add", ".");

  const commit = (...parents: string[]) =>
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "commit-tree",
      git("write-tree"),
      ...parents,
      "-m",
      "test snapshot",
    );

  const baseRef = commit();

  for (const [name, , after] of cases)
    writeFileSync(path.join(cwd, `src/${name}.swift`), after);
  git("add", ".");
  const headRef = commit("-p", baseRef);

  const capture = parseCaptureArtifact(
    captureRepository({ cwd, baseRef, headRef, prBody: "" }),
  );

  const capped = captureRepository(
    { cwd, baseRef, headRef, prBody: "" },
    { ...CAPTURE_LIMITS, sourceReads: 1 },
  );

  assert.ok(capped.codeChanges?.every((change) => !change.commentOnly));

  for (const [name, , , expected] of cases)
    assert.equal(
      Boolean(
        capture.codeChanges?.find(({ path }) => path === `src/${name}.swift`)
          ?.commentOnly,
      ),
      expected,
      name,
    );

  const captureFile = path.join(cwd, "capture.json");
  writeFileSync(
    captureFile,
    JSON.stringify({
      ...capture,
      codeChanges: capture.codeChanges!.filter((change) => change.commentOnly),
    }),
  );
  const out = path.join(cwd, "report");
  assert.equal(
    await run([
      "report",
      "--capture",
      captureFile,
      "--out",
      out,
      "--agent",
      "none",
    ]),
    0,
  );
  assert.match(
    readFileSync(path.join(out, "report.md"), "utf8"),
    /Only comments or whitespace changed in production code; no E2E proof changed\./,
  );
});

test("comment-only flags respect file kinds and read caps and reach report JSON only as its comment-only list", async (t) => {
  const cwd = tempDir(t, "behaviorproof-comment-capture-");

  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

  const extensions = ["ts", "mts", "cts", "js", "mjs", "cjs"];

  const padding = "x".repeat(2048);

  const paths = [
    ...extensions.map((extension) => `src/a.${extension}`),
    "src/a.tsx",
    "src/a.jsx",
    "src/deleted.ts",
    "src/old.ts",
  ];

  git("init", "-q", "-b", "main");
  mkdirSync(path.join(cwd, "src"));

  for (const file of paths)
    writeFileSync(
      path.join(cwd, file),
      `// before\n// ${padding}\nexport const x = 1;\n`,
    );

  git("add", ".");

  const commit = (...parents: string[]) =>
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "commit-tree",
      git("write-tree"),
      ...parents,
      "-m",
      "test snapshot",
    );

  const baseRef = commit();

  git("rm", "-f", "src/deleted.ts");
  git("mv", "src/old.ts", "src/new.ts");

  for (const file of paths.filter(
    (file) => file !== "src/deleted.ts" && file !== "src/old.ts",
  ))
    writeFileSync(
      path.join(cwd, file),
      `// after\n// ${padding}\nexport const x = 1;\n`,
    );

  writeFileSync(path.join(cwd, "src/added.ts"), "// added\n");
  git("add", ".");
  const headRef = commit("-p", baseRef);
  const options = { cwd, baseRef, headRef, prBody: "" };
  const capture = parseCaptureArtifact(captureRepository(options));

  assert.deepEqual(
    capture.codeChanges
      ?.filter((change) => change.commentOnly)
      .map(({ path }) => path),
    extensions.map((extension) => `src/a.${extension}`).sort(),
  );

  for (const limits of [{ sourceReads: 1 }, { fileBytes: 1024 }]) {
    const capped = captureRepository(options, { ...CAPTURE_LIMITS, ...limits });
    assert.ok(capped.codeChanges?.every((change) => !change.commentOnly));
  }

  const captureFile = path.join(cwd, "capture.json");
  const out = path.join(cwd, "report");

  const args = [
    "report",
    "--capture",
    captureFile,
    "--out",
    out,
    "--cwd",
    cwd,
    "--agent",
    "none",
  ];

  writeFileSync(captureFile, JSON.stringify(capture));
  assert.equal(await run(args), 0);
  const reportJson = readFileSync(path.join(out, "report.json"), "utf8");
  const markdown = readFileSync(path.join(out, "report.md"), "utf8");

  const changes = capture.codeChanges!.map(({ path, status }) => ({
    path,
    status,
  }));

  const flagged = extensions.map((extension) => `src/a.${extension}`).sort();
  const code = JSON.parse(reportJson).code;
  assert.deepEqual(code.changes, changes);
  assert.deepEqual(code.commentOnly, flagged);
  assert.ok(flagged.every((file) => !code.unmapped.includes(file)));
  assert.match(markdown, /<!-- behaviorproof-digest:[a-f0-9]{12} -->/);

  // Without the flags the same changes are plain code changes.
  writeFileSync(
    captureFile,
    JSON.stringify({ ...capture, codeChanges: changes }),
  );
  assert.equal(await run(args), 0);
  const plain = JSON.parse(readFileSync(path.join(out, "report.json"), "utf8"));
  assert.deepEqual(plain.code.changes, changes);
  assert.equal(plain.code.commentOnly, undefined);
  assert.ok(flagged.every((file) => plain.code.unmapped.includes(file)));
});

for (const [from, to, status] of [
  [hook, "scripts/block-gate-bypass.sh", "deleted"],
  ["scripts/block-gate-bypass.sh", hook, "added"],
  ["src/old-name.ts", "src/new-name.ts", "renamed"],
] as const) {
  test(`a move from ${from} to ${to} reaches the record and keeps report JSON and its digest unchanged`, async (t) => {
    const cwd = tempDir(t, "behaviorproof-moves-");

    const git = (...args: string[]) =>
      execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

    git("init", "-b", "main");
    mkdirSync(path.join(cwd, path.dirname(from)), { recursive: true });
    mkdirSync(path.join(cwd, path.dirname(to)), { recursive: true });
    mkdirSync(path.join(cwd, ".behaviorproof"));
    const config = path.join(cwd, ".behaviorproof/config.json");
    const settings = { ...DEFAULT_CONFIG, ignore: ["scripts/"] };
    writeFileSync(config, JSON.stringify(settings));
    writeFileSync(path.join(cwd, from), "#!/bin/sh\nexit 1\n");
    git("add", ".");

    const commit = (...parents: string[]) =>
      git(
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.com",
        "commit-tree",
        git("write-tree"),
        ...parents,
        "-m",
        "test snapshot",
      );

    const baseRef = commit();
    renameSync(path.join(cwd, from), path.join(cwd, to));
    writeFileSync(
      config,
      JSON.stringify({ ...settings, reach: { "other/": ["other"] } }),
    );
    git("add", ".");
    const headRef = commit("-p", baseRef);
    const capture = captureRepository({ cwd, baseRef, headRef, prBody: "" });
    const productionPath = status === "deleted" ? from : to;
    assert.deepEqual(capture.codeChanges, [
      {
        path: productionPath,
        status,
        ...(status === "deleted" ? { movedTo: to } : { previousPath: from }),
      },
    ]);
    const captureFile = path.join(cwd, "capture.json");
    const out = path.join(cwd, "report");
    writeFileSync(captureFile, JSON.stringify(capture));
    const args = ["report", "--capture", captureFile, "--out", out];
    assert.equal(await run([...args, "--cwd", cwd, "--agent", "none"]), 0);
    const markdown = readFileSync(path.join(out, "report.md"), "utf8");

    const description =
      status === "deleted" ? `moved to \`${to}\`` : `moved from \`${from}\``;

    assert.ok(
      markdown
        .split("\n")
        .some((line) =>
          line.endsWith(`\`${productionPath}\` (${description})`),
        ),
      markdown,
    );
    const reportFile = path.join(out, "report.json");
    const reportJson = readFileSync(reportFile, "utf8");
    const changes = [{ path: productionPath, status }];
    assert.deepEqual(JSON.parse(reportJson).code.changes, changes);
    writeFileSync(
      captureFile,
      JSON.stringify({ ...capture, codeChanges: changes }),
    );
    assert.equal(await run([...args, "--cwd", cwd, "--agent", "none"]), 0);
    assert.equal(readFileSync(reportFile, "utf8"), reportJson);
    const digest = /<!-- behaviorproof-digest:[a-f0-9]{12} -->/;
    assert.ok(markdown.match(digest));
    assert.equal(
      readFileSync(path.join(out, "report.md"), "utf8").match(digest)?.[0],
      markdown.match(digest)![0],
    );
  });
}
