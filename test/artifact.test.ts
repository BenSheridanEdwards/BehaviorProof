import assert from "node:assert/strict";
import { test } from "vitest";
import type { TestFact, UnparsedTest } from "../src/types.js";

import {
  DEFAULT_CONFIG,
  MAX_CODE_CHANGES,
  MAX_PR_BODY,
  MAX_REF_ENTRIES,
  MAX_SPEC_CHANGES,
  MAX_TEST_CHANGES,
  MAX_TEXT,
  MAX_ITEMS,
  MAX_REMOVED_LITERALS,
  parseCaptureArtifact,
  readConfig,
} from "../src/artifact.js";

test("removed literals and move evidence are optional, strict and bounded capture facts", () => {
  const artifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [] },
    head: { ref: "HEAD", tests: [] },
    testChanges: [],
    prBody: "",
    diffs: [],
  };

  assert.equal(parseCaptureArtifact(artifact).removedLiterals, undefined);

  const literal = {
    path: "App.swift",
    line: 67,
    value: "Subscription expired",
  };

  assert.deepEqual(
    parseCaptureArtifact({ ...artifact, removedLiterals: [literal] })
      .removedLiterals,
    [literal],
  );

  for (const removedLiterals of [
    [{ ...literal, line: 0 }],
    [{ ...literal, value: "short" }],
    [{ ...literal, value: "       " }],
    [{ ...literal, extra: true }],
    [{ ...literal, removedLines: { "Subscription expired": 0 } }],
    [{ ...literal, removedLines: { "Subscription expired": "67" } }],
    [
      {
        ...literal,
        removedLines: Object.fromEntries(
          Array.from({ length: MAX_ITEMS + 1 }, (_, i) => [`text ${i}`, 67]),
        ),
      },
    ],
    Array.from({ length: 33 }, () => literal),
    Array.from({ length: MAX_REMOVED_LITERALS + 1 }, (_, i) => ({
      ...literal,
      path: `file${i}.swift`,
    })),
  ])
    assert.throws(() => parseCaptureArtifact({ ...artifact, removedLiterals }));
  assert.throws(() =>
    parseCaptureArtifact({
      ...artifact,
      testChanges: [
        { path: "e2e/a.spec.ts", status: "modified", fileMovedOnly: true },
      ],
    }),
  );
});

test("an array or null config uses defaults and refuses the whole config", () => {
  for (const source of ["[]", "null"]) {
    const result = readConfig(source);
    assert.deepEqual(result.config, DEFAULT_CONFIG);
    assert.equal(result.refused?.file, "config");
    assert.match(result.refused?.reason ?? "", /expected object/);
  }
});

test("rejects malformed or oversized untrusted capture artifacts", () => {
  const fact = {
    id: "test:1",
    path: "test.spec.ts",
    line: 1,
    title: "test",
    suite: [],
    interactions: [],
    assertions: [],
    semanticLocators: [],
    steps: [],
    expectations: [],
    readability: { score: 100, deductions: [] },
    orientation: { score: 100, deductions: [] },
  };

  const artifact = (test: TestFact, prBody = "") => ({
    schemaVersion: 1,
    base: { ref: "main", tests: [] },
    head: { ref: "HEAD", tests: [test] },
    testChanges: [],
    prBody,
    diffs: [],
  });

  // The well-formed artifact parses, so each case below is refused for its
  // one bad field.
  assert.equal(parseCaptureArtifact(artifact(fact)).head.tests.length, 1);
  assert.equal(
    parseCaptureArtifact(artifact(fact, "x".repeat(MAX_PR_BODY))).prBody.length,
    MAX_PR_BODY,
  );

  for (const bad of [
    // Malformed: a score past 100, a line number that is not positive.
    artifact({ ...fact, orientation: { score: 101, deductions: [] } }),
    artifact({ ...fact, line: 0 }),
    // Oversized: a title one past the text cap, a description one past its cap.
    artifact({ ...fact, title: "t".repeat(MAX_TEXT + 1) }),
    artifact(fact, "x".repeat(MAX_PR_BODY + 1)),
  ])
    assert.throws(() => parseCaptureArtifact(bad), /capture artifact/i);
});

const minimalArtifact = {
  schemaVersion: 1,
  base: { ref: "main", tests: [] },
  head: { ref: "HEAD", tests: [] },
  testChanges: [],
  prBody: "",
  diffs: [],
};

test("an artifact from before codeChanges existed still parses, and stays without it", () => {
  const parsed = parseCaptureArtifact(minimalArtifact);
  assert.equal("codeChanges" in parsed, false);
  assert.equal("specChanges" in parsed, false);
});

test("codeChanges and specChanges carry a path and a status from the test-change set", () => {
  const parsed = parseCaptureArtifact({
    ...minimalArtifact,
    codeChanges: [
      { path: "src/app.ts", status: "modified" },
      { path: "src/new.ts", status: "renamed" },
      { path: "src/old.ts", status: "deleted" },
    ],
    specChanges: [
      { path: ".behaviorproof/specs/a.md", status: "added" },
      { path: ".behaviorproof/specs/b.md", status: "deleted" },
    ],
  });

  assert.deepEqual(parsed.codeChanges, [
    { path: "src/app.ts", status: "modified" },
    { path: "src/new.ts", status: "renamed" },
    { path: "src/old.ts", status: "deleted" },
  ]);
  assert.deepEqual(parsed.specChanges, [
    { path: ".behaviorproof/specs/a.md", status: "added" },
    { path: ".behaviorproof/specs/b.md", status: "deleted" },
  ]);
});

test("the strict schema still refuses unknown fields and unknown statuses", () => {
  for (const artifact of [
    { ...minimalArtifact, unknownField: true },
    {
      ...minimalArtifact,
      head: { ref: "HEAD", tests: [], unknownField: true },
    },
    {
      ...minimalArtifact,
      codeChanges: [{ path: "src/app.ts", status: "modified", reach: [] }],
    },
    {
      ...minimalArtifact,
      codeChanges: [{ path: "src/app.ts", status: "copied" }],
    },
    {
      ...minimalArtifact,
      specChanges: [{ path: "", status: "added" }],
    },
    {
      ...minimalArtifact,
      specChanges: [{ path: ".behaviorproof/specs/a.md", status: "copied" }],
    },
  ])
    assert.throws(() => parseCaptureArtifact(artifact), /capture artifact/i);
});

test("a captured ref may carry a reach map of prefixes to keys, and nothing else", () => {
  const parsed = parseCaptureArtifact({
    ...minimalArtifact,
    head: { ref: "HEAD", tests: [], reach: { "src/": ["session-list"] } },
  });

  assert.deepEqual(parsed.head.reach, { "src/": ["session-list"] });

  for (const reach of [
    { "src/": "session-list" },
    { "src/": [] },
    { "src/": [1] },
  ])
    assert.throws(
      () =>
        parseCaptureArtifact({
          ...minimalArtifact,
          head: { ref: "HEAD", tests: [], reach },
        }),
      /capture artifact/i,
    );
});

test("an artifact may carry how many changed source files capture did not read, as a positive whole number", () => {
  const parsed = parseCaptureArtifact({
    ...minimalArtifact,
    unreadSources: 10_001,
  });

  assert.equal(parsed.unreadSources, 10_001);

  for (const unreadSources of [0, -1, 1.5, "10001"])
    assert.throws(
      () => parseCaptureArtifact({ ...minimalArtifact, unreadSources }),
      /capture artifact/i,
    );
});

test("each changed-path list parses at its schema cap and is refused one over", () => {
  const paths = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      path: `src/f${index}.ts`,
      status: "added",
    }));

  for (const [list, cap] of [
    ["codeChanges", MAX_CODE_CHANGES],
    ["specChanges", MAX_SPEC_CHANGES],
  ] as const) {
    assert.equal(
      parseCaptureArtifact({ ...minimalArtifact, [list]: paths(cap) })[list]
        ?.length,
      cap,
    );
    assert.throws(
      () =>
        parseCaptureArtifact({ ...minimalArtifact, [list]: paths(cap + 1) }),
      /capture artifact/i,
    );
  }

  const changes = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      path: `e2e/d${index}.json`,
      status: "added",
    }));

  assert.equal(
    parseCaptureArtifact({
      ...minimalArtifact,
      testChanges: changes(MAX_TEST_CHANGES),
    }).testChanges.length,
    MAX_TEST_CHANGES,
  );
  assert.throws(
    () =>
      parseCaptureArtifact({
        ...minimalArtifact,
        testChanges: changes(MAX_TEST_CHANGES + 1),
      }),
    /capture artifact/i,
  );
});

test("an artifact may say which lists capture cut, and by how much, and nothing else", () => {
  const overCaps = [
    { list: "codeChanges", found: 100_001, cap: 100_000 },
    { list: "specChanges", found: 20_001, cap: 20_000 },
    { list: "testChanges", found: 10_001, cap: 10_000 },
  ];

  assert.deepEqual(
    parseCaptureArtifact({ ...minimalArtifact, overCaps }).overCaps,
    overCaps,
  );

  for (const bad of [
    [],
    [{ list: "codeChanges", found: 3, cap: 3 }],
    [{ list: "tests", found: 4, cap: 3 }],
    [{ list: "codeChanges", found: 4, cap: 3, extra: true }],
    [{ list: "codeChanges", found: 4.5, cap: 3 }],
    [{ list: "codeChanges", found: 4, cap: 0 }],
    [{ list: "codeChanges", found: 4, cap: 2.5 }],
  ])
    assert.throws(
      () => parseCaptureArtifact({ ...minimalArtifact, overCaps: bad }),
      /capture artifact/i,
    );
});

test("over-cap entries may name the listings and reads across the repository, and the source-read cap may travel", () => {
  const overCaps = [
    { list: "changedFiles", found: 4_500_000, cap: 4_123_456 },
    { list: "baseTestFiles", found: 20_001, cap: 20_000 },
    { list: "headTestFiles", found: 20_001, cap: 20_000 },
    { list: "headSpecFiles", found: 20_001, cap: 20_000 },
    { list: "baseHelperModules", found: 20_001, cap: 20_000 },
    { list: "headHelperModules", found: 20_001, cap: 20_000 },
  ];

  assert.deepEqual(
    parseCaptureArtifact({ ...minimalArtifact, overCaps }).overCaps,
    overCaps,
  );

  const parsed = parseCaptureArtifact({
    ...minimalArtifact,
    unreadSources: 4,
    unreadSourcesCap: 3,
  });

  assert.equal(parsed.unreadSourcesCap, 3);

  for (const unreadSourcesCap of [0, 1.5, "3"])
    assert.throws(
      () =>
        parseCaptureArtifact({
          ...minimalArtifact,
          unreadSources: 4,
          unreadSourcesCap,
        }),
      /capture artifact/i,
    );
});

test("each per-ref list parses at the schema's per-ref cap and is refused one over", () => {
  const unparsed = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      path: "e2e/a.spec.ts",
      line: index + 1,
      reason: "dynamic title",
    }));

  const ref = (count: number) => ({
    ...minimalArtifact,
    head: { ref: "HEAD", tests: [], unparsed: unparsed(count) },
  });

  assert.equal(
    parseCaptureArtifact(ref(MAX_REF_ENTRIES)).head.unparsed?.length,
    MAX_REF_ENTRIES,
  );
  assert.throws(
    () => parseCaptureArtifact(ref(MAX_REF_ENTRIES + 1)),
    /capture artifact/i,
  );
});

test("over-cap entries may name the caps capture checks after reading, with the field and how many it left out", () => {
  const overCaps = [
    { list: "baseTests", found: 20_001, cap: 20_000 },
    { list: "headUnparsed", found: 20_001, cap: 20_000 },
    { list: "headCatalogue", found: 20_001, cap: 20_000 },
    { list: "headSpecs", found: 20_001, cap: 20_000 },
    { list: "headUnreadSpecs", found: 20_001, cap: 20_000 },
    { list: "prBody", found: 100_001, cap: 100_000 },
    { list: "headTests", field: "text", found: 5_000, cap: 4_096, dropped: 2 },
    { list: "baseTests", field: "items", found: 101, cap: 100, dropped: 1 },
    { list: "headSpecs", field: "text", found: 5_000, cap: 4_096, dropped: 1 },
    { list: "headSpecs", field: "items", found: 101, cap: 100, dropped: 1 },
    {
      list: "headTestFiles",
      field: "path",
      found: 5_000,
      cap: 4_082,
      dropped: 1,
    },
    {
      list: "baseTestFiles",
      field: "lines",
      found: 10_000_001,
      cap: 10_000_000,
      dropped: 1,
    },
    {
      list: "headSpecFiles",
      field: "path",
      found: 5_000,
      cap: 4_096,
      dropped: 1,
    },
    {
      list: "headSpecFiles",
      field: "lines",
      found: 10_000_001,
      cap: 10_000_000,
      dropped: 1,
    },
    {
      list: "changedFiles",
      field: "path",
      found: 5_000,
      cap: 4_096,
      dropped: 3,
    },
    // A count taken from Git may be any safe integer.
    { list: "changedFiles", found: 20_000_000, cap: 4_123_456 },
  ];

  assert.deepEqual(
    parseCaptureArtifact({ ...minimalArtifact, overCaps }).overCaps,
    overCaps,
  );
  assert.equal(
    parseCaptureArtifact({ ...minimalArtifact, unreadSources: 20_000_000 })
      .unreadSources,
    20_000_000,
  );

  for (const wrong of [
    // A field entry says how many it left out, and only a field entry does.
    { list: "headTests", field: "text", found: 5_000, cap: 4_096 },
    { list: "headTests", found: 20_001, cap: 20_000, dropped: 1 },
    { list: "headTests", field: "text", found: 5_000, cap: 4_096, dropped: 0 },
    // Each list takes only the fields that can apply to it.
    { list: "headTests", field: "path", found: 5_000, cap: 4_082, dropped: 1 },
    { list: "prBody", field: "text", found: 5_000, cap: 4_096, dropped: 1 },
    {
      list: "headTestFiles",
      field: "text",
      found: 5_000,
      cap: 4_096,
      dropped: 1,
    },
    { list: "headTests", field: "text", found: 4_096, cap: 4_096, dropped: 1 },
  ])
    assert.throws(
      () => parseCaptureArtifact({ ...minimalArtifact, overCaps: [wrong] }),
      /capture artifact/i,
      JSON.stringify(wrong),
    );
});

test("an artifact may say which committed files capture refused, and why, and nothing else", () => {
  const refused = [
    { ref: "base", file: "catalogue", reason: "0.key: too short" },
    { ref: "head", file: "config", reason: "playwrightImports: not an array" },
    { ref: "head", file: "reach", reason: "reach has more than 1000 prefixes" },
  ];

  assert.deepEqual(
    parseCaptureArtifact({ ...minimalArtifact, refused }).refused,
    refused,
  );

  for (const wrong of [
    [],
    [{ ref: "main", file: "catalogue", reason: "x" }],
    [{ ref: "head", file: "spec", reason: "x" }],
    [{ ref: "head", file: "config", reason: "" }],
    [{ ref: "head", file: "config", reason: "x", extra: 1 }],
  ])
    assert.throws(
      () => parseCaptureArtifact({ ...minimalArtifact, refused: wrong }),
      /capture artifact/i,
      JSON.stringify(wrong),
    );
});

test("a test's steps and asserted outcomes may number up to 100 each, like its assertion names", () => {
  const fact = (count: number) => ({
    id: "e2e/a.spec.ts::abc",
    path: "e2e/a.spec.ts",
    line: 1,
    title: "a long journey",
    suite: [],
    interactions: [],
    assertions: [],
    semanticLocators: [],
    steps: Array.from({ length: count }, (_, index) => `step ${index}`),
    expectations: Array.from({ length: count }, (_, index) => `shown ${index}`),
    orientation: { score: 100, deductions: [] },
    readability: { score: 100, deductions: [] },
  });

  const ref = (count: number) => ({
    ...minimalArtifact,
    head: { ref: "HEAD", tests: [fact(count)] },
  });

  assert.equal(parseCaptureArtifact(ref(100)).head.tests[0]?.steps.length, 100);
  assert.throws(() => parseCaptureArtifact(ref(101)), /capture artifact/i);
});

test("a newly ignored file may hold more than a million tests, since Git's 10 MiB read can hold that many", () => {
  // `test(a,f),` is ten characters and one unparsed test.
  const withIgnored = (tests: number) => ({
    ...minimalArtifact,
    base: {
      ...minimalArtifact.base,
      newlyIgnored: [{ path: "e2e/many.spec.ts", tests }],
    },
  });

  assert.equal(
    parseCaptureArtifact(withIgnored(1_048_576)).base.newlyIgnored?.[0]?.tests,
    1_048_576,
  );
  assert.throws(() => parseCaptureArtifact(withIgnored(-1)));
  assert.throws(() => parseCaptureArtifact(withIgnored(1.5)));
});

test("an over-cap entry may say a file was past capture's read, naming the largest, and only for the lists capture reads files for", () => {
  type OverCapInput = {
    list: string;
    field: string;
    found: number;
    cap: number;
    dropped: number;
    path?: string;
  };

  const withOver = (overCap: OverCapInput) => ({
    ...minimalArtifact,
    overCaps: [overCap],
  });

  const bytes = {
    field: "bytes",
    found: 12_000_000,
    cap: 10_485_760,
    dropped: 1,
    path: "e2e/huge.spec.ts",
  };

  for (const list of [
    "baseTestFiles",
    "headTestFiles",
    "headSpecFiles",
    "baseHelperModules",
    "headHelperModules",
    "changedFiles",
  ])
    assert.doesNotThrow(
      () => parseCaptureArtifact(withOver({ list, ...bytes })),
      list,
    );

  const withoutPath: Omit<typeof bytes, "path"> & { path?: string } = {
    ...bytes,
  };

  delete withoutPath.path;

  for (const refused of [
    { list: "headTests", ...bytes },
    { list: "headTestFiles", ...withoutPath },
    { list: "headTestFiles", ...bytes, path: "" },
    {
      list: "headTestFiles",
      field: "lines",
      found: 2,
      cap: 1,
      dropped: 1,
      path: "e2e/a.spec.ts",
    },
  ])
    assert.throws(
      () => parseCaptureArtifact(withOver(refused)),
      JSON.stringify(refused),
    );
});

test("a refused file may name its path, and how many files of its kind failed when more than one did", () => {
  type RefusedInput = {
    ref: string;
    file: string;
    reason: string;
    path?: string;
    files?: number;
  };

  const withRefused = (refused: RefusedInput[]) => ({
    ...minimalArtifact,
    refused,
  });

  const read = {
    path: "e2e/a.spec.ts",
    reason: "bad object feature:e2e/a.spec.ts",
  };

  for (const file of ["test", "module", "source", "catalogue", "config"])
    for (const ref of ["base", "head"])
      assert.doesNotThrow(() =>
        parseCaptureArtifact(withRefused([{ ref, file, ...read }])),
      );
  assert.doesNotThrow(() =>
    parseCaptureArtifact(withRefused([{ ref: "head", file: "spec", ...read }])),
  );
  assert.doesNotThrow(() =>
    parseCaptureArtifact(
      withRefused([{ ref: "head", file: "test", ...read, files: 2 }]),
    ),
  );

  for (const refused of [
    { ref: "head", file: "test", reason: "r" },
    { ref: "base", file: "spec", ...read },
    { ref: "head", file: "reach", ...read },
    { ref: "head", file: "test", ...read, files: 1 },
    { ref: "head", file: "catalogue", ...read, files: 2 },
  ])
    assert.throws(
      () => parseCaptureArtifact(withRefused([refused])),
      JSON.stringify(refused),
    );
  // At most one entry per kind at each ref.
  assert.doesNotThrow(() =>
    parseCaptureArtifact(
      withRefused(
        ["base", "head"]
          .flatMap((ref) =>
            ["config", "catalogue", "test", "module", "source"].map((file) => ({
              ref,
              file,
              ...read,
            })),
          )
          .concat([{ ref: "head", file: "spec", ...read }]),
      ),
    ),
  );
});

// A captured test as the Playwright adapter writes it, for the needsResults
// field below.
const capturedTest = {
  id: "test:1",
  path: "features/payment.feature",
  line: 12,
  title: "Pays by card",
  suite: [],
  interactions: [],
  assertions: [],
  semanticLocators: [],
  steps: [],
  expectations: [],
  orientation: { score: 100, deductions: [] },
  readability: { score: 100, deductions: [] },
};

test("a captured test may say it needs results, and only ever with true; without the field it parses and stays without it", () => {
  const without = parseCaptureArtifact({
    ...minimalArtifact,
    head: { ref: "HEAD", tests: [capturedTest] },
  });

  assert.equal("needsResults" in without.head.tests[0]!, false);

  const needing = parseCaptureArtifact({
    ...minimalArtifact,
    schemaVersion: 1,
    head: { ref: "HEAD", tests: [{ ...capturedTest, needsResults: true }] },
  });

  assert.equal(needing.schemaVersion, 1);
  assert.equal(needing.head.tests[0]!.needsResults, true);

  for (const needsResults of [false, "true", 1, null])
    assert.throws(
      () =>
        parseCaptureArtifact({
          ...minimalArtifact,
          head: { ref: "HEAD", tests: [{ ...capturedTest, needsResults }] },
        }),
      /capture artifact/i,
      String(needsResults),
    );

  for (const unknown of ["needResults", "needsresults", "results"])
    assert.throws(
      () =>
        parseCaptureArtifact({
          ...minimalArtifact,
          head: { ref: "HEAD", tests: [{ ...capturedTest, [unknown]: true }] },
        }),
      /capture artifact/i,
      unknown,
    );
});

test("an unread entry may say the suite capture names it too, only with true and only beside changed", () => {
  const entry = {
    path: "e2e/a.spec.ts",
    line: 3,
    reason: "test file does not parse, so its tests cannot be read",
  };

  type UnparsedInput = Omit<UnparsedTest, "inSuite" | "changed"> & {
    changed?: boolean;
    inSuite?: boolean | string;
  };

  const withEntry = (unparsed: UnparsedInput) => ({
    ...minimalArtifact,
    head: { ref: "HEAD", tests: [], unparsed: [unparsed] },
  });

  assert.deepEqual(
    parseCaptureArtifact(withEntry({ ...entry, changed: true, inSuite: true }))
      .head.unparsed,
    [{ ...entry, changed: true, inSuite: true }],
  );
  assert.equal(
    "inSuite" in parseCaptureArtifact(withEntry(entry)).head.unparsed![0]!,
    false,
  );

  for (const bad of [
    { ...entry, inSuite: true },
    { ...entry, changed: true, inSuite: false },
    { ...entry, changed: true, inSuite: "true" },
  ])
    assert.throws(
      () => parseCaptureArtifact(withEntry(bad)),
      /capture artifact/i,
      JSON.stringify(bad),
    );
});

test("written step counts are bounded positive integers parallel to steps, present only for repeats", () => {
  const artifact = (stepCounts?: (number | string)[]) => ({
    ...minimalArtifact,
    head: {
      ref: "HEAD",
      tests: [
        {
          ...capturedTest,
          steps: ["opens shop", "pays"],
          ...(stepCounts === undefined ? {} : { stepCounts }),
        },
      ],
    },
  });

  assert.equal(
    "stepCounts" in parseCaptureArtifact(artifact()).head.tests[0]!,
    false,
  );
  assert.deepEqual(
    parseCaptureArtifact(artifact([2, 1])).head.tests[0]!.stepCounts,
    [2, 1],
  );
  assert.deepEqual(
    parseCaptureArtifact(artifact([Number.MAX_SAFE_INTEGER, 1])).head.tests[0]!
      .stepCounts,
    [Number.MAX_SAFE_INTEGER, 1],
  );

  for (const bad of [
    [0, 2],
    [-1, 2],
    [1.5, 2],
    ["2", 1],
    [Infinity, 1],
    [Number.MAX_SAFE_INTEGER + 1, 1],
    [2],
    [2, 1, 1],
    [1, 1],
    Array(101).fill(2),
  ]) {
    assert.throws(
      () => parseCaptureArtifact(artifact(bad)),
      /capture artifact/i,
    );
  }
});

test("step helpers name only captured steps and are absent when empty", () => {
  const artifact = (
    stepHelpers?: Record<string, string | number> | string[] | null,
  ) => ({
    ...minimalArtifact,
    head: {
      ref: "HEAD",
      tests: [
        {
          ...capturedTest,
          steps: ['opens "/catalogue"', 'clicks the "SHOW ALL" button'],
          ...(stepHelpers === undefined ? {} : { stepHelpers }),
        },
      ],
    },
  });

  assert.equal(
    "stepHelpers" in parseCaptureArtifact(artifact()).head.tests[0]!,
    false,
  );
  const stepHelpers = { 'clicks the "SHOW ALL" button': "waitForReady" };
  assert.deepEqual(
    parseCaptureArtifact(artifact(stepHelpers)).head.tests[0]!.stepHelpers,
    stepHelpers,
  );

  for (const bad of [
    {},
    { 'clicks the "Missing" button': "waitForReady" },
    { 'clicks the "SHOW ALL" button': "" },
    { 'clicks the "SHOW ALL" button': "h".repeat(MAX_TEXT + 1) },
    { 'clicks the "SHOW ALL" button': 1 },
    ["waitForReady"],
    null,
  ]) {
    assert.throws(
      () => parseCaptureArtifact(artifact(bad)),
      /capture artifact/i,
      JSON.stringify(bad),
    );
  }
});

test("a captured test may list up to 100 outcomes capture cannot phrase; without the field it parses and stays without it", () => {
  const without = parseCaptureArtifact({
    ...minimalArtifact,
    head: { ref: "HEAD", tests: [capturedTest] },
  });

  assert.equal("unphrasedOutcomes" in without.head.tests[0]!, false);

  const ref = (count: number) => ({
    ...minimalArtifact,
    head: {
      ref: "HEAD",
      tests: [
        {
          ...capturedTest,
          unphrasedOutcomes: Array.from(
            { length: count },
            (_, index) => `the dialog ${index} visible?`,
          ),
        },
      ],
    },
  });

  assert.equal(
    parseCaptureArtifact(ref(100)).head.tests[0]?.unphrasedOutcomes?.length,
    100,
  );
  assert.throws(() => parseCaptureArtifact(ref(101)), /capture artifact/i);
});

test("setup helper names survive artifact parsing and keep the text and list caps", () => {
  const artifact = (setup?: string | (string | number)[]) => ({
    ...minimalArtifact,
    head: {
      ref: "HEAD",
      tests: [{ ...capturedTest, ...(setup === undefined ? {} : { setup }) }],
    },
  });

  assert.equal(
    "setup" in parseCaptureArtifact(artifact()).head.tests[0]!,
    false,
  );
  assert.deepEqual(
    parseCaptureArtifact(artifact(["stubBridge", "seedSession"])).head.tests[0]!
      .setup,
    ["stubBridge", "seedSession"],
  );
  assert.equal(
    parseCaptureArtifact(artifact(Array(100).fill("stubBridge"))).head.tests[0]!
      .setup?.length,
    100,
  );
  assert.deepEqual(
    parseCaptureArtifact(artifact(["s".repeat(MAX_TEXT)])).head.tests[0]!.setup,
    ["s".repeat(MAX_TEXT)],
  );

  for (const bad of [
    "stubBridge",
    [1],
    [""],
    Array(101).fill("stubBridge"),
    ["s".repeat(MAX_TEXT + 1)],
  ])
    assert.throws(
      () => parseCaptureArtifact(artifact(bad)),
      /capture artifact/i,
    );
});

test("invalid config JSON refuses the config and keeps defaults", () => {
  const result = readConfig("{");
  assert.deepEqual(result.config, DEFAULT_CONFIG);
  assert.equal(result.refused?.file, "config");
  assert.ok(result.refused?.reason);
});

test("an invalid reach map keeps the rest of the config", () => {
  const result = readConfig(
    JSON.stringify({
      playwrightImports: ["custom-test"],
      reach: { "src/": "bad" },
    }),
  );

  assert.deepEqual(result.config, {
    ...DEFAULT_CONFIG,
    playwrightImports: ["custom-test"],
  });
  assert.equal(result.refused?.file, "reach");
  assert.match(result.refused?.reason ?? "", /expected array/);
});

test("capture accepts a plain key tag and refuses bad or conflicting key fields", () => {
  const fact = {
    id: "test:1",
    path: "payment.feature",
    line: 1,
    title: "Pays by card",
    suite: [],
    interactions: [],
    assertions: [],
    semanticLocators: [],
    steps: [],
    expectations: [],
    readability: { score: 100, deductions: [] },
    orientation: { score: 100, deductions: [] },
  };

  const artifact = (fields: {
    keyTag?: string;
    keyTagIgnored?: string;
    proposedKey?: string;
  }) => ({
    ...minimalArtifact,
    head: { ref: "HEAD", tests: [{ ...fact, ...fields }] },
  });

  assert.equal(
    parseCaptureArtifact(artifact({ keyTag: "Pays-By-Card.1_a" })).head.tests[0]
      ?.keyTag,
    "Pays-By-Card.1_a",
  );
  assert.equal(
    parseCaptureArtifact(artifact({ keyTagIgnored: "has a bad tag" })).head
      .tests[0]?.keyTagIgnored,
    "has a bad tag",
  );

  assert.equal(
    parseCaptureArtifact(artifact({ proposedKey: "pays-by-card" })).head
      .tests[0]?.proposedKey,
    "pays-by-card",
  );

  for (const fields of [
    { proposedKey: "a".repeat(61) },
    { proposedKey: "Pays-card" },
    { proposedKey: "pays--card" },
    { proposedKey: "-pays" },
    { proposedKey: "pays-" },
    { proposedKey: "" },
    { proposedKey: "pays", keyTag: "card" },
    { keyTag: "pays!card" },
    { keyTag: "" },
    { keyTag: "a", keyTagIgnored: "has a bad tag" },
  ])
    assert.throws(
      () => parseCaptureArtifact(artifact(fields)),
      /capture artifact/i,
    );
});

test("assertion counts must match matcher names and contain a repeat", () => {
  const artifact = (assertionCounts: number[]) => ({
    ...minimalArtifact,
    head: {
      ref: "HEAD",
      tests: [{ ...capturedTest, assertions: ["toEqual"], assertionCounts }],
    },
  });

  assert.deepEqual(parseCaptureArtifact(artifact([2])).head.tests[0], {
    ...capturedTest,
    assertions: ["toEqual"],
    assertionCounts: [2],
  });

  for (const counts of [[], [1], [0], [-1], [1.5], [2, 2]]) {
    assert.throws(
      () => parseCaptureArtifact(artifact(counts)),
      /capture artifact/i,
    );
  }
});

test("Python unread scopes are strict data with bounded test identities", () => {
  const entry = {
    path: "tests/e2e/test_reading.py",
    line: 1,
    reason: "cannot read",
  };

  for (const scope of [
    { kind: "file" },
    { kind: "class", name: "ReadingTests" },
    {
      kind: "class",
      name: "ReadingTests",
      testIds: ["tests/e2e/test_reading.py::abc"],
    },
    { kind: "class", name: "ReadingTests", testIds: [] },
    { kind: "tests", testIds: ["tests/e2e/test_reading.py::abc"] },
  ])
    assert.deepEqual(
      parseCaptureArtifact({
        ...minimalArtifact,
        head: { ...minimalArtifact.head, unparsed: [{ ...entry, scope }] },
      }).head.unparsed?.[0]?.scope,
      scope,
    );

  for (const scope of [
    { kind: "file", name: "ReadingTests" },
    { kind: "class" },
    {
      kind: "class",
      name: "ReadingTests",
      testIds: ["x".repeat(MAX_TEXT + 1)],
    },
    { kind: "tests", testIds: [] },
    { kind: "tests", testIds: ["x".repeat(MAX_TEXT + 1)] },
    { kind: "reason", text: "ReadingTests" },
  ])
    assert.throws(
      () =>
        parseCaptureArtifact({
          ...minimalArtifact,
          head: { ...minimalArtifact.head, unparsed: [{ ...entry, scope }] },
        }),
      /capture artifact/i,
    );
});

test("a script fact may list the production files it imports, with the same path rules as the files it reaches; without the field it parses and stays without it", () => {
  const script = {
    ...capturedTest,
    path: "scripts/health-e2e.mjs",
    kind: "script" as const,
    productionModules: ["server.js"],
  };

  const older = parseCaptureArtifact({
    ...minimalArtifact,
    head: { ref: "HEAD", tests: [script] },
  });

  assert.equal("importedModules" in older.head.tests[0]!, false);
  assert.deepEqual(older.head.tests[0]!.productionModules, ["server.js"]);

  const newer = parseCaptureArtifact({
    ...minimalArtifact,
    head: {
      ref: "HEAD",
      tests: [{ ...script, importedModules: ["server.js", "src/db.js"] }],
    },
  });

  assert.deepEqual(newer.head.tests[0]!.importedModules, [
    "server.js",
    "src/db.js",
  ]);

  for (const importedModules of [
    ["../escape.js"],
    ["/absolute.js"],
    ["src\\windows.js"],
    ["src//double.js"],
    Array(1001).fill("server.js"),
    "server.js",
  ])
    assert.throws(
      () =>
        parseCaptureArtifact({
          ...minimalArtifact,
          head: { ref: "HEAD", tests: [{ ...script, importedModules }] },
        }),
      /capture artifact/i,
      JSON.stringify(importedModules).slice(0, 40),
    );

  assert.throws(
    () =>
      parseCaptureArtifact({
        ...minimalArtifact,
        head: {
          ref: "HEAD",
          tests: [{ ...capturedTest, importedModules: ["server.js"] }],
        },
      }),
    /script checks and guards require a script fact/,
  );
});
