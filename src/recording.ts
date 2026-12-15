// Coverage evidence from a recorded test run: the file the trusted reader
// (src/coverage.ts) reads. Exact rules: docs/design/code-to-test-linking-contract.md.
// Pure: the caller reads the recording and the head tree. ADR 0011.
import { isAbsolute, posix, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { stableTestId } from "./extract-source.js";
import {
  classifyScript,
  innermostCounts,
  mapLines,
  mergeLines,
  scriptTokens,
  sourceCodeLines,
  type Lines,
  type MappedSource,
  type ScriptLines,
} from "./recording-lines.js";
import {
  inlineSourceMap,
  parseSourceMap,
  sourceMappingUrl,
  type SourceMap,
} from "./source-map.js";
import {
  isToolInlineScript,
  isToolText,
  TOOL_NAMESPACE_LIST,
  type ToolTexts,
} from "./recording-tools.js";

const rangeSchema = z
  .object({
    startOffset: z.number().int().nonnegative(),
    endOffset: z.number().int().nonnegative(),
    count: z.number().int().nonnegative(),
  })
  .strict();

export const scriptsSchema = z.array(
  z
    .object({
      url: z.string(),
      text: z.string(),
      scriptId: z.string().optional(),
      // A map the script names by URL, fetched while the page was open.
      sourceMap: z.string().optional(),
      functions: z.array(
        z
          .object({
            functionName: z.string().optional(),
            isBlockCoverage: z.boolean().optional(),
            ranges: z.array(rangeSchema),
          })
          .strict(),
      ),
    })
    .strict(),
);

const executionSchema = z.object({ project: z.string(), shard: z.string() });

const executionFields = { project: z.string(), shard: z.string() };

/** One recorder output file: a test's run, or a worker that finished. */
export const rawDumpSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("test"),
      ...executionFields,
      // The test file, absolute or relative to the repository root.
      path: z.string(),
      suite: z.array(z.string()),
      title: z.string(),
      repeatEachIndex: z.number().int().nonnegative(),
      retry: z.number().int().nonnegative(),
      // The Playwright worker process that ran it, numbered from 0.
      worker: z.number().int().nonnegative().optional(),
      finished: z.boolean(),
      browserIncomplete: z.boolean(),
      serverUnavailable: z.boolean(),
      // The page origin and the folder the web server serves from.
      origin: z.string().optional(),
      webRoot: z.string().optional(),
      browser: scriptsSchema,
      server: scriptsSchema,
      shared: scriptsSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("done"),
      ...executionFields,
      serverUnavailable: z.boolean(),
      // A page or browser outside the recorder ran in this worker.
      browserIncomplete: z.boolean().optional(),
      worker: z.number().int().nonnegative().optional(),
      shared: scriptsSchema,
      // Every execution the suite's config declares.
      declared: z.array(executionSchema.strict()).optional(),
    })
    .strict(),
]);

export type RawDump = z.infer<typeof rawDumpSchema>;

type TestDump = Extract<RawDump, { kind: "test" }>;

type Script = z.infer<typeof scriptsSchema>[number];

type FileLines = { path: string; lines: Lines };

export const OMISSION_REASONS = [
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

type Reason = (typeof OMISSION_REASONS)[number];

type Omission = {
  reason: Reason;
  count: number;
  testId?: string;
  path?: string;
};

export type Evidence = {
  schemaVersion: 1;
  commitSha: string;
  complete: boolean;
  executions: { project: string; shard: string; reported: boolean }[];
  recorded: { path: string; executable: Lines }[];
  tests: { testId: string; files: FileLines[] }[];
  shared: FileLines[];
  omitted: Omission[];
};

export interface RecordingInput {
  commitSha: string;
  // The repository root, absolute.
  root: string;
  // The fixture's server origin, for dumps that name none.
  origin?: string;
  // A file's text in the head tree, or undefined when it is not there.
  headFile: (path: string) => string | undefined;
  // Path prefixes the recorder itself owns, outside product scope.
  recorderPaths?: string[];
  // What the installed dev tools ship, to prove a script is the tool's own.
  tools?: ToolTexts;
  executions: { project: string; shard: string }[];
  dumps: RawDump[];
  limits?: Partial<{
    tests: number;
    files: number;
    lines: number;
    bytes: number;
  }>;
}

type Context = { origin?: string | undefined; webRoot: string };

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// Dependencies, files outside the repository and anything served from
// another origin are outside product scope. Undefined means skip it.
function urlPath(
  url: string,
  context: Context,
  input: Pick<RecordingInput, "root" | "recorderPaths">,
): string | undefined {
  const { root } = input;
  let file: string;

  try {
    const parsed = new URL(url);

    if (parsed.protocol === "file:") file = fileURLToPath(parsed);
    else if (context.origin && parsed.origin === context.origin) {
      const pathname = decodeURIComponent(parsed.pathname);

      file = pathname.startsWith("/@fs/")
        ? pathname.slice("/@fs".length)
        : posix.join(context.webRoot, pathname);
    } else return undefined;
  } catch {
    return undefined;
  }

  const path = (isAbsolute(file) ? relative(root, file) : posix.normalize(file))
    .replaceAll("\\", "/")
    .replace(/\/$/, "");

  if (
    isAbsolute(path) ||
    path.split("/").some((part) => part === ".." || part === "node_modules") ||
    input.recorderPaths?.some((prefix) => path.startsWith(prefix))
  )
    return undefined;

  return path === "." ? "" : path;
}

function mapUrl(script: Script): string | undefined {
  const named = sourceMappingUrl(script.text);

  if (!named) return undefined;

  try {
    return new URL(named, script.url).href;
  } catch {
    return named;
  }
}

function readMap(script: Script): SourceMap | undefined {
  const url = mapUrl(script);

  if (!url) return undefined;
  const text = script.sourceMap ?? inlineSourceMap(url);

  return text === undefined ? undefined : parseSourceMap(text);
}

function sourceUrl(map: SourceMap, source: string, base: string): string {
  const root = map.sourceRoot
    ? new URL(
        map.sourceRoot.endsWith("/") ? map.sourceRoot : `${map.sourceRoot}/`,
        base,
      )
    : base;

  return new URL(source, root).href;
}

type Collector = {
  omit: (reason: Reason, example: { path?: string }) => void;
  found: (path: string, lines: ScriptLines) => void;
};

// What one script is read with: where it was served, the head tree, and
// where its lines and omissions go.
type Scope = {
  context: Context;
  input: RecordingInput;
  out: Collector;
  // Proofs already made in this build, by script text.
  proven: Map<string, boolean>;
};

// A dev server's own module or inline preamble, proved against the
// installed tool (src/recording-tools.ts). It is outside product scope.
function provenTool(script: Script, scope: Scope): boolean {
  const { tools } = scope.input;
  const { origin, webRoot } = scope.context;

  if (!tools || !origin) return false;
  let url: URL;

  try {
    url = new URL(script.url);
  } catch {
    return false;
  }

  if (url.origin !== origin) return false;

  const namespace = TOOL_NAMESPACE_LIST.find((name) =>
    url.pathname.endsWith(`/${name}`),
  );

  const key = `${namespace ?? "inline"}\0${webRoot}\0${script.text}`;
  const known = scope.proven.get(key);

  if (known !== undefined) return known;

  const proved = namespace
    ? tools
        .files(namespace, webRoot)
        .some((file) => isToolText(script.text, file))
    : !sourceMappingUrl(script.text) &&
      isToolInlineScript(script.text, tools.inlineScripts(webRoot));

  scope.proven.set(key, proved);

  return proved;
}

function identity(script: Script, path: string, scope: Scope): void {
  const { input, out } = scope;
  const head = input.headFile(path);

  if (head === undefined) return out.omit("not-in-head", { path });

  if (head !== script.text) return out.omit("no-source-map", { path });

  const lines = classifyScript(
    script.text,
    script.functions.flatMap((fn) => fn.ranges),
  );

  if (!lines) return out.omit("not-classified", { path });
  out.found(path, lines);
}

function checkSource(
  map: SourceMap,
  index: number,
  path: string,
  scope: Scope,
): MappedSource | undefined {
  const { input, out } = scope;
  const head = input.headFile(path);

  if (head === undefined) {
    out.omit("not-in-head", { path });

    return undefined;
  }

  const content = map.sourcesContent[index];

  // A map built from other text would give the wrong lines. A map without
  // the source text cannot show it was built from the head file, so it
  // gives no lines either.
  if (content !== head) {
    out.omit("no-source-map", { path });

    return undefined;
  }

  const executable = sourceCodeLines(head, path);

  if (!executable) {
    out.omit("not-classified", { path });

    return undefined;
  }

  return { executable };
}

// The repository sources a map names that this head tree holds as code.
function mappedSources(script: Script, map: SourceMap, scope: Scope) {
  // Sources resolve against the map's URL, or the script's for an inline map.
  const named = mapUrl(script);
  const base = named && !named.startsWith("data:") ? named : script.url;
  const sources = new Map<number, MappedSource>();
  const paths = new Map<number, string>();

  for (const [index, source] of map.sources.entries()) {
    if (source === null) continue;
    let url: string;

    try {
      url = sourceUrl(map, source, base);
    } catch {
      scope.out.omit("no-source-map", {});
      continue;
    }

    const path = urlPath(url, scope.context, scope.input);

    if (path === undefined) continue;
    const checked = checkSource(map, index, path, scope);

    if (!checked) continue;
    sources.set(index, checked);
    paths.set(index, path);
  }

  return { sources, paths };
}

function mapped(script: Script, map: SourceMap, scope: Scope): void {
  const { sources, paths } = mappedSources(script, map, scope);

  if (!sources.size) return;
  const tokens = scriptTokens(script.text);

  const counts = innermostCounts(script.functions.flatMap((fn) => fn.ranges));

  if (!tokens || !counts) return scope.out.omit("not-classified", {});

  for (const [index, lines] of mapLines({
    entries: map.entries,
    script: tokens,
    counts,
    sources,
  }))
    scope.out.found(paths.get(index)!, lines);
}

function collectScript(script: Script, scope: Scope): void {
  if (provenTool(script, scope)) return;
  const path = urlPath(script.url, scope.context, scope.input);

  if (path === undefined) return;

  if (!sourceMappingUrl(script.text)) {
    if (!path) return scope.out.omit("not-in-head", {});

    return identity(script, path, scope);
  }

  const map = readMap(script);

  if (!map) return scope.out.omit("no-source-map", path ? { path } : {});
  mapped(script, map, scope);
}

class Builder {
  readonly omissions = new Map<Reason, Omission>();
  readonly recorded = new Map<string, Lines>();
  readonly shared = new Map<string, Lines>();
  readonly tests = new Map<string, Map<string, Lines>>();
  readonly proven = new Map<string, boolean>();

  constructor(readonly input: RecordingInput) {}

  omit(
    reason: Reason,
    count = 1,
    example: { testId?: string; path?: string } = {},
  ): void {
    const previous = this.omissions.get(reason);
    const candidate = { reason, count, ...example };
    const key = (o: Omission) => `${o.testId ?? ""}\0${o.path ?? ""}`;

    const first =
      previous && compare(key(previous), key(candidate)) <= 0
        ? previous
        : candidate;

    this.omissions.set(reason, {
      ...first,
      count: Math.min(Number.MAX_SAFE_INTEGER, count + (previous?.count ?? 0)),
    });
  }

  add(target: Map<string, Lines>, path: string, lines: Lines): void {
    target.set(path, mergeLines([...(target.get(path) ?? []), ...lines]));
  }

  collect(
    scripts: Script[],
    target: Map<string, Lines>,
    scope: { testId?: string; context: Context },
  ): void {
    const out: Collector = {
      omit: (reason, example) =>
        this.omit(reason, 1, {
          ...example,
          ...(scope.testId ? { testId: scope.testId } : {}),
        }),
      found: (path, lines) => {
        this.add(this.recorded, path, lines.executable);

        if (lines.ran.length) this.add(target, path, lines.ran);
      },
    };

    for (const script of scripts)
      collectScript(script, {
        context: scope.context,
        input: this.input,
        out,
        proven: this.proven,
      });
  }
}

function testPath(dump: TestDump, root: string): string {
  return (
    isAbsolute(dump.path) ? relative(root, dump.path) : dump.path
  ).replaceAll("\\", "/");
}

function dumpContext(dump: TestDump, input: RecordingInput): Context {
  const origin = dump.origin ?? input.origin;
  const webRoot = dump.webRoot ?? input.root;

  return {
    origin,
    webRoot: isAbsolute(webRoot) ? webRoot : posix.join(input.root, webRoot),
  };
}

const executionKey = (e: { project: string; shard: string }) =>
  JSON.stringify([e.project, e.shard]);

/**
 * Workers that left no file. Playwright numbers the worker processes of one
 * run from 0 with no gaps, a restarted worker taking the next number, and
 * one run is one shard. So a number below the highest one seen, with no
 * file, is a worker whose every write failed. The highest-numbered worker
 * cannot be missed this way. A shard with any file that names no worker,
 * from an older recorder, is not checked. Nor is a recording with an
 * execution that never reported: it is incomplete already, and another
 * browser's project also takes worker numbers but writes no file.
 */
export function missingWorkers(
  dumps: readonly RawDump[],
  executions: readonly { project: string; shard: string }[],
): { shard: string; worker: number }[] {
  const declared = new Set(executions.map(executionKey));

  const reported = new Set(
    dumps.flatMap((dump) => (dump.kind === "done" ? [executionKey(dump)] : [])),
  );

  if (!declared.size || [...declared].some((key) => !reported.has(key)))
    return [];
  const shards = new Map<string, Set<number> | undefined>();

  for (const dump of dumps) {
    if (!declared.has(executionKey(dump))) continue;

    const seen = shards.has(dump.shard)
      ? shards.get(dump.shard)
      : new Set<number>();

    if (dump.worker === undefined || !seen) shards.set(dump.shard, undefined);
    else shards.set(dump.shard, seen.add(dump.worker));
  }

  return [...shards]
    .flatMap(([shard, seen]) =>
      seen
        ? Array.from({ length: Math.max(...seen) + 1 }, (_, worker) => worker)
            .filter((worker) => !seen.has(worker))
            .map((worker) => ({ shard, worker }))
        : [],
    )
    .sort((a, b) => compare(a.shard, b.shard) || a.worker - b.worker);
}

// Keep the final retry of each run: one test ID at one repeat index.
function finalRuns(builder: Builder) {
  const { input } = builder;
  const declared = new Map(input.executions.map((e) => [executionKey(e), e]));
  const done = new Set<string>();
  const runs = new Map<string, TestDump>();
  const fileContext: Context = { origin: input.origin, webRoot: input.root };

  for (const dump of input.dumps) {
    if (!declared.has(executionKey(dump))) continue;

    if (dump.kind === "done") {
      done.add(executionKey(dump));
      builder.collect(dump.shared, builder.shared, { context: fileContext });

      if (dump.serverUnavailable) builder.omit("server-unavailable");

      if (dump.browserIncomplete) builder.omit("browser-incomplete");
      continue;
    }

    const testId = stableTestId(
      testPath(dump, input.root),
      dump.suite,
      dump.title,
    );

    const key = JSON.stringify([
      executionKey(dump),
      testId,
      dump.repeatEachIndex,
    ]);

    const previous = runs.get(key);

    if (!previous || dump.retry > previous.retry) runs.set(key, dump);
  }

  const executions = [...declared]
    .map(([key, e]) => ({ ...e, reported: done.has(key) }))
    .sort((a, b) => compare(a.project, b.project) || compare(a.shard, b.shard));

  for (const e of executions)
    if (!e.reported) builder.omit("execution-missing");

  if (!executions.length) builder.omit("execution-missing");

  // A worker that wrote nothing may still have run tests.
  const missing = missingWorkers(input.dumps, input.executions).length;

  if (missing) builder.omit("execution-missing", missing);

  return { executions, runs: [...runs.values()] };
}

function recordRun(builder: Builder, dump: TestDump): void {
  const { input } = builder;

  const testId = stableTestId(
    testPath(dump, input.root),
    dump.suite,
    dump.title,
  );

  const context = dumpContext(dump, input);
  const fileContext: Context = { origin: input.origin, webRoot: input.root };
  builder.collect(dump.shared, builder.shared, { context: fileContext });

  if (!dump.finished) return builder.omit("execution-missing", 1, { testId });

  if (dump.browserIncomplete) builder.omit("browser-incomplete", 1, { testId });

  if (dump.serverUnavailable) builder.omit("server-unavailable", 1, { testId });
  const files = builder.tests.get(testId) ?? new Map<string, Lines>();
  builder.tests.set(testId, files);
  builder.collect(dump.browser, files, { testId, context });
  builder.collect(dump.server, files, { testId, context: fileContext });
}

type Limits = { tests: number; files: number; lines: number; bytes: number };

function capFiles(
  builder: Builder,
  target: Map<string, Lines>,
  limits: Limits,
  testId?: string,
): FileLines[] {
  const sorted = [...target].sort(([a], [b]) => compare(a, b));
  const dropped = sorted.slice(limits.files);
  const owner = testId ? { testId } : {};

  if (dropped.length)
    builder.omit("files-cap", dropped.length, {
      path: dropped[0]![0],
      ...owner,
    });

  return sorted.slice(0, limits.files).map(([path, lines]) => {
    const valid = lines.filter(
      ([start, end]) => start <= 10_000_000 && end <= 10_000_000,
    );

    const kept = valid.slice(0, limits.lines);

    if (kept.length < lines.length)
      builder.omit("lines-cap", lines.length - kept.length, { path, ...owner });

    return { path, lines: kept };
  });
}

function finish(builder: Builder, result: Evidence): void {
  result.omitted = OMISSION_REASONS.flatMap((reason) =>
    builder.omissions.has(reason) ? [builder.omissions.get(reason)!] : [],
  );

  // Any gap clears complete. The trusted reader refuses a complete file that
  // lists an omission, so not-in-head clears it too.
  result.complete = result.omitted.length === 0;
}

// Reserve the largest possible omission list, including escaped examples.
const RESERVE = Buffer.byteLength(
  JSON.stringify(
    OMISSION_REASONS.map((reason) => ({
      reason,
      count: Number.MAX_SAFE_INTEGER,
      testId: "\u0000".repeat(4096),
      path: "\u0000".repeat(4096),
    })),
  ),
);

function fitBudget(builder: Builder, result: Evidence, limits: Limits): void {
  const bytes = () =>
    Buffer.byteLength(JSON.stringify({ ...result, omitted: [] })) + RESERVE;

  while (result.tests.length && bytes() > limits.bytes)
    builder.omit("byte-budget", 1, { testId: result.tests.pop()!.testId });

  if (bytes() > limits.bytes) {
    builder.omit("byte-budget", 1);
    result.executions = [];
    result.recorded = [];
    result.tests = [];
    result.shared = [];
  }
}

/** Build advisory evidence from one recorded run. It never reads files or sets policy. */
export function buildEvidence(input: RecordingInput): Evidence {
  const limits: Limits = {
    tests: 20_000,
    files: 20_000,
    lines: 20_000,
    bytes: 10_485_760,
    ...input.limits,
  };

  const builder = new Builder(input);
  const { executions, runs } = finalRuns(builder);

  for (const dump of runs) recordRun(builder, dump);
  const sortedTests = [...builder.tests].sort(([a], [b]) => compare(a, b));

  if (sortedTests.length > limits.tests)
    builder.omit("tests-cap", sortedTests.length - limits.tests, {
      testId: sortedTests[limits.tests]![0],
    });

  const result: Evidence = {
    schemaVersion: 1,
    commitSha: input.commitSha,
    complete: true,
    executions,
    recorded: capFiles(builder, builder.recorded, limits).map(
      ({ path, lines }) => ({ path, executable: lines }),
    ),
    tests: sortedTests.slice(0, limits.tests).map(([testId, entries]) => ({
      testId,
      files: capFiles(builder, entries, limits, testId),
    })),
    shared: capFiles(builder, builder.shared, limits),
    omitted: [],
  };

  fitBudget(builder, result, limits);
  finish(builder, result);

  return result;
}
