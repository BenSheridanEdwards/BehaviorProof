import { z } from "zod";

import { isPlainKey } from "./spec.js";
import type {
  CaptureArtifact,
  CatalogueEntry,
  OverCap,
  PathChange,
} from "./types.js";

// The cap on each list a captured ref carries, and on the files capture reads
// at one ref (.agents/ARCHITECTURE.md, "The capture caps").
export const MAX_REF_ENTRIES = 20_000;

// The caps on one text field, on one list inside an entry, on a test's quoted
// source, on the pull request description, and on a line number
// (.agents/ARCHITECTURE.md, "What capture can only count after reading").
export const MAX_TEXT = 4_096;
export const MAX_ITEMS = 100;
export const MAX_SOURCE = 20_000;
export const MAX_PR_BODY = 100_000;
export const MAX_LINE = 10_000_000;

const shortString = z.string().min(1).max(MAX_TEXT);
const lineNumber = z.number().int().positive().max(MAX_LINE);

const orientationSchema = z
  .object({
    score: z.number().int().min(0).max(100),
    deductions: z
      .array(
        z
          .object({
            points: z.number().int().min(0).max(100),
            reason: shortString,
            principle: z
              .string()
              .regex(/^P[0-9]{1,2}$/)
              .optional(),
          })
          .strict(),
      )
      .max(20),
  })
  .strict();

// Repository paths a script test reaches, as capture resolved them.
const repoModules = z
  .array(
    shortString.refine(
      (path) =>
        !path.startsWith("/") &&
        !path.includes("\\") &&
        !path.split("/").some((part) => !part || part === "." || part === ".."),
    ),
  )
  .max(1000)
  .optional();

const testFactSchema = z
  .object({
    kind: z.literal("script").optional(),
    preferredOutcomes: z.array(shortString).max(MAX_ITEMS).optional(),
    preconditions: z.array(shortString).max(MAX_ITEMS).optional(),
    productionModules: repoModules,
    importedModules: repoModules,
    outcomeChecks: z
      .array(
        z
          .object({
            name: z.string().min(1).max(512),
            condition: z.string().min(1).max(512),
            failureMessage: z.string().min(1).max(512).optional(),
            notOutcome: z.literal(true).optional(),
          })
          .strict(),
      )
      .max(MAX_ITEMS)
      .optional(),
    guardOutcomesOnly: z.literal(true).optional(),
    id: shortString,
    path: shortString,
    line: lineNumber,
    title: shortString,
    suite: z.array(shortString).max(MAX_ITEMS),
    testClass: shortString.optional(),
    interactions: z.array(shortString).max(MAX_ITEMS),
    assertions: z.array(shortString).max(MAX_ITEMS),
    assertionCounts: z
      .array(z.number().int().positive().max(Number.MAX_SAFE_INTEGER))
      .max(MAX_ITEMS)
      .optional(),
    semanticLocators: z.array(shortString).max(MAX_ITEMS),
    steps: z.array(shortString).max(MAX_ITEMS),
    setup: z.array(shortString).max(MAX_ITEMS).optional(),
    stepCounts: z
      .array(z.number().int().positive().max(Number.MAX_SAFE_INTEGER))
      .max(MAX_ITEMS)
      .optional(),
    stepHelpers: z.record(shortString, shortString).optional(),
    expectations: z.array(shortString).max(MAX_ITEMS),
    literalLines: z
      .record(shortString, lineNumber)
      .refine((lines) => Object.keys(lines).length <= MAX_ITEMS)
      .optional(),
    unphrasedOutcomes: z.array(shortString).max(MAX_ITEMS).optional(),
    orientation: orientationSchema,
    readability: orientationSchema,
    sourceHash: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
    skipped: shortString.optional(),
    skipUnknown: shortString.optional(),
    source: z.string().max(MAX_SOURCE).optional(),
    edges: z
      .array(z.enum(["Event", "API"]))
      .min(1)
      .max(2)
      .refine((edges) => new Set(edges).size === edges.length)
      .optional(),
    // Set by the adapter that captured the test, never by config, and only
    // ever to true (.agents/ARCHITECTURE.md, "Joining results to captured
    // tests"). Only the Cucumber adapter sets it.
    needsResults: z.literal(true).optional(),
    keyTag: shortString.refine(isPlainKey).optional(),
    keyTagIgnored: shortString.optional(),
    wording: z
      .object({
        feature: shortString,
        given: shortString,
        when: shortString,
        then: z.array(shortString).min(1).max(MAX_ITEMS),
      })
      .strict()
      .optional(),
    proposedKey: z
      .string()
      .max(60)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
      .optional(),
  })
  .strict()
  .refine(
    (fact) =>
      fact.kind === "script" ||
      (fact.outcomeChecks === undefined &&
        fact.guardOutcomesOnly === undefined &&
        fact.preconditions === undefined &&
        fact.productionModules === undefined &&
        fact.importedModules === undefined),
    { message: "script checks and guards require a script fact" },
  )
  .refine(
    (fact) =>
      fact.preferredOutcomes === undefined ||
      (fact.kind === "script" &&
        fact.preferredOutcomes.every(
          (phrase) =>
            fact.expectations.includes(phrase) ||
            /^…and \d+ more \(sha256 [a-f0-9]{12}\)$/.test(
              fact.expectations.at(-1) ?? "",
            ),
        )),
    { message: "preferredOutcomes must name captured script outcomes" },
  )
  .refine(
    (fact) => fact.keyTag === undefined || fact.proposedKey === undefined,
    { message: "a fact cannot carry both keyTag and proposedKey" },
  )
  .refine(
    (fact) => fact.keyTag === undefined || fact.keyTagIgnored === undefined,
    { message: "a fact cannot carry both keyTag and keyTagIgnored" },
  )
  .refine(
    (fact) =>
      fact.assertionCounts === undefined ||
      (fact.assertionCounts.length === fact.assertions.length &&
        fact.assertionCounts.some((count) => count > 1)),
    {
      message:
        "assertionCounts must match assertions and include a repeated name",
    },
  )
  .refine(
    (fact) =>
      fact.stepCounts === undefined ||
      (fact.stepCounts.length === fact.steps.length &&
        fact.stepCounts.some((count) => count > 1)),
    { message: "stepCounts must match steps and include a repeated phrase" },
  )
  .refine(
    (fact) =>
      fact.stepHelpers === undefined ||
      (Object.keys(fact.stepHelpers).length > 0 &&
        Object.keys(fact.stepHelpers).every((step) =>
          fact.steps.includes(step),
        )),
    { message: "stepHelpers must be non-empty and name only captured steps" },
  );

const unparsedTestSchema = z
  .object({
    path: shortString,
    line: lineNumber,
    reason: shortString,
    changed: z.literal(true).optional(),
    scope: z
      .discriminatedUnion("kind", [
        z.object({ kind: z.literal("file") }).strict(),
        z
          .object({
            kind: z.literal("class"),
            name: shortString,
            testIds: z.array(shortString).max(MAX_REF_ENTRIES).optional(),
          })
          .strict(),
        z
          .object({
            kind: z.literal("tests"),
            testIds: z.array(shortString).min(1).max(MAX_REF_ENTRIES),
          })
          .strict(),
      ])
      .optional(),
    inSuite: z.literal(true).optional(),
  })
  .strict()
  .refine((entry) => !entry.inSuite || entry.changed, {
    message: "inSuite is set only beside changed",
  });

const catalogueEntrySchema = z
  .object({
    key: shortString,
    feature: shortString,
    given: shortString,
    when: shortString,
    then: z.array(shortString).min(1).max(MAX_ITEMS),
    testIds: z.array(shortString).max(1_000),
  })
  .strict();

const specEntrySchema = z
  .object({
    key: shortString,
    feature: shortString,
    given: shortString,
    when: shortString,
    then: z.array(shortString).min(1).max(MAX_ITEMS),
    path: shortString,
    line: lineNumber,
  })
  .strict();

const unreadSpecEntrySchema = z
  .object({
    path: shortString,
    line: lineNumber,
    reason: shortString,
    text: shortString,
  })
  .strict();

const cdcScenarioSchema = z
  .object({
    path: shortString,
    line: lineNumber,
    suite: z.array(shortString).max(MAX_ITEMS),
    // A `@cdc` scenario needs no name: it has no test ID.
    title: z.string().max(MAX_TEXT),
  })
  .strict();

const ignoredPathSchema = z
  .object({
    path: shortString,
    // A file within Git's 10 MiB read can hold more than a million tests.
    tests: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    scriptScope: z.literal(true).optional(),
  })
  .strict();

const reachMapSchema = z
  .record(shortString, z.array(shortString).min(1).max(1_000))
  .refine((map) => Object.keys(map).length <= 1_000, {
    message: "reach has more than 1000 prefixes",
  });

const capturedRefSchema = z
  .object({
    scriptsConfigured: z.literal(true).optional(),
    ref: shortString,
    tests: z.array(testFactSchema).max(MAX_REF_ENTRIES),
    unparsed: z.array(unparsedTestSchema).max(MAX_REF_ENTRIES).optional(),
    catalogue: z.array(catalogueEntrySchema).max(MAX_REF_ENTRIES).optional(),
    newlyIgnored: z.array(ignoredPathSchema).max(MAX_REF_ENTRIES).optional(),
    specs: z.array(specEntrySchema).max(MAX_REF_ENTRIES).optional(),
    unreadSpecs: z.array(unreadSpecEntrySchema).max(MAX_REF_ENTRIES).optional(),
    reach: reachMapSchema.optional(),
    cdcScenarios: z.array(cdcScenarioSchema).max(MAX_REF_ENTRIES).optional(),
  })
  .strict();

const changeStatusSchema = z.enum(["added", "modified", "deleted", "renamed"]);

const testChangeSchema = z
  .object({
    scriptCodeChanged: z.literal(true).optional(),
    scriptDiff: z.string().max(6000).optional(),
    path: shortString,
    status: changeStatusSchema,
    previousPath: shortString.optional(),
    testId: shortString.optional(),
    previousTestId: shortString.optional(),
    title: shortString.optional(),
    previousTitle: shortString.optional(),
    fileMovedOnly: z.literal(true).optional(),
    movedTo: shortString.optional(),
  })
  .strict()
  .refine((change) => !change.fileMovedOnly || change.status === "renamed", {
    message: "unchanged moved source requires a renamed file",
  })
  .refine((change) => !change.movedTo || change.status === "deleted", {
    message: "only a deleted test names the path its file moved to",
  });

const pathChangeSchema = z
  .object({
    path: shortString,
    status: changeStatusSchema,
  })
  .strict();

const capturedPathChangeSchema = pathChangeSchema.extend({
  movedTo: shortString.optional(),
  previousPath: shortString.optional(),
  commentOnly: z.literal(true).optional(),
});

const sourceDiffSchema = z
  .object({
    path: shortString,
    patch: z.string().max(200_100),
  })
  .strict();

const count = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);

const overCapRefinement = {
  message: "an over-cap entry must have found more than its cap",
};

// A list cut to its cap: the first `cap` entries kept, `found` in all.
const listOverCapSchema = z
  .object({
    list: z.enum([
      "codeChanges",
      "specChanges",
      "githubChanges",
      "testChanges",
      "changedFiles",
      "baseTestFiles",
      "headTestFiles",
      "headSpecFiles",
      "baseHelperModules",
      "headHelperModules",
      "baseTests",
      "headTests",
      "baseUnparsed",
      "headUnparsed",
      "headCdcScenarios",
      "baseCatalogue",
      "headCatalogue",
      "headSpecs",
      "headUnreadSpecs",
      "prBody",
    ]),
    found: count,
    cap: count,
  })
  .strict();

// Entries left out whole because one field was past its cap. Each list takes
// only the field kinds that can apply to it.
const FIELD_LISTS = {
  text: ["baseTests", "headTests", "headSpecs"],
  items: ["baseTests", "headTests", "headSpecs"],
  path: ["baseTestFiles", "headTestFiles", "headSpecFiles", "changedFiles"],
  lines: ["baseTestFiles", "headTestFiles", "headSpecFiles"],
  bytes: [
    "baseTestFiles",
    "headTestFiles",
    "headSpecFiles",
    "baseHelperModules",
    "headHelperModules",
    "changedFiles",
  ],
} as const;

const fieldOverCapSchema = z
  .object({
    list: z.enum([
      "baseTests",
      "headTests",
      "headSpecs",
      "baseTestFiles",
      "headTestFiles",
      "headSpecFiles",
      "baseHelperModules",
      "headHelperModules",
      "changedFiles",
    ]),
    field: z.enum(["text", "items", "path", "lines", "bytes"]),
    found: count,
    cap: count,
    dropped: count,
    // Only a file past capture's read names one: the largest.
    path: shortString.optional(),
  })
  .strict()
  .refine(
    // SAFETY: every FIELD_LISTS entry is a readonly tuple of string literals.
    (overCap) =>
      (FIELD_LISTS[overCap.field] as readonly string[]).includes(overCap.list),
    { message: "this list has no such field" },
  )
  .refine(
    (overCap) => (overCap.field === "bytes") === (overCap.path !== undefined),
    { message: "only a file past capture's read names its path" },
  );

const overCapSchema = z
  .union([fieldOverCapSchema, listOverCapSchema])
  .refine((overCap) => overCap.found > overCap.cap, overCapRefinement);

const invalidFileSchema = z
  .object({
    ref: z.enum(["base", "head"]),
    file: z.enum(["catalogue", "config", "reach"]),
    reason: shortString,
  })
  .strict();

// A file Git could not read whole (.agents/ARCHITECTURE.md, "What capture
// cannot read whole"). Only a kind with many files counts them, and capture
// reads the spec at the head only.
const unreadFileSchema = z
  .object({
    ref: z.enum(["base", "head"]),
    file: z.enum([
      "catalogue",
      "config",
      "test",
      "spec",
      "module",
      "source",
      "change",
    ]),
    path: shortString,
    reason: shortString,
    files: z.number().int().min(2).max(Number.MAX_SAFE_INTEGER).optional(),
  })
  .strict()
  .refine((refusal) => refusal.file !== "spec" || refusal.ref === "head", {
    message: "capture reads the spec at the head only",
  })
  .refine(
    (refusal) =>
      refusal.files === undefined ||
      !["catalogue", "config"].includes(refusal.file),
    { message: "the catalogue and config are single files" },
  );

const refusalSchema = z.union([invalidFileSchema, unreadFileSchema]);

// The schema's caps on the changed-path lists. Capture applies the same caps
// before it writes the artifact (.agents/ARCHITECTURE.md, "The capture
// caps"). MAX_TEST_CHANGES is also the most changed source files capture
// reads to tell an E2E support file from production code ("The read bound").
export const MAX_TEST_CHANGES = 10_000;
export const MAX_CODE_CHANGES = 100_000;
export const MAX_SPEC_CHANGES = 20_000;
export const MAX_GITHUB_CHANGES = 20_000;
const MAX_OVER_CAPS = 100;
export const MAX_REMOVED_LITERALS = 256;
export const MAX_REMOVED_LITERALS_PER_FILE = 32;

const changedFileGroupsSchema = z
  .array(
    z
      .object({
        kind: z.enum(["ci", "docs", "setup", "other"]),
        count: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
        example: shortString,
        paths: z.array(shortString).min(1).optional(),
      })
      .strict()
      .refine(
        ({ count, paths }) => paths === undefined || count === paths.length,
        "file group count must match the paths",
      ),
  )
  .min(1)
  .max(4)
  .refine(
    (groups) =>
      new Set(groups.map((group) => group.kind)).size === groups.length,
    "fileGroups must have distinct kinds",
  );

const captureArtifactSchema = z
  .object({
    schemaVersion: z.literal(1),
    fileGroups: changedFileGroupsSchema.optional(),
    e2eFileChanges: z.array(shortString).min(1).optional(),
    changedFileCount: z
      .number()
      .int()
      .min(0)
      .max(Number.MAX_SAFE_INTEGER)
      .optional(),
    ignoredFileCount: z
      .number()
      .int()
      .min(1)
      .max(Number.MAX_SAFE_INTEGER)
      .optional(),
    base: capturedRefSchema,
    head: capturedRefSchema,
    testChanges: z.array(testChangeSchema).max(MAX_TEST_CHANGES),
    prBody: z.string().max(MAX_PR_BODY),
    noDescription: z.literal(true).optional(),
    diffs: z.array(sourceDiffSchema).max(20),
    // Optional, so schemaVersion stays 1 and older artifacts still parse.
    codeChanges: z
      .array(capturedPathChangeSchema)
      .max(MAX_CODE_CHANGES)
      .optional(),
    specChanges: z.array(pathChangeSchema).max(MAX_SPEC_CHANGES).optional(),
    githubChanges: z.array(pathChangeSchema).max(MAX_GITHUB_CHANGES).optional(),
    removedLiterals: z
      .array(
        z
          .object({
            path: shortString,
            line: lineNumber,
            value: z
              .string()
              .min(6)
              .max(MAX_TEXT)
              .refine((value) => value.trim().length > 0),
            retainedFragments: z.array(shortString).max(MAX_ITEMS).optional(),
            removedLines: z
              .record(shortString, lineNumber)
              .refine((lines) => Object.keys(lines).length <= MAX_ITEMS)
              .optional(),
          })
          .strict(),
      )
      .max(MAX_REMOVED_LITERALS)
      .refine(
        (items) => {
          const counts = new Map<string, number>();

          for (const item of items)
            counts.set(item.path, (counts.get(item.path) ?? 0) + 1);

          return [...counts.values()].every(
            (count) => count <= MAX_REMOVED_LITERALS_PER_FILE,
          );
        },
        { message: "removed literals exceed the per-file cap" },
      )
      .optional(),
    unreadSources: count.optional(),
    changedEvidenceUnread: z.literal(true).optional(),
    changedEvidenceIncomplete: z.literal(true).optional(),
    changedE2EFile: z.boolean().optional(),
    narrowedTestScope: z.literal(true).optional(),
    catalogueEvidence: z
      .object({
        changed: z.boolean(),
        newKeys: z.array(shortString).max(MAX_REF_ENTRIES),
      })
      .strict()
      .optional(),
    unreadSourcesCap: z.number().int().positive().max(10_000_000).optional(),
    overCaps: z.array(overCapSchema).min(1).max(MAX_OVER_CAPS).optional(),
    // At most one entry per kind of file at each ref.
    refused: z
      .array(refusalSchema)
      .min(1)
      .max(15)
      .refine(
        (refused) =>
          new Set(refused.map(({ ref, file }) => `${ref}:${file}`)).size ===
          refused.length,
        { message: "one refusal per kind of file at each ref" },
      )
      .optional(),
  })
  .strict();

export function parseCaptureArtifact(value: unknown): CaptureArtifact {
  const result = captureArtifactSchema.safeParse(value);

  if (!result.success) {
    const detail = result.error.issues
      .slice(0, 5)
      .map((issue) => `${issue.path.join(".") || "<root>"}: ${issue.message}`)
      .join("; ");

    throw new Error(`Invalid BehaviorProof capture artifact: ${detail}`);
  }

  // SAFETY: captureArtifactSchema validates each CaptureArtifact field above.
  return githubOutOfCode(result.data as CaptureArtifact);
}

// #607: a capture from a build before #451 lists a changed file under
// `.github/`, such as a workflow, as production code. A current capture
// lists it under githubChanges, so read the older capture the same way.
// Those builds wrote no fileGroups, so there is no CI group to fill.
function githubOutOfCode(capture: CaptureArtifact): CaptureArtifact {
  const { codeChanges = [], githubChanges = [], ...rest } = capture;
  const code: CaptureArtifact["codeChanges"] = [];
  const listed = new Set(githubChanges.map(({ path }) => path));
  const github = [...githubChanges];

  for (const change of codeChanges)
    if (!change.path.startsWith(".github/")) code.push(change);
    else if (!listed.has(change.path)) {
      listed.add(change.path);
      github.push({ path: change.path, status: change.status });
    }

  if (code.length === codeChanges.length) return capture;

  return {
    ...rest,
    ...(code.length ? { codeChanges: code } : {}),
    ...githubWithinCap(github, rest.overCaps),
  };
}

// Keeps githubChanges within the list's cap and, past it, names the cut the
// way capture does, so the result parses again.
function githubWithinCap(
  github: PathChange[],
  overCaps: OverCap[] = [],
): Pick<CaptureArtifact, "githubChanges" | "overCaps"> {
  if (github.length <= MAX_GITHUB_CHANGES)
    return {
      githubChanges: github,
      ...(overCaps.length ? { overCaps } : {}),
    };

  return {
    githubChanges: github.slice(0, MAX_GITHUB_CHANGES),
    overCaps: withGithubCut(overCaps, github.length),
  };
}

// Records the githubChanges cut in its existing entry, or in a new one when
// the list has room. Capture already counted the paths it cut, and nothing
// names them, so a moved path may be one of them: the larger count never
// counts a path twice. A list already at its limit says the capture is cut
// many times over and keeps its entries.
function withGithubCut(overCaps: OverCap[], listed: number): OverCap[] {
  const at = overCaps.findIndex(({ list }) => list === "githubChanges");

  const cut = (found: number): OverCap => ({
    list: "githubChanges",
    found: Math.max(found, listed),
    cap: MAX_GITHUB_CHANGES,
  });

  if (at >= 0)
    return overCaps.map((overCap, i) =>
      i === at ? cut(overCap.found) : overCap,
    );

  return overCaps.length < MAX_OVER_CAPS ? [...overCaps, cut(0)] : overCaps;
}

export function parseCatalogue(value: unknown) {
  const result = z
    .array(catalogueEntrySchema)
    .max(MAX_REF_ENTRIES)
    .safeParse(value);

  if (!result.success) {
    throw new Error(`Invalid BehaviorProof catalogue: ${result.error.message}`);
  }

  const keys = new Map<string, string[]>();

  for (const entry of result.data) {
    const previous = keys.get(entry.key);

    if (previous)
      throw new Error(
        `Invalid BehaviorProof catalogue: duplicate key ${entry.key} for tests ${[...previous, ...entry.testIds].join(", ")}. Give the tests distinct titles and regenerate the report.`,
      );
    keys.set(entry.key, entry.testIds);
  }

  return result.data;
}

// The first problem a schema found, as "path: message", for a sentence.
function firstIssue(error: z.ZodError): string {
  const issue = error.issues[0]!;
  const at = issue.path.join(".");

  return at ? `${at}: ${issue.message}` : issue.message;
}

function parseJson(source: string): { value: unknown } | { reason: string } {
  try {
    return { value: JSON.parse(source) };
  } catch (error) {
    // SAFETY: JSON.parse throws a SyntaxError for invalid JSON text.
    return { reason: (error as Error).message };
  }
}

// A committed catalogue for capture: every valid entry, however many, or the
// reason it cannot be read. Capture applies the list cap itself
// (.agents/ARCHITECTURE.md, "What capture can only count after reading").
export function readCatalogue(
  source: string,
): { entries: CatalogueEntry[] } | { reason: string } {
  const json = parseJson(source);

  if ("reason" in json) return json;
  const result = z.array(catalogueEntrySchema).safeParse(json.value);

  return result.success
    ? { entries: result.data }
    : { reason: firstIssue(result.error) };
}

// Assessment settings are committed and non-secret. API keys never live here;
// they come from env or gitignored `.behaviorproof/local.json` (see runtime-config).
export type AssessmentConfig = {
  provider?: "openai" | "anthropic";
  enabled: boolean;
  model?: string;
};

// A path prefix mapped to the catalogue keys of the behaviours that sit
// under it. Read from the head config only, by one resolver (src/reach.ts).
export type ReachMap = Record<string, string[]>;

export type BehaviorProofConfig = {
  playwrightImports: string[];
  ignore: string[];
  // Read Cucumber `.feature` files as tests. Off until a results adapter
  // ships, so a repository that has them sees no change on upgrade.
  cucumber: boolean;
  scripts: string[];
  unittest: boolean;
  xcuitest: boolean;
  assessment: AssessmentConfig;
  reach: ReachMap;
};

export const CONFIG_PATH = ".behaviorproof/config.json";

// What a repository without a config file gets.
export const DEFAULT_CONFIG: BehaviorProofConfig = {
  playwrightImports: ["@playwright/test"],
  ignore: [],
  cucumber: false,
  scripts: [],
  unittest: false,
  xcuitest: false,
  assessment: { enabled: false },
  reach: {},
};

const assessmentSchema = z
  .object({
    provider: z.enum(["openai", "anthropic"]).optional(),
    enabled: z.boolean().optional(),
    model: shortString.optional(),
  })
  .strict()
  .optional();

const configSchema = z
  .object({
    playwrightImports: z.array(shortString).min(1).max(100).optional(),
    ignore: z.array(shortString).max(100).optional(),
    cucumber: z.boolean().optional(),
    scripts: z
      .array(
        shortString
          .refine(
            (path) =>
              !path.startsWith("/") &&
              !/^[a-z]:/i.test(path) &&
              !path.includes("\\") &&
              !path.split("/").includes("..") &&
              !path.startsWith(":") &&
              !path.startsWith("!"),
            "script patterns must be repository-relative paths without ..",
          )
          .refine(
            (path) =>
              path
                .split("/")
                .every(
                  (segment) => !segment.includes("**") || segment === "**",
                ),
            "scripts: ** must be a whole path segment",
          ),
      )
      .max(100)
      .optional(),
    unittest: z.boolean().optional(),
    xcuitest: z.boolean().optional(),
    assessment: assessmentSchema,
    reach: reachMapSchema.optional(),
  })
  .strict();

function toConfig(data: z.infer<typeof configSchema>): BehaviorProofConfig {
  const assessment = data.assessment;

  return {
    playwrightImports: data.playwrightImports ?? [
      ...DEFAULT_CONFIG.playwrightImports,
    ],
    ignore: data.ignore ?? [],
    cucumber: data.cucumber ?? false,
    scripts: data.scripts ?? [],
    unittest: data.unittest ?? false,
    xcuitest: data.xcuitest ?? false,
    assessment: {
      enabled: assessment?.enabled ?? false,
      ...(assessment?.provider ? { provider: assessment.provider } : {}),
      ...(assessment?.model ? { model: assessment.model } : {}),
    },
    reach: data.reach ?? {},
  };
}

export function parseConfig(value: unknown): BehaviorProofConfig {
  const result = configSchema.safeParse(value);

  if (!result.success) {
    throw new Error(`Invalid BehaviorProof config: ${result.error.message}`);
  }

  return toConfig(result.data);
}

type ReadConfigResult = {
  config: BehaviorProofConfig;
  refused?: { file: "config" | "reach"; reason: string };
};

// A committed config for capture. A config that is valid but for its reach
// map keeps everything else; any other problem gives the default config.
// Either way the reason travels (.agents/ARCHITECTURE.md, "What capture can
// only count after reading").
export function readConfig(source: string): ReadConfigResult {
  const json = parseJson(source);

  if ("reason" in json)
    return {
      config: DEFAULT_CONFIG,
      refused: { file: "config", reason: json.reason },
    };
  const whole = configSchema.safeParse(json.value);

  if (whole.success) return { config: toConfig(whole.data) };
  const parsed = z.record(z.string(), z.unknown()).safeParse(json.value);

  if (parsed.success && "reach" in parsed.data) {
    const { reach, ...rest } = parsed.data;
    const withoutReach = configSchema.safeParse(rest);
    const reachResult = reachMapSchema.safeParse(reach);

    if (withoutReach.success && !reachResult.success)
      return {
        config: toConfig(withoutReach.data),
        refused: { file: "reach", reason: firstIssue(reachResult.error) },
      };
  }

  return {
    config: DEFAULT_CONFIG,
    refused: { file: "config", reason: firstIssue(whole.error) },
  };
}

export type LocalConfig = {
  anthropicApiKey?: string;
  openaiApiKey?: string;
};

export const LOCAL_CONFIG_PATH = ".behaviorproof/local.json";

// Secrets only. Never commit this file; `.gitignore` lists it.
export function parseLocalConfig(value: unknown): LocalConfig {
  const result = z
    .object({
      anthropicApiKey: z.string().trim().min(1).max(4_096).optional(),
      openaiApiKey: z.string().trim().min(1).max(4_096).optional(),
    })
    .strict()
    .safeParse(value);

  if (!result.success) {
    throw new Error(
      `Invalid BehaviorProof local config: ${result.error.message}`,
    );
  }

  return {
    ...(result.data.anthropicApiKey
      ? { anthropicApiKey: result.data.anthropicApiKey }
      : {}),
    ...(result.data.openaiApiKey
      ? { openaiApiKey: result.data.openaiApiKey }
      : {}),
  };
}
