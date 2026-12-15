import assert from "node:assert/strict";
import { test } from "vitest";
import { buildEvidence } from "../fixture/recorder/evidence.js";
import type { RawDump } from "../fixture/recorder/evidence.js";
import { readCoverageFile } from "../src/coverage.js";
import { stableTestId } from "../src/extract.js";

type TestDump = Extract<RawDump, { kind: "test" }>;

type Script = TestDump["browser"][number];

const execution = { project: "chromium", shard: "1/1" };
const path = "fixture/app/code.js";

const done: RawDump = {
  kind: "done",
  ...execution,
  shared: [],
  serverUnavailable: false,
};

function script(
  text: string,
  counts?: [number, number, number][],
  file = path,
): Script {
  return {
    url: `http://localhost:4183/${file}`,
    text,
    functions: [
      {
        ranges: (counts ?? [[0, text.length, 1]]).map(
          ([startOffset, endOffset, count]) => ({
            startOffset,
            endOffset,
            count,
          }),
        ),
      },
    ],
  };
}

function run(browser: Script[] = [], extra: Partial<TestDump> = {}): TestDump {
  return {
    kind: "test",
    ...execution,
    path: "fixture/e2e/example.spec.ts",
    suite: [],
    title: "shows the page",
    repeatEachIndex: 0,
    retry: 0,
    finished: true,
    browserIncomplete: false,
    serverUnavailable: false,
    browser,
    server: [],
    shared: [],
    ...extra,
  };
}

function evidence(
  dumps: RawDump[],
  headFiles: Record<string, string>,
  limits = {},
) {
  return buildEvidence({
    commitSha: "a".repeat(40),
    root: "/repo",
    origin: "http://localhost:4183",
    headFile: (file) => headFiles[file],
    executions: [execution],
    dumps,
    limits,
  });
}

test("comment and blank lines inside a running function are neither executable nor run", () => {
  const text = "function work() {\n  // a comment\n\n  return 1;\n}\n";
  const result = evidence([run([script(text)]), done], { [path]: text });
  assert.deepEqual(result.recorded, [
    {
      path,
      executable: [
        [1, 1],
        [4, 5],
      ],
    },
  ]);
  assert.deepEqual(result.tests[0]!.files, [
    {
      path,
      lines: [
        [1, 1],
        [4, 5],
      ],
    },
  ]);
});

test("an unrun inner block overrides a running outer function", () => {
  const text =
    "function work() {\n  if (false) {\n    missed();\n  }\n  return 1;\n}\n";

  const innerStart = text.indexOf("{", text.indexOf("if"));
  const innerEnd = text.indexOf("}", innerStart) + 1;

  const result = evidence(
    [
      run([
        script(text, [
          [0, text.length, 1],
          [innerStart, innerEnd, 0],
        ]),
      ]),
      done,
    ],
    { [path]: text },
  );

  assert.deepEqual(result.recorded, [{ path, executable: [[1, 6]] }]);
  assert.deepEqual(result.tests[0]!.files, [
    {
      path,
      lines: [
        [1, 2],
        [5, 6],
      ],
    },
  ]);
});

test("a multiline template marks every line, including its blank line, as executable", () => {
  const text =
    "const text = `first\n\nthird`;\nconst next = `${text}\nlast`;\n";

  const result = evidence([run([script(text)]), done], { [path]: text });
  assert.deepEqual(result.recorded[0]!.executable, [[1, 5]]);
  assert.deepEqual(result.tests[0]!.files[0]!.lines, [[1, 5]]);
});

test("duplicate and touching lines merge and every keyed list uses UTF-16 order", () => {
  const text = "a();\nb();\nc();\nd();\ne();\nf();\n";

  const slices = (file: string) => [
    script(text, [[10, 20, 1]], file),
    script(text, [[15, 30, 1]], file),
  ];

  const paths = ["fixture/ä.js", "fixture/z.js", "fixture/Z.js"];
  const scripts = paths.flatMap(slices);

  const result = evidence(
    [
      run(scripts, { path: "z.spec.ts", shared: scripts }),
      run(scripts, { path: "Z.spec.ts", shared: scripts }),
      run(scripts, { path: "ä.spec.ts" }),
      done,
    ],
    Object.fromEntries(paths.map((p) => [p, text])),
  );

  assert.deepEqual(
    result.tests.map((t) => t.testId.split("::")[0]),
    ["Z.spec.ts", "z.spec.ts", "ä.spec.ts"],
  );
  assert.deepEqual(
    result.recorded.map((f) => f.path),
    ["fixture/Z.js", "fixture/z.js", "fixture/ä.js"],
  );
  assert.deepEqual(
    result.shared.map((f) => f.path),
    ["fixture/Z.js", "fixture/z.js", "fixture/ä.js"],
  );
  assert.deepEqual(
    result.tests[0]!.files,
    ["fixture/Z.js", "fixture/z.js", "fixture/ä.js"].map((path) => ({
      path,
      lines: [[3, 6]],
    })),
  );
});

test("server cuts outside tests go only to shared", () => {
  const text = "boot();\nserve();\n";

  const result = evidence(
    [
      run([], { shared: [script(text, [[0, 7, 1]])] }),
      { ...done, shared: [script(text, [[8, text.length, 1]])] },
    ],
    { [path]: text },
  );

  assert.deepEqual(result.shared, [{ path, lines: [[1, 2]] }]);
  assert.deepEqual(result.tests[0]!.files, []);
});

test("only the final retry contributes test lines, while repeat indices union", () => {
  const text = "first();\nlast();\nrepeat();\n";

  const result = evidence(
    [
      run([script(text, [[9, 16, 1]])], { retry: 1 }),
      run([script(text, [[0, 8, 1]])]),
      run([script(text, [[17, text.length, 1]])], { repeatEachIndex: 1 }),
      done,
    ],
    { [path]: text },
  );

  assert.deepEqual(result.tests[0]!.files, [{ path, lines: [[2, 3]] }]);
});

test("a missing execution or final snapshot clears completeness", () => {
  const missing = evidence([run()], {});
  assert.equal(missing.executions[0]!.reported, false);
  assert.equal(missing.complete, false);
  assert.deepEqual(missing.omitted, [
    { reason: "execution-missing", count: 1 },
  ]);
  const last = run([], { finished: false, retry: 1 });
  const result = evidence([run(), last, done], {});
  assert.equal(result.complete, false);
  assert.deepEqual(result.tests, []);
  assert.deepEqual(result.omitted, [
    {
      reason: "execution-missing",
      count: 1,
      testId: stableTestId(last.path, [], last.title),
    },
  ]);
});

for (const [flag, reason] of [
  ["browserIncomplete", "browser-incomplete"],
  ["serverUnavailable", "server-unavailable"],
] as const) {
  test(`${reason} clears completeness and combines omissions`, () => {
    const result = evidence(
      [
        run([], { [flag]: true }),
        run([], { title: "another test runs", [flag]: true }),
        done,
      ],
      {},
    );

    assert.equal(result.complete, false);
    assert.equal(result.omitted.length, 1);
    assert.equal(result.omitted[0]!.reason, reason);
    assert.equal(result.omitted[0]!.count, 2);
    assert.equal(result.omitted[0]!.testId, result.tests[0]!.testId);
  });
}

test("changed script text cannot map to the checkout", () => {
  const result = evidence([run([script("changed();")]), done], {
    [path]: "original();",
  });

  assert.equal(result.complete, false);
  assert.equal(result.omitted[0]!.reason, "no-source-map");
  assert.deepEqual(result.recorded, []);
});

test("a script the scanner cannot classify is omitted", () => {
  const text = 'const x = "unterminated';
  const result = evidence([run([script(text)]), done], { [path]: text });
  assert.equal(result.complete, false);
  assert.equal(result.omitted[0]!.reason, "not-classified");
  assert.deepEqual(result.recorded, []);
});

// ADR 0023: the trusted reader refuses a complete file that lists any
// omission, so a file outside the head tree clears completeness instead.
test("a file outside the head tree is omitted and clears completeness, so the trusted reader still reads the file", () => {
  const result = evidence([run([script("newFile();")]), done], {});
  assert.equal(result.complete, false);
  assert.equal(result.omitted[0]!.reason, "not-in-head");
  assert.deepEqual(result.recorded, []);
  assert.equal(
    readCoverageFile(Buffer.from(JSON.stringify(result)), "a".repeat(40))
      .readable,
    true,
  );
});

test("only checkout files in the recording scope map to themselves", () => {
  const text = "work();";
  const mapped = { ...script(text), url: `file:///repo/${path}` };

  const urls = [
    "node:fs",
    "",
    "file:///other/code.js",
    "file:///repo/node_modules/a.js",
    "file:///repo/fixture/recorder/test.ts",
    "http://elsewhere/app.js",
    "chrome-extension://id/a.js",
  ];

  const result = evidence(
    [run([mapped, ...urls.map((url) => ({ ...script(text), url }))]), done],
    { [path]: text },
  );

  assert.equal(result.complete, true);
  assert.deepEqual(result.omitted, []);
  assert.deepEqual(result.tests[0]!.files, [{ path, lines: [[1, 1]] }]);
});

test("the test cap keeps the first IDs and reports the first dropped ID", () => {
  const dumps = [
    run([], { path: "z.spec.ts" }),
    run([], { path: "a.spec.ts" }),
    done,
  ];

  const result = evidence(dumps, {}, { tests: 1 });
  assert.equal(result.complete, false);
  assert.deepEqual(
    result.tests.map((t) => t.testId),
    [stableTestId("a.spec.ts", [], "shows the page")],
  );
  assert.deepEqual(result.omitted, [
    {
      reason: "tests-cap",
      count: 1,
      testId: stableTestId("z.spec.ts", [], "shows the page"),
    },
  ]);
});

test("file and line caps apply after merging and clear completeness", () => {
  const text = "a();\n\nb();\n\nc();";

  const scripts = [
    script(text, undefined, "b.js"),
    script(text, undefined, "a.js"),
  ];

  const result = evidence(
    [run(scripts, { shared: scripts }), done],
    { "a.js": text, "b.js": text },
    { files: 1, lines: 2 },
  );

  assert.equal(result.complete, false);
  assert.deepEqual(result.recorded, [
    {
      path: "a.js",
      executable: [
        [1, 1],
        [3, 3],
      ],
    },
  ]);
  assert.deepEqual(
    result.omitted.map((o) => [o.reason, o.count]),
    [
      ["files-cap", 3],
      ["lines-cap", 3],
    ],
  );
});

test("the byte budget drops tests from the end, then uses the minimal form if needed", () => {
  const dumps = Array.from({ length: 100 }, (_, i) =>
    run([], {
      path: `${String(i).padStart(3, "0")}${"x".repeat(1000)}.spec.ts`,
    }),
  );

  const result = evidence([...dumps, done], {}, { bytes: 510_000 });
  assert.equal(result.complete, false);
  assert.ok(result.tests.length > 0 && result.tests.length < 100);
  assert.deepEqual(
    result.tests.map((t) => t.testId),
    evidence([...dumps, done], {})
      .tests.slice(0, result.tests.length)
      .map((t) => t.testId),
  );
  assert.equal(result.omitted[0]!.reason, "byte-budget");
  assert.equal(result.omitted[0]!.count, 100 - result.tests.length);
  assert.ok(Buffer.byteLength(JSON.stringify(result)) < 510_000);
  const fallback = evidence([run(), done], {}, { bytes: 100 });
  assert.equal(fallback.complete, false);

  for (const key of ["executions", "recorded", "tests", "shared"] as const)
    assert.deepEqual(fallback[key], []);
  assert.equal(fallback.omitted[0]!.reason, "byte-budget");
});

test("test IDs use capture's path, describe titles and test title", () => {
  const dump = run([], {
    path: "fixture/e2e/a.spec.ts",
    suite: ["sessions", "guests"],
    title: "asks the guest to sign in",
  });

  const result = evidence([dump, done], {});
  assert.equal(
    result.tests[0]!.testId,
    stableTestId(dump.path, dump.suite, dump.title),
  );
});

test("a token can run after an inner zero-count range ends on the same line", () => {
  const text = '"abcdef"';

  const result = evidence(
    [
      run([
        script(text, [
          [0, text.length, 1],
          [0, text.indexOf("d"), 0],
        ]),
      ]),
      done,
    ],
    { [path]: text },
  );

  assert.deepEqual(result.tests[0]!.files, [{ path, lines: [[1, 1]] }]);
});

test("a failed final server cut clears completeness", () => {
  const result = evidence([run(), { ...done, serverUnavailable: true }], {});
  assert.equal(result.complete, false);
  assert.deepEqual(result.omitted, [
    { reason: "server-unavailable", count: 1 },
  ]);
});
