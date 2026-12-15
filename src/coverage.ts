import type { ChangedHeadPath } from "./capture.js";
import { number, statement } from "./english.js";
import type {
  BehaviourReport,
  CaptureArtifact,
  CodeBehaviour,
  TestFact,
} from "./types.js";
// Coverage evidence is advisory data from the pull request's own CI run.
// This stage validates and intersects it; no gate reads its output (ADR 0011).
import { createHash } from "node:crypto";
import { z } from "zod";
import {
  bindResults,
  onlyEntry,
  resultsInputSchema,
  type ResultsBindingInput,
  type ResultsBinding,
} from "./results.js";

export const COVERAGE_LIMITS = { bytes: 10_485_760, entries: 20_000 } as const;
const text = z.string().min(1).max(4_096);

const repositoryPath = text.refine(
  (value) =>
    !value.startsWith("/") &&
    !value.includes("\\") &&
    !value.split("/").some((segment) => segment === "." || segment === ".."),
);

const line = z.number().int().min(1).max(10_000_000);

const ranges = z
  .array(z.tuple([line, line]).refine(([start, end]) => start <= end))
  .max(COVERAGE_LIMITS.entries);

const fileLines = z.object({ path: repositoryPath, lines: ranges }).strict();

const COVERAGE_OMISSIONS = [
  "tests-cap",
  "files-cap",
  "lines-cap",
  "byte-budget",
  "no-source-map",
  "not-classified",
  "not-in-head",
  "execution-missing",
  "browser-incomplete",
  "server-unavailable",
] as const;

export type CoverageOmission = (typeof COVERAGE_OMISSIONS)[number];

const coverageFileSchema = z
  .object({
    schemaVersion: z.literal(1),
    commitSha: z.string().regex(/^[0-9a-f]{40}$/),
    complete: z.boolean(),
    executions: z
      .array(
        z
          .object({ project: text, shard: text, reported: z.boolean() })
          .strict(),
      )
      .max(COVERAGE_LIMITS.entries),
    recorded: z
      .array(z.object({ path: repositoryPath, executable: ranges }).strict())
      .max(COVERAGE_LIMITS.entries),
    tests: z
      .array(
        z
          .object({
            testId: text,
            files: z.array(fileLines).max(COVERAGE_LIMITS.entries),
          })
          .strict(),
      )
      .max(COVERAGE_LIMITS.entries),
    shared: z.array(fileLines).max(COVERAGE_LIMITS.entries),
    omitted: z
      .array(
        z
          .object({
            reason: z.enum(COVERAGE_OMISSIONS),
            count: z.number().int().nonnegative(),
            testId: text.optional(),
            path: repositoryPath.optional(),
          })
          .strict(),
      )
      .max(COVERAGE_OMISSIONS.length),
  })
  .strict();

export type CoverageFile = z.infer<typeof coverageFileSchema>;

export type LineRange = [number, number];

export type CoverageLines = { path: string; lines: LineRange[] };

export type NoCoverage = { readable: false; reason: string };

export type ReadableCoverage = CoverageFile & {
  readable: true;
  artifactSha256: string;
  runId?: number;
  runUrl?: string;
  attempt?: number;
};

export type CoverageRead = ReadableCoverage | NoCoverage;

interface CoverageBindingReasons {
  readonly "no pull_request run of the test workflow": string;
  readonly "no pull_request run of the test workflow in this repository": string;
  readonly "no run of the test workflow for the head commit": string;
  readonly "no completed run of the test workflow for the head commit": string;
  readonly "the run has no results artifact": string;
  readonly "the results artifact is from another attempt of the run": string;
  readonly "the results artifact has expired": string;
  readonly "the results artifact declares N bytes, more than the 10,485,760-byte cap": string;
  readonly [name: string]: string;
}

export const COVERAGE_BINDING_REASONS: CoverageBindingReasons = {
  "no pull_request run of the test workflow":
    "no pull_request run of the coverage workflow",
  "no pull_request run of the test workflow in this repository":
    "no pull_request run of the coverage workflow in this repository",
  "no run of the test workflow for the head commit":
    "no run of the coverage workflow for the head commit",
  "no completed run of the test workflow for the head commit":
    "no completed run of the coverage workflow for the head commit",
  "the run has no results artifact": "the run has no coverage artifact",
  "the results artifact is from another attempt of the run":
    "the coverage artifact is from another attempt of the run",
  "the results artifact has expired": "the coverage artifact has expired",
  "the results artifact declares N bytes, more than the 10,485,760-byte cap":
    "the coverage artifact declares N bytes, more than the 10,485,760-byte cap",
};

export function bindCoverage(input: ResultsBindingInput): ResultsBinding {
  const binding = bindResults(input);

  if (binding.bound) return binding;

  const size =
    /^the results artifact declares ([\d,]+) bytes, more than the 10,485,760-byte cap$/.exec(
      binding.reason,
    );

  const key = size ? binding.reason.replace(size[1]!, "N") : binding.reason;
  const translated = COVERAGE_BINDING_REASONS[key];

  if (!translated)
    return { bound: false, reason: "the coverage artifact could not be bound" };

  return {
    bound: false,
    reason: size ? translated.replace("N", size[1]!) : translated,
  };
}

export const COVERAGE_LOOKUP_REASONS = {
  runs: "the head commit has more than 100 workflow runs",
  attempts:
    "the coverage workflow has more than 100 attempts for the head commit",
  artifacts:
    "a run of the coverage workflow has more than 100 coverage artifacts",
  read: "the lookup could not read the coverage workflow's runs or artifacts",
  download: "the coverage artifact could not be downloaded",
} as const;

// Reuse the metadata and local-file contracts without widening the results input.
export const coverageInputSchema = z.union([
  resultsInputSchema.options[0],
  resultsInputSchema.options[1],
  z
    .object({
      workflow: text,
      artifact: text,
      reason: z.enum(Object.values(COVERAGE_LOOKUP_REASONS)),
    })
    .strict(),
]);

export type CoverageInput = z.infer<typeof coverageInputSchema>;

const no = (reason: string): NoCoverage => ({ readable: false, reason });

function orderIssue(file: CoverageFile): string | undefined {
  const increasing = <T>(items: T[], before: (a: T, b: T) => boolean) =>
    items.every(
      (item, index) => index === 0 || before(items[index - 1]!, item),
    );

  if (
    !increasing(
      file.executions,
      (a, b) =>
        a.project < b.project || (a.project === b.project && a.shard < b.shard),
    )
  )
    return "executions must be sorted and unique";

  if (!increasing(file.tests, (a, b) => a.testId < b.testId))
    return "tests must be sorted and unique";

  if (
    !increasing(
      file.omitted,
      (a, b) =>
        COVERAGE_OMISSIONS.indexOf(a.reason) <
        COVERAGE_OMISSIONS.indexOf(b.reason),
    )
  )
    return "omitted must be sorted and unique";

  const lists = [
    {
      name: "recorded",
      files: file.recorded.map((entry) => ({
        path: entry.path,
        lines: entry.executable,
      })),
    },
    { name: "shared", files: file.shared },
    ...file.tests.map((test, index) => ({
      name: `tests.${index}.files`,
      files: test.files,
    })),
  ];

  for (const list of lists) {
    if (!increasing(list.files, (a, b) => a.path < b.path))
      return `${list.name} must be sorted and unique`;

    for (const [index, entry] of list.files.entries())
      if (!increasing(entry.lines, (a, b) => a[1] + 1 < b[0]))
        return `${list.name}.${index} line ranges must be sorted and merged`;
  }

  return undefined;
}

/** Local proof form: validate the file and hash its raw bytes, with no run binding. */
export function readCoverageFile(
  bytes: Uint8Array,
  headSha: string,
): CoverageRead {
  if (bytes.byteLength > COVERAGE_LIMITS.bytes)
    return no("the coverage file is larger than the 10,485,760-byte cap");
  let json: unknown;

  try {
    json = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return no("the coverage is not valid UTF-8 JSON");
  }

  const parsed = coverageFileSchema.safeParse(json);

  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;

    return no(
      `the coverage fails the schema at ${issue.path.length ? issue.path.map(String).join(".") : "the top level"}: ${issue.code}`,
    );
  }

  const file = parsed.data;

  if (file.commitSha !== headSha.toLowerCase())
    return no("the coverage is for another commit");
  const issue = orderIssue(file);

  if (issue) return no(`the coverage ${issue}`);

  if (file.complete) {
    if (!file.executions.length)
      return no("the coverage is complete but has no executions");

    if (file.executions.some((entry) => !entry.reported))
      return no("the coverage is complete but has an unreported execution");

    if (file.omitted.some((entry) => entry.count > 0))
      return no("the coverage is complete but has omissions");
  }

  return {
    readable: true,
    ...file,
    artifactSha256: createHash("sha256").update(bytes).digest("hex"),
  };
}

/** Bind before unpacking. Every refusal leaves the reach map in place. */
export function readCoverage(
  input: ResultsBindingInput & { bytes: Uint8Array },
): CoverageRead {
  const binding = bindCoverage(input);

  if (!binding.bound) return no(binding.reason);

  if (input.bytes.byteLength > COVERAGE_LIMITS.bytes)
    return no(
      `the downloaded artifact has ${number(input.bytes.byteLength)} bytes, more than the ${number(COVERAGE_LIMITS.bytes)}-byte cap`,
    );

  try {
    const bytes = Buffer.from(
      input.bytes.buffer,
      input.bytes.byteOffset,
      input.bytes.byteLength,
    );

    const entry = onlyEntry(bytes);

    if ("reason" in entry) return no(entry.reason);
    const file = readCoverageFile(entry.data, input.headSha);

    if (!file.readable) return file;

    return {
      ...file,
      artifactSha256: createHash("sha256").update(bytes).digest("hex"),
      runId: binding.run.id,
      runUrl: binding.run.url,
      attempt: binding.run.attempt,
    };
  } catch {
    return no("the artifact is not a readable zip archive");
  }
}

export type CoveragePath = {
  path: string;
  runBy: { testId: string; lines: LineRange[] }[];
  unrun: LineRange[];
  setupOnly: LineRange[];
  observedInSetup: LineRange[];
  unavailable: LineRange[];
  reachFallback: boolean;
};

type CoverageSource = {
  schemaVersion: 1;
  workflow: string;
  artifact: string;
  // A recording read on the reader's own machine, not from a CI run.
  local?: true;
  paths: CoveragePath[];
};

export type CoverageOutput = CoverageSource &
  (
    | { read: false; reason: string }
    | {
        read: true;
        runId?: number;
        runUrl?: string;
        attempt?: number;
        artifactSha256: string;
        commitSha: string;
        complete: boolean;
        filteredOut: number;
      }
  );

export type CoverageTest = Pick<TestFact, "id" | "title" | "path" | "line"> & {
  files: CoverageLines[];
};

export type CoverageBehaviour = CodeBehaviour & {
  runBy: CoverageTest[];
  fallback: string[];
};

export type CoverageView = {
  output: CoverageOutput;
  behaviours: CoverageBehaviour[];
  unaccepted: CoverageTest[];
  tests: Map<string, CoverageTest>;
  // Change records have no test ID; their object identity joins back to capture.
  intent: Map<BehaviourReport["changeRecords"][number], CoverageLines[]>;
  hasOutcomes: boolean;
  // Why a recording is incomplete, as the recording says. Absent when it is
  // complete or was not read. It stays out of coverage.json.
  omitted?: CoverageOmission[];
};

function intersect(a: LineRange[], b: LineRange[]): LineRange[] {
  const result: LineRange[] = [];

  let i = 0,
    j = 0;

  while (i < a.length && j < b.length) {
    const left = a[i]!,
      right = b[j]!;

    const start = Math.max(left[0], right[0]),
      end = Math.min(left[1], right[1]);

    if (start <= end) result.push([start, end]);

    if (left[1] < right[1]) i++;
    else j++;
  }

  return result;
}

function merge(ranges: LineRange[]): LineRange[] {
  const result: LineRange[] = [];

  for (const [start, end] of [...ranges].sort((a, b) => a[0] - b[0])) {
    const previous = result.at(-1);

    if (previous && start <= previous[1] + 1)
      previous[1] = Math.max(previous[1], end);
    else result.push([start, end]);
  }

  return result;
}

function subtract(a: LineRange[], b: LineRange[]): LineRange[] {
  const result: LineRange[] = [];
  let j = 0;

  for (const [start, end] of a) {
    let next = start;

    while (j < b.length && b[j]![1] < next) j++;
    let k = j;

    while (k < b.length && b[k]![0] <= end) {
      const [from, to] = b[k]!;

      if (from > next) result.push([next, from - 1]);
      next = Math.max(next, to + 1);

      if (next > end) break;
      k++;
    }

    if (next <= end) result.push([next, end]);
    j = k;
  }

  return result;
}

/** Union test ranges by path for a behaviour's one rendered line. */
export function coverageRanges(tests: CoverageTest[]): CoverageLines[] {
  const paths = new Map<string, LineRange[]>();

  for (const test of tests)
    for (const file of test.files)
      paths.set(file.path, [...(paths.get(file.path) ?? []), ...file.lines]);

  return [...paths]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([path, lines]) => ({ path, lines: merge(lines) }));
}

/**
 * A path's changed head lines, with the changed lines its head source holds
 * no code on (blank lines and comments), when the caller could read them.
 */
export type ChangedLines = ChangedHeadPath & { noCode?: LineRange[] };

type FoundPath = {
  changed: ChangedLines;
  runBy: CoveragePath["runBy"];
  unnamed: LineRange[];
};

// One changed path's outcome per changed line (contract, "Per changed
// line"). In a complete recording of a recorded path, a changed line whose
// head source holds no code, a blank line or a comment, cannot run, so it
// needs no outcome and is not unavailable. A code line without an outcome
// stays unavailable.
function pathOutcome(
  path: string,
  found: FoundPath,
  recording: {
    complete: boolean;
    shared: LineRange[];
    recorded: LineRange[] | undefined;
  },
): CoveragePath {
  const { complete, recorded } = recording;
  const changedLines = merge(found.changed.lines);
  const named = merge(found.runBy.flatMap((test) => test.lines));
  const unnamed = merge(found.unnamed);
  const setup = subtract(intersect(changedLines, recording.shared), named);
  const setupOnly = complete ? subtract(setup, unnamed) : [];
  const observedInSetup = complete ? [] : subtract(setup, unnamed);

  const unrun = complete
    ? subtract(
        intersect(changedLines, recorded ?? []),
        merge([...named, ...unnamed, ...setup]),
      )
    : [];

  const notCode =
    complete && recorded
      ? subtract(
          intersect(changedLines, merge([...(found.changed.noCode ?? [])])),
          recorded,
        )
      : [];

  const unavailable = subtract(
    changedLines,
    merge([...named, ...setupOnly, ...observedInSetup, ...unrun, ...notCode]),
  );

  return {
    path,
    runBy: found.runBy,
    unrun,
    setupOnly,
    observedInSetup,
    unavailable,
    reachFallback:
      found.changed.deletionOnly ||
      !changedLines.length ||
      !!(setupOnly.length || observedInSetup.length || unavailable.length),
  };
}

/** The only join to capture. Coverage stays outside BehaviourReport and its digest. */
export function coverageView(input: {
  capture: CaptureArtifact;
  report: BehaviourReport;
  coverage: CoverageRead;
  changed: Map<string, ChangedLines> | undefined;
  workflow: string;
  artifact: string;
  reason?: string;
}): CoverageView {
  const { capture, report, coverage, changed } = input;

  const source: CoverageSource = {
    schemaVersion: 1,
    workflow: input.workflow,
    artifact: input.artifact,
    paths: [],
  };

  const empty = {
    behaviours: [],
    unaccepted: [],
    tests: new Map<string, CoverageTest>(),
    intent: new Map(),
    hasOutcomes: false,
  };

  if (!coverage.readable)
    return {
      ...empty,
      output: { ...source, read: false, reason: coverage.reason },
    };

  if (!changed)
    return {
      ...empty,
      output: {
        ...source,
        read: false,
        reason: input.reason ?? "Git could not give the changed lines",
      },
    };

  const headTests = new Map(
    capture.head.tests
      .filter((test) => !test.id.startsWith("file:"))
      .map((test) => [test.id, test]),
  );

  const kept = coverage.tests
    .filter((test) => headTests.has(test.testId))
    .slice(0, COVERAGE_LIMITS.entries);

  const keptIds = new Set(kept.map((test) => test.testId));

  const paths = new Map<string, FoundPath>();

  for (const change of report.code?.changes ?? []) {
    const headLines =
      change.status === "deleted" ? undefined : changed.get(change.path);

    paths.set(change.path, {
      changed: headLines ?? { lines: [], deletionOnly: true },
      runBy: [],
      unnamed: [],
    });
  }

  const tests = new Map<string, CoverageTest>();

  for (const test of coverage.tests) {
    const named = keptIds.has(test.testId);
    const files: CoverageLines[] = [];

    for (const file of test.files) {
      const path = paths.get(file.path);

      if (!path) continue;
      const lines = intersect(path.changed.lines, file.lines);

      if (!lines.length) continue;

      if (named) {
        path.runBy.push({ testId: test.testId, lines });
        files.push({ path: file.path, lines });
      } else path.unnamed.push(...lines);
    }

    if (named && files.length)
      tests.set(test.testId, { ...headTests.get(test.testId)!, files });
  }

  const shared = new Map(
    coverage.shared.map((file) => [file.path, file.lines]),
  );

  const recorded = new Map(
    coverage.recorded.map((file) => [file.path, file.executable]),
  );

  for (const [path, found] of paths)
    source.paths.push(
      pathOutcome(path, found, {
        complete: coverage.complete,
        shared: shared.get(path) ?? [],
        recorded: recorded.get(path),
      }),
    );

  source.paths.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  const fallbackPaths = new Set(
    source.paths.filter((path) => path.reachFallback).map((path) => path.path),
  );

  // Deleted paths have no head lines and always retain their reach links.
  for (const change of report.code?.changes ?? [])
    if (change.status === "deleted") fallbackPaths.add(change.path);

  const changedIds = new Set(
    capture.testChanges.flatMap((change) =>
      [change.testId, change.previousTestId].filter((id): id is string => !!id),
    ),
  );

  const changedKeys = new Set(
    [
      ...(capture.base.catalogue ?? []),
      ...(capture.head.catalogue ?? []),
    ].flatMap((entry) =>
      entry.testIds.some((id) => changedIds.has(id)) ? [entry.key] : [],
    ),
  );

  const reachByKey = new Map(
    report.code?.behaviours.map((behaviour) => [behaviour.key, behaviour]),
  );

  const behaviours: CoverageBehaviour[] = [];
  const acceptedIds = new Set<string>();

  // placeReach, called by policy, preserves the head catalogue's order.
  for (const entry of capture.head.catalogue ?? []) {
    entry.testIds.forEach((id) => acceptedIds.add(id));

    if (changedKeys.has(entry.key)) continue;

    const runBy = entry.testIds.flatMap((id) =>
      tests.has(id) ? [tests.get(id)!] : [],
    );

    const fallback = (reachByKey.get(entry.key)?.paths ?? []).filter((path) =>
      fallbackPaths.has(path),
    );

    if (!runBy.length && !fallback.length) continue;
    behaviours.push({
      key: entry.key,
      feature: entry.feature,
      statement: statement(entry.given, entry.when, entry.then),
      paths: fallback,
      tests: runBy.length ? runBy : (reachByKey.get(entry.key)?.tests ?? []),
      runBy,
      fallback,
    });
  }

  const intent = new Map<
    BehaviourReport["changeRecords"][number],
    CoverageLines[]
  >();

  for (const record of report.changeRecords) {
    // Each record is made from the corresponding captured change, with its head line.
    const fact = capture.head.tests.find(
      (test) =>
        test.path === record.path &&
        test.title === record.title &&
        test.line === record.line,
    );

    if (fact && tests.has(fact.id))
      intent.set(record, tests.get(fact.id)!.files);
  }

  return {
    output: {
      ...source,
      read: true,
      artifactSha256: coverage.artifactSha256,
      commitSha: coverage.commitSha,
      complete: coverage.complete,
      filteredOut: coverage.tests.length - kept.length,
      ...(coverage.runId === undefined
        ? {}
        : {
            runId: coverage.runId,
            runUrl: coverage.runUrl!,
            attempt: coverage.attempt!,
          }),
    },
    behaviours,
    tests,
    intent,
    ...(coverage.complete
      ? {}
      : { omitted: coverage.omitted.map(({ reason }) => reason) }),
    unaccepted: [...tests.values()].filter((test) => !acceptedIds.has(test.id)),
    hasOutcomes: source.paths.some(
      (path) =>
        path.runBy.length ||
        path.unrun.length ||
        path.setupOnly.length ||
        path.observedInSetup.length,
    ),
  };
}
