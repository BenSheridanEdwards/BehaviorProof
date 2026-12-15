// The CLI's coverage evidence: `behaviorproof coverage` turns a recorded
// Playwright run into the evidence file, and `report --coverage` reads that
// file, a recording folder, or the report action's lookup. ADR 0011.
import { spawnSync } from "node:child_process";
import {
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { changedHeadLines } from "./capture.js";
import {
  bindCoverage,
  coverageInputSchema,
  coverageView,
  COVERAGE_LIMITS,
  readCoverage,
  readCoverageFile,
  type CoverageInput,
  type CoverageRead,
  type ChangedLines,
  type CoverageView,
  type LineRange,
} from "./coverage.js";
import {
  buildEvidence,
  missingWorkers,
  rawDumpSchema,
  type Evidence,
} from "./recording.js";
import { sourceCodeLines } from "./recording-lines.js";
import {
  TOOL_NAMESPACES,
  type ToolNamespace,
  type ToolTexts,
} from "./recording-tools.js";
import type { BehaviourReport, CaptureArtifact } from "./types.js";

/** The recorder's folder inside Playwright's default output folder. */
export const DEFAULT_RECORDING = "test-results/behaviorproof-coverage";

function git(cwd: string, args: string[]): string | undefined {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });

  return result.status === 0 ? result.stdout : undefined;
}

// A folder reached through a symbolic link names the same files, so compare
// real paths. A path that no longer exists keeps its name.
function real(file: string): string {
  try {
    return realpathSync(file);
  } catch {
    return file;
  }
}

function readDumps(folder: string) {
  let names: string[];

  try {
    names = readdirSync(folder).filter((name) => name.endsWith(".json"));
  } catch {
    throw new Error(
      `No recording in ${folder}. Run the Playwright tests with the BehaviorProof recorder first.`,
    );
  }

  return names.sort().map((name) => {
    const dump = rawDumpSchema.parse(
      JSON.parse(readFileSync(path.join(folder, name), "utf8")),
    );

    if (dump.kind === "done") return dump;

    return {
      ...dump,
      path: path.isAbsolute(dump.path) ? real(dump.path) : dump.path,
      ...(dump.webRoot && path.isAbsolute(dump.webRoot)
        ? { webRoot: real(dump.webRoot) }
        : {}),
    };
  });
}

// The installed package, found the way Node finds it from the web root,
// but never above the repository root: a tool installed outside the
// repository is not the one this checkout pins, so it proves nothing.
function packageDir(
  name: string,
  from: string,
  root: string,
): string | undefined {
  if (path.relative(root, from).startsWith("..")) return undefined;

  for (let dir = from; ; dir = path.dirname(dir)) {
    const candidate = path.join(dir, "node_modules", name);

    try {
      statSync(path.join(candidate, "package.json"));

      return real(candidate);
    } catch {
      if (dir === root || dir === path.dirname(dir)) return undefined;
    }
  }
}

// Where each tool keeps the files it serves at its namespace.
const TOOL_FOLDERS: Record<ToolNamespace, string> = {
  "@vite/client": "dist/client",
  "@react-refresh": "dist",
};

function shippedTexts(
  namespace: ToolNamespace,
  webRoot: string,
  root: string,
): string[] {
  const dir = packageDir(TOOL_NAMESPACES[namespace], webRoot, root);

  if (!dir) return [];
  const folder = path.join(dir, TOOL_FOLDERS[namespace]);

  try {
    return readdirSync(folder)
      .filter((name) => /\.m?js$/.test(name))
      .sort()
      .map((name) => readFileSync(path.join(folder, name), "utf8"));
  } catch {
    return [];
  }
}

// The entry a package exports for import, as a path inside the package.
const packageEntry = z.object({
  exports: z
    .object({
      ".": z.union([
        z.string(),
        z
          .object({ import: z.string() })
          .loose()
          .transform((entry) => entry.import),
      ]),
    })
    .loose(),
});

// The plugin's default export is a function that carries preambleCode.
const reactPluginModule = z.object({
  default: z.custom<{ preambleCode?: unknown }>(
    (value) => value instanceof Function,
  ),
});

// The React plugin's own preamble, as the installed plugin exports it. The
// plugin is the one the app's Vite config loads; loading it here runs it in
// the same unprivileged test job.
async function reactPreambles(
  webRoot: string,
  root: string,
): Promise<string[]> {
  const dir = packageDir("@vitejs/plugin-react", webRoot, root);

  if (!dir) return [];

  try {
    const manifest = packageEntry.parse(
      JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")),
    );

    const loaded = reactPluginModule.parse(
      await import(pathToFileURL(path.join(dir, manifest.exports["."])).href),
    );

    return [z.string().parse(loaded.default.preambleCode)];
  } catch {
    return [];
  }
}

// What the installed dev tools ship, read once for each web root.
async function installedTools(
  webRoots: string[],
  root: string,
): Promise<ToolTexts> {
  const inline = new Map<string, string[]>();
  const files = new Map<string, string[]>();

  for (const webRoot of new Set(webRoots))
    inline.set(webRoot, await reactPreambles(webRoot, root));

  return {
    files: (namespace, webRoot) => {
      const key = `${namespace}\0${webRoot}`;

      if (!files.has(key))
        files.set(key, shippedTexts(namespace, webRoot, root));

      return files.get(key)!;
    },
    inlineScripts: (webRoot) => inline.get(webRoot) ?? [],
  };
}

/** Build the evidence for the checked-out commit from one recording folder. */
export async function recordingEvidence(
  folder: string,
  cwd = ".",
): Promise<Evidence> {
  const top = git(cwd, ["rev-parse", "--show-toplevel"])?.trim();
  const root = top && real(top);
  const commitSha = git(cwd, ["rev-parse", "HEAD"])?.trim();

  if (!root || !commitSha)
    throw new Error("coverage needs a Git checkout with at least one commit.");
  const expected = process.env.BEHAVIORPROOF_HEAD_SHA;

  if (expected && expected !== commitSha)
    throw new Error(
      `The checkout is ${commitSha}, not BEHAVIORPROOF_HEAD_SHA ${expected}. Check out the pull request's head commit.`,
    );

  const dumps = readDumps(path.resolve(cwd, folder));
  const executions = new Map<string, { project: string; shard: string }>();

  for (const dump of dumps)
    if (dump.kind === "done")
      for (const each of dump.declared ?? [])
        executions.set(JSON.stringify([each.project, each.shard]), each);

  // A missing worker reads as execution-missing; say which one, in words.
  for (const { shard, worker } of missingWorkers(dumps, [
    ...executions.values(),
  ]))
    process.stderr.write(
      `BehaviorProof coverage: worker ${worker} of shard ${shard} left no recording, so the recording is incomplete. Its tests may have run code that this recording does not show.\n`,
    );

  const files = new Map<string, string | undefined>();

  const tools = await installedTools(
    dumps.flatMap((dump) =>
      dump.kind === "test" && dump.webRoot ? [dump.webRoot] : [],
    ),
    root,
  );

  return buildEvidence({
    tools,
    commitSha,
    root,
    // Read the head tree, not the working tree: a file edited after the
    // commit no longer matches its map, and the evidence says so.
    headFile: (file) => {
      if (!files.has(file))
        files.set(file, git(root, ["show", `HEAD:./${file}`]));

      return files.get(file);
    },
    executions: [...executions.values()],
    dumps,
  });
}

export function summary(evidence: Evidence, out: string): string {
  const omitted = evidence.omitted
    .map((entry) => `${entry.reason} ${entry.count}`)
    .join(", ");

  return `BehaviorProof coverage: ${evidence.tests.length} tests, ${evidence.recorded.length} recorded files, ${evidence.complete ? "complete" : `incomplete (${omitted})`} → ${out}\n`;
}

export async function coverageCommand(opts: {
  cwd?: string | undefined;
  from?: string | undefined;
  out?: string | undefined;
}): Promise<number> {
  const cwd = path.resolve(opts.cwd ?? ".");
  const out = path.resolve(cwd, opts.out ?? "behaviorproof-coverage.json");

  const evidence = await recordingEvidence(opts.from ?? DEFAULT_RECORDING, cwd);
  writeFileSync(out, `${JSON.stringify(evidence)}\n`);
  process.stdout.write(summary(evidence, out));

  return 0;
}

type CoverageResult = { input: CoverageInput; coverage: CoverageRead };

// A local evidence file or recording folder has no run to bind to.
async function readLocal(
  target: string,
  headSha: string,
  cwd: string,
): Promise<CoverageResult> {
  const name = path.basename(target);

  const input: CoverageInput = {
    workflow: "local run",
    artifact: name,
    file: name,
  };

  if (statSync(target).isDirectory()) {
    const bytes = Buffer.from(
      JSON.stringify(await recordingEvidence(target, cwd)),
    );

    return { input, coverage: readCoverageFile(bytes, headSha) };
  }

  if (statSync(target).size > COVERAGE_LIMITS.bytes)
    return {
      input,
      coverage: {
        readable: false,
        reason: "the coverage file is larger than the 10,485,760-byte cap",
      },
    };

  return { input, coverage: readCoverageFile(readFileSync(target), headSha) };
}

// An evidence file names its schema version; the action's lookup does not.
const evidenceFileMarker = z.object({ schemaVersion: z.number() }).loose();

function isEvidence(file: string): boolean {
  try {
    if (statSync(file).isDirectory()) return true;

    return evidenceFileMarker.safeParse(JSON.parse(readFileSync(file, "utf8")))
      .success;
  } catch {
    return false;
  }
}

function bindInput(input: CoverageInput, headSha: string) {
  if (!("repository" in input)) return undefined;

  return {
    headSha,
    repository: input.repository,
    artifactName: input.artifact,
    runs: input.runs,
    artifacts: input.artifacts,
  };
}

function readArchive(
  target: string,
  binding: ReturnType<typeof bindInput>,
  headSha: string,
): CoverageRead {
  try {
    if (statSync(target).size > COVERAGE_LIMITS.bytes)
      return {
        readable: false,
        reason: "the coverage file is larger than the 10,485,760-byte cap",
      };
    const bytes = readFileSync(target);

    return binding
      ? readCoverage({ ...binding, bytes })
      : readCoverageFile(bytes, headSha);
  } catch {
    return { readable: false, reason: "the coverage file could not be read" };
  }
}

// The report action's lookup: a run binding or a refusal reason.
function readLookup(file: string, headSha: string): CoverageResult {
  const parsed = coverageInputSchema.safeParse(
    JSON.parse(readFileSync(file, "utf8")),
  );

  if (!parsed.success)
    throw new Error(
      `The coverage input ${file} is not valid: ${parsed.error.issues[0]?.message ?? "unknown"}.`,
    );
  const input = parsed.data;

  if ("reason" in input)
    return { input, coverage: { readable: false, reason: input.reason } };
  const binding = bindInput(input, headSha);

  if (binding) {
    const bound = bindCoverage(binding);

    if (!bound.bound)
      return { input, coverage: { readable: false, reason: bound.reason } };

    if (!("archive" in input) || !input.archive)
      throw new Error(
        `The coverage input binds artifact ${bound.artifact.id} but names no archive to read.`,
      );
  }

  const name = "file" in input ? input.file : input.archive!;
  const target = path.resolve(path.dirname(file), name);

  return { input, coverage: readArchive(target, binding, headSha) };
}

type ReportOptions = {
  coverage?: string | undefined;
  "head-sha"?: string | undefined;
  repository?: string | undefined;
  base?: string | undefined;
  head?: string | undefined;
  cwd?: string | undefined;
};

// Without exact refs, local evidence reads them from the capture it
// reports on. The action's lookup always passes them.
function exactRefs(
  opts: ReportOptions,
  capture: CaptureArtifact,
  local: boolean,
) {
  if (opts.repository || opts.base || opts.head || !local)
    return opts.repository && opts.base && opts.head
      ? { repository: opts.repository, base: opts.base, head: opts.head }
      : undefined;

  return {
    repository: opts.cwd ?? ".",
    base: capture.base.ref,
    head: capture.head.ref,
  };
}

// The changed lines that hold no code in the head source: blank lines and
// comments, which the TypeScript parser reads no token on. A file it cannot
// read or parse gets none, so its lines keep their usual outcome.
function noCodeLines(
  repository: string,
  head: string,
  file: string,
  changed: LineRange[],
): LineRange[] {
  const text = git(repository, ["show", `${head}:${file}`]);
  const code = text === undefined ? undefined : sourceCodeLines(text, file);

  if (!code) return [];
  const lines: LineRange[] = [];

  for (const [start, end] of changed)
    for (let line = start; line <= end; line++) {
      if (code.has(line)) continue;
      const last = lines.at(-1);

      if (last && last[1] === line - 1) last[1] = line;
      else lines.push([line, line]);
    }

  return lines;
}

function withNoCode(
  changed: Map<string, ChangedLines> | undefined,
  repository: string,
  head: string,
): Map<string, ChangedLines> | undefined {
  if (!changed) return undefined;

  return new Map(
    [...changed].map(([file, entry]) => [
      file,
      entry.deletionOnly
        ? entry
        : {
            ...entry,
            noCode: noCodeLines(repository, head, file, entry.lines),
          },
    ]),
  );
}

/** The coverage view for `report`, or undefined without `--coverage`. */
export async function reportCoverage(
  opts: ReportOptions,
  capture: CaptureArtifact,
  report: BehaviourReport,
): Promise<CoverageView | undefined> {
  if (!opts.coverage) return undefined;
  const local = isEvidence(opts.coverage);
  // Local evidence must name the commit the capture read as its head.

  const headSha =
    opts["head-sha"] ??
    (local
      ? git(opts.cwd ?? ".", [
          "rev-parse",
          "--verify",
          `${capture.head.ref}^{commit}`,
        ])?.trim()
      : undefined);

  if (!headSha) throw new Error("--coverage needs --head-sha.");

  const evidence = local
    ? await readLocal(opts.coverage, headSha, opts.cwd ?? ".")
    : readLookup(opts.coverage, headSha);

  const refs = exactRefs(opts, capture, local);

  const view = coverageView({
    capture,
    report,
    coverage: evidence.coverage,
    workflow: evidence.input.workflow,
    artifact: evidence.input.artifact,
    changed:
      refs && evidence.coverage.readable
        ? withNoCode(
            changedHeadLines(
              path.resolve(refs.repository),
              refs.base,
              refs.head,
            ),
            path.resolve(refs.repository),
            refs.head,
          )
        : undefined,
    ...(!refs
      ? { reason: "the report has no exact refs for the changed lines" }
      : {}),
  });

  return local ? { ...view, output: { ...view.output, local: true } } : view;
}
