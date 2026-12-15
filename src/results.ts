// The test results contract (ADR 0007). A pull request's
// results come from its own CI run, which executes pull-request code, so they
// are untrusted input. This module binds one artifact to the pull request,
// unpacks it in memory and validates it. It is pure: no network call, no
// file written, nothing executed. Every failure is "no results" with one
// reason, and the reasons and their order are written down in
// .agents/ARCHITECTURE.md ("The results file").
import { createHash } from "node:crypto";
import { inflateRawSync } from "node:zlib";

import { z } from "zod";

export const RESULTS_LIMITS = {
  /** Packed, declared and unpacked: the same cap for each. */
  bytes: 10 * 1024 * 1024,
  rows: 100_000,
} as const;

const MAX_TEXT = 4_096;
const MAX_LINE = 10_000_000;
const text = z.string().min(1).max(MAX_TEXT);

const RESULT_OUTCOMES = [
  "passed",
  "failed",
  "unbuilt",
  "timed-out",
  "did-not-run",
] as const;

const stepPartSchema = z
  .object({
    line: z.number().int().min(1).max(MAX_LINE),
    keyword: z.enum(["Given", "When", "Then"]),
    outcome: z.enum(["passed", "failed", "unbuilt", "did-not-run"]),
    asserted: z.number().int().min(0).max(1_000).optional(),
  })
  .strict();

const resultRowSchema = z
  .object({
    testId: text,
    outcome: z.enum(RESULT_OUTCOMES),
    path: text.optional(),
    line: z.number().int().min(1).max(MAX_LINE).optional(),
    message: text.optional(),
    durationMs: z.number().int().min(0).optional(),
    steps: z.array(stepPartSchema).min(1).max(100).optional(),
  })
  .strict();

const resultsFileSchema = z
  .object({
    schemaVersion: z.literal(1),
    commitSha: z.string().regex(/^[0-9a-f]{40}$/),
    rows: z.array(resultRowSchema).max(RESULTS_LIMITS.rows),
  })
  .strict();

export type ResultRow = z.infer<typeof resultRowSchema>;

export type ResultOutcome = (typeof RESULT_OUTCOMES)[number];

/** One attempt of one run of the named test workflow, as the API lists it. */
export type ResultsRun = {
  id: number;
  url: string;
  event: string;
  /** The repository the run belongs to, `owner/name`. */
  repository: string;
  headSha: string;
  attempt: number;
  status: string;
  attemptStartedAt: string;
  workflowPath: string;
};

/** One artifact of a run, as the API lists it (per run, not per attempt). */
export type ResultsArtifact = {
  id: number;
  runId: number;
  name: string;
  sizeInBytes: number;
  createdAt: string;
  expired: boolean;
};

export type ResultsBindingInput = {
  headSha: string;
  repository: string;
  artifactName: string;
  runs: ResultsRun[];
  artifacts: ResultsArtifact[];
};

export type ResultsBinding =
  | { bound: true; run: ResultsRun; artifact: ResultsArtifact }
  | { bound: false; reason: string };

export type ReadableResults = {
  readable: true;
  runId: number;
  runUrl: string;
  attempt: number;
  workflowPath: string;
  artifactSha256: string;
  commitSha: string;
  rows: ResultRow[];
};

export type NoResults = { readable: false; reason: string };

function formatNumber(value: number): string {
  return value.toLocaleString("en-GB");
}

const CAP = `the ${formatNumber(RESULTS_LIMITS.bytes)}-byte cap`;

function newer<T>(
  a: T,
  b: T,
  time: (item: T) => number,
  tie: (item: T) => number[],
): T {
  const [ta, tb] = [time(a), time(b)];

  if (ta !== tb) return ta > tb ? a : b;
  const [ka, kb] = [tie(a), tie(b)];

  for (let index = 0; index < ka.length; index += 1)
    if (ka[index] !== kb[index]) return ka[index]! > kb[index]! ? a : b;

  return a;
}

/**
 * Which artifact belongs to the pull request's head commit, decided from
 * metadata alone, so the action downloads only that one and only when its
 * declared size fits.
 */
export function bindResults(input: ResultsBindingInput): ResultsBinding {
  const no = (reason: string): ResultsBinding => ({ bound: false, reason });
  const pullRequest = input.runs.filter((run) => run.event === "pull_request");

  if (!pullRequest.length)
    return no("no pull_request run of the test workflow");
  const here = pullRequest.filter((run) => run.repository === input.repository);

  if (!here.length)
    return no("no pull_request run of the test workflow in this repository");
  const head = input.headSha.toLowerCase();
  const forHead = here.filter((run) => run.headSha.toLowerCase() === head);

  if (!forHead.length)
    return no("no run of the test workflow for the head commit");
  const started = (run: ResultsRun) => Date.parse(run.attemptStartedAt);

  const completed = forHead.filter(
    (run) => run.status === "completed" && Number.isFinite(started(run)),
  );

  if (!completed.length)
    return no("no completed run of the test workflow for the head commit");

  const latest = completed.reduce((a, b) =>
    newer(a, b, started, (run) => [run.id, run.attempt]),
  );

  // An artifact belongs to an attempt when it was created after that attempt
  // started and before the run's next attempt started.
  const from = started(latest);

  const until = Math.min(
    Infinity,
    ...forHead
      .filter((run) => run.id === latest.id && run.attempt > latest.attempt)
      .map(started)
      .filter(Number.isFinite),
  );

  const named = input.artifacts.filter(
    (artifact) =>
      artifact.runId === latest.id && artifact.name === input.artifactName,
  );

  if (!named.length) return no("the run has no results artifact");
  const created = (artifact: ResultsArtifact) => Date.parse(artifact.createdAt);

  const fromAttempt = named.filter(
    (artifact) => created(artifact) >= from && created(artifact) < until,
  );

  if (!fromAttempt.length)
    return no("the results artifact is from another attempt of the run");

  const artifact = fromAttempt.reduce((a, b) =>
    newer(a, b, created, (item) => [item.id]),
  );

  if (artifact.expired) return no("the results artifact has expired");

  if (artifact.sizeInBytes > RESULTS_LIMITS.bytes)
    return no(
      `the results artifact declares ${formatNumber(artifact.sizeInBytes)} bytes, more than ${CAP}`,
    );

  return { bound: true, run: latest, artifact };
}

/** Reads the bound artifact's bytes. Never throws: anything wrong is no results. */
export function readResults(
  input: ResultsBindingInput & { bytes: Uint8Array },
): ReadableResults | NoResults {
  const no = (reason: string): NoResults => ({ readable: false, reason });

  try {
    const binding = bindResults(input);

    if (!binding.bound) return no(binding.reason);

    const bytes = Buffer.from(
      input.bytes.buffer,
      input.bytes.byteOffset,
      input.bytes.byteLength,
    );

    if (bytes.length > RESULTS_LIMITS.bytes)
      return no(
        `the downloaded artifact has ${formatNumber(bytes.length)} bytes, more than ${CAP}`,
      );
    const entry = onlyEntry(bytes);

    if ("reason" in entry) return no(entry.reason);
    const file = resultsFromJson(entry.data, input.headSha);

    if (!file.readable) return file;

    return {
      readable: true,
      runId: binding.run.id,
      runUrl: binding.run.url,
      attempt: binding.run.attempt,
      workflowPath: binding.run.workflowPath,
      artifactSha256: createHash("sha256").update(bytes).digest("hex"),
      commitSha: file.commitSha,
      rows: file.rows,
    };
  } catch {
    return no("the artifact is not a readable zip archive");
  }
}

// Checks 20 to 22: the one JSON file, whether unpacked or read directly.
function resultsFromJson(
  data: Uint8Array,
  headSha: string,
): { readable: true; commitSha: string; rows: ResultRow[] } | NoResults {
  const no = (reason: string): NoResults => ({ readable: false, reason });
  let json: unknown;

  try {
    json = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data));
  } catch {
    return no("the results are not valid UTF-8 JSON");
  }

  const parsed = resultsFileSchema.safeParse(json);

  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;

    const at = issue.path.length
      ? issue.path.map(String).join(".")
      : "the top level";

    return no(`the results fail the schema at ${at}: ${issue.code}`);
  }

  if (parsed.data.commitSha !== headSha.toLowerCase())
    return no("the results are for another commit");

  return {
    readable: true,
    commitSha: parsed.data.commitSha,
    rows: parsed.data.rows,
  };
}

/**
 * A results file read directly, for synthetic proof (.agents/ARCHITECTURE.md,
 * "The results input"): checks 20 to 22 only, so it never throws.
 */
export function readResultsFile(
  bytes: Uint8Array,
  headSha: string,
): { readable: true; commitSha: string; rows: ResultRow[] } | NoResults {
  try {
    return resultsFromJson(bytes, headSha);
  } catch {
    return { readable: false, reason: "the results are not valid UTF-8 JSON" };
  }
}

// --- The report command's results input --------------------------------------
// Written by the trusted workflow, so a malformed one stops the command. What
// it points at is untrusted and read as above.

const runSchema = z
  .object({
    id: z.number().int().nonnegative(),
    url: text,
    event: text,
    repository: text,
    headSha: text,
    attempt: z.number().int().positive(),
    status: text,
    attemptStartedAt: text,
    workflowPath: text,
  })
  .strict();

const artifactSchema = z
  .object({
    id: z.number().int().nonnegative(),
    runId: z.number().int().nonnegative(),
    name: text,
    sizeInBytes: z.number().int().nonnegative(),
    createdAt: text,
    expired: z.boolean(),
  })
  .strict();

const named = { workflow: text, artifact: text };

/**
 * The reasons the action's lookup step gives itself, when a cap or GitHub
 * stops it before binding (.agents/ARCHITECTURE.md, "The results lookup").
 * The step imports these; no other reason is a valid input.
 */
export const LOOKUP_REASONS = {
  runs: "the head commit has more than 100 workflow runs",
  attempts: "the test workflow has more than 100 attempts for the head commit",
  artifacts: "a run of the test workflow has more than 100 results artifacts",
  read: "the lookup could not read the test workflow's runs or artifacts",
  download: "the results artifact could not be downloaded",
} as const;

// SAFETY: LOOKUP_REASONS is a nonempty literal object whose values are strings.
const lookupReason = z.enum(
  Object.values(LOOKUP_REASONS) as [string, ...string[]],
);

export const resultsInputSchema = z.union([
  z
    .object({
      ...named,
      repository: text,
      runs: z.array(runSchema).max(1_000),
      // 100 runs of one page of 100 each, the most a lookup within its caps
      // hands over.
      artifacts: z.array(artifactSchema).max(10_000),
      archive: text.optional(),
    })
    .strict(),
  z.object({ ...named, file: text }).strict(),
  z.object({ ...named, reason: lookupReason }).strict(),
]);

export type ResultsInput = z.infer<typeof resultsInputSchema>;

// --- The join ----------------------------------------------------------------
// Readable results meet the head ref's captured tests here, by test ID only
// (.agents/ARCHITECTURE.md, "Joining results to captured tests").

/** Worst wins: the first outcome in this order that any row has. */
export const COLLAPSE_ORDER = [
  "timed-out",
  "failed",
  "unbuilt",
  "passed",
  "did-not-run",
] as const satisfies readonly ResultOutcome[];

/** What the join needs from a captured test. A `TestFact` is one. */
export type JoinableTest = { id: string; needsResults?: true };

/** A collapsed outcome, or `no-results` when no results are readable. */
export type JoinedOutcome = ResultOutcome | "no-results";

/**
 * One captured test ID with its collapsed outcome. The provenance, message
 * and duration come from the first row with the winning outcome. Policy
 * reads only the entries whose test needs results.
 */
export type JoinedResult = {
  testId: string;
  outcome: JoinedOutcome;
  readByPolicy: boolean;
} & Omit<ResultRow, "testId" | "outcome">;

export type ResultsJoin = { joined: JoinedResult[]; unmatched: ResultRow[] };

export function joinResults(
  tests: readonly JoinableTest[],
  results: { readable: true; rows: readonly ResultRow[] } | { readable: false },
): ResultsJoin {
  // One entry per captured test ID, in capture order.
  const needs = new Map<string, boolean>();

  for (const test of tests)
    needs.set(
      test.id,
      needs.get(test.id) === true || test.needsResults === true,
    );

  if (!results.readable)
    return {
      joined: [...needs].flatMap(([testId, needsResults]) =>
        needsResults
          ? [{ testId, outcome: "no-results" as const, readByPolicy: true }]
          : [],
      ),
      unmatched: [],
    };

  const rowsById = new Map<string, ResultRow[]>();
  const unmatched: ResultRow[] = [];

  for (const row of results.rows) {
    if (!needs.has(row.testId)) {
      unmatched.push(row);
      continue;
    }

    const rows = rowsById.get(row.testId) ?? [];
    rows.push(row);
    rowsById.set(row.testId, rows);
  }

  const joined: JoinedResult[] = [];

  for (const [testId, needsResults] of needs) {
    const rows = rowsById.get(testId);

    if (!rows) {
      if (needsResults)
        joined.push({ testId, outcome: "did-not-run", readByPolicy: true });
      continue;
    }

    const outcome = COLLAPSE_ORDER.find((candidate) =>
      rows.some((row) => row.outcome === candidate),
    )!;

    const first = rows.find((row) => row.outcome === outcome)!;
    joined.push({
      testId,
      outcome,
      readByPolicy: needsResults,
      ...(first.steps === undefined ? {} : { steps: first.steps }),
      ...(first.path === undefined ? {} : { path: first.path }),
      ...(first.line === undefined ? {} : { line: first.line }),
      ...(first.message === undefined ? {} : { message: first.message }),
      ...(first.durationMs === undefined
        ? {}
        : { durationMs: first.durationMs }),
    });
  }

  return { joined, unmatched };
}

// --- A minimal zip reader --------------------------------------------------
// Enough for one stored or deflated entry, and nothing else. Everything a
// results artifact does not need is refused rather than handled.

const END_OF_DIRECTORY = 0x06054b50;
const CENTRAL_HEADER = 0x02014b50;
const LOCAL_HEADER = 0x04034b50;
const UNREADABLE = { reason: "the artifact is not a readable zip archive" };

function escapesArchive(name: string): boolean {
  return (
    name.includes("\\") ||
    name.includes("\0") ||
    name.startsWith("/") ||
    /^[A-Za-z]:/.test(name) ||
    name.split("/").includes("..")
  );
}

export function onlyEntry(zip: Buffer): { data: Buffer } | { reason: string } {
  const u16 = (at: number) => zip.readUInt16LE(at);
  const u32 = (at: number) => zip.readUInt32LE(at);
  // The end-of-directory record, whose comment must run to the last byte.
  let end = -1;

  for (
    let at = zip.length - 22;
    at >= Math.max(0, zip.length - 22 - 0xffff);
    at -= 1
  )
    if (u32(at) === END_OF_DIRECTORY && at + 22 + u16(at + 20) === zip.length) {
      end = at;
      break;
    }

  if (end < 0) return UNREADABLE;
  const entries = u16(end + 10);
  const directorySize = u32(end + 12);
  const directoryAt = u32(end + 16);

  if (u16(end + 4) !== 0 || u16(end + 6) !== 0 || u16(end + 8) !== entries)
    return UNREADABLE;

  // Zip64 markers: a results file never needs them.
  if (
    entries === 0xffff ||
    directorySize === 0xffffffff ||
    directoryAt === 0xffffffff
  )
    return UNREADABLE;

  if (directoryAt + directorySize !== end) return UNREADABLE;

  if (entries !== 1)
    return {
      reason: `the archive holds ${formatNumber(entries)} entries, not exactly one`,
    };

  const c = directoryAt;

  if (directorySize < 46 || u32(c) !== CENTRAL_HEADER) return UNREADABLE;
  const madeBy = u16(c + 4);
  const flags = u16(c + 8);
  const method = u16(c + 10);
  const crc = u32(c + 16);
  const packedSize = u32(c + 20);
  const size = u32(c + 24);
  const nameLength = u16(c + 28);
  const external = u32(c + 38);
  const localAt = u32(c + 42);

  if (
    46 + nameLength + u16(c + 30) + u16(c + 32) !== directorySize ||
    u16(c + 34) !== 0
  )
    return UNREADABLE;
  const nameBytes = zip.subarray(c + 46, c + 46 + nameLength);
  const name = nameBytes.toString(flags & 0x800 ? "utf8" : "latin1");

  if (escapesArchive(name))
    return { reason: "the archive entry's path escapes the archive" };
  const unix = madeBy >>> 8 === 3;
  const type = (external >>> 16) & 0o170000;

  if (unix && type === 0o120000)
    return { reason: "the archive entry is a link" };

  if (
    name.endsWith("/") ||
    (external & 0x10) !== 0 ||
    (unix && type !== 0 && type !== 0o100000)
  )
    return { reason: "the archive entry is not a regular file" };

  if (!name.toLowerCase().endsWith(".json"))
    return { reason: "the archive entry is not a .json file" };

  // Bit 0 is encryption and bit 6 strong encryption.
  if ((flags & 0x41) !== 0 || (method !== 0 && method !== 8))
    return {
      reason:
        "the archive entry is encrypted or uses an unsupported compression method",
    };

  if (size > RESULTS_LIMITS.bytes)
    return {
      reason: `the archive entry declares ${formatNumber(size)} bytes, more than ${CAP}`,
    };

  if (localAt + 30 > directoryAt || u32(localAt) !== LOCAL_HEADER)
    return UNREADABLE;
  const localNameLength = u16(localAt + 26);
  const dataAt = localAt + 30 + localNameLength + u16(localAt + 28);
  // With bit 3 set the sizes follow the data, so the local header may hold zeros.
  const deferred = (flags & 0x8) !== 0;

  const agrees = (local: number, central: number) =>
    local === central || (deferred && local === 0);

  if (
    u16(localAt + 6) !== flags ||
    u16(localAt + 8) !== method ||
    !zip
      .subarray(localAt + 30, localAt + 30 + localNameLength)
      .equals(nameBytes) ||
    !agrees(u32(localAt + 14), crc) ||
    !agrees(u32(localAt + 18), packedSize) ||
    !agrees(u32(localAt + 22), size)
  )
    return { reason: "the archive entry's local and central headers disagree" };

  if (dataAt + packedSize > directoryAt) return UNREADABLE;
  const packed = zip.subarray(dataAt, dataAt + packedSize);

  const tooLarge = { reason: `the archive entry unpacks to more than ${CAP}` };
  let data: Buffer;

  if (method === 0) {
    if (packed.length > RESULTS_LIMITS.bytes) return tooLarge;
    data = packed;
  } else {
    try {
      data = inflateRawSync(packed, { maxOutputLength: RESULTS_LIMITS.bytes });
    } catch (error) {
      // SAFETY: inflateRawSync throws Node errors with an optional code property.
      return (error as { code?: string }).code === "ERR_BUFFER_TOO_LARGE"
        ? tooLarge
        : UNREADABLE;
    }
  }

  if (data.length !== size)
    return {
      reason: `the archive entry declares ${formatNumber(size)} bytes but unpacks to ${formatNumber(data.length)}`,
    };

  if (crc32(data) !== crc)
    return { reason: "the archive entry fails its CRC-32 check" };

  return { data };
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;

  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;

  return c >>> 0;
});

function crc32(data: Buffer): number {
  let crc = 0xffffffff;

  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);

  return (crc ^ 0xffffffff) >>> 0;
}
