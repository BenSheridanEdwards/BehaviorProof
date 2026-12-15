import { cdcField, withFocus, type focusedRanges } from "./capture-static.js";
import {
  modulePaths,
  cachedModule,
  isPlaywrightSource,
  candidateSource,
  unconfiguredLibrary,
  withRecorder,
  PLAYWRIGHT_LIBRARIES,
} from "./capture-modules.js";
import {
  scriptAdapter,
  scriptLaunchOptions,
  scriptFactChanges,
  scriptSourceChanges,
  boundedScriptDiff,
  scriptDiffArgs,
  readCandidateTest,
  ignoredEntry,
} from "./capture-script.js";
import { execFileSync } from "node:child_process";

import {
  CONFIG_PATH,
  DEFAULT_CONFIG,
  MAX_CODE_CHANGES,
  MAX_ITEMS,
  MAX_LINE,
  MAX_PR_BODY,
  MAX_REF_ENTRIES,
  MAX_SOURCE,
  MAX_SPEC_CHANGES,
  MAX_GITHUB_CHANGES,
  MAX_TEST_CHANGES,
  MAX_TEXT,
  readCatalogue,
  readConfig,
  type BehaviorProofConfig,
} from "./artifact.js";
import { forRef, overCapReason, refusalReason } from "./caps.js";
import {
  inE2EDirectory,
  isTestLikeSource,
  isCandidateTest,
  isIgnored,
  isDocumentation,
  isProductionCode,
  countIgnoredFileEntries,
  changedFileFields,
  changedEvidenceFields,
  unparsedAtHead,
  type FileProblem,
  CATALOGUE_PATH,
  SPEC_DIRECTORY,
  withinCap,
  isSourceFile,
  isStaticTest,
  namedCandidateTest,
  inUITestDirectory,
  namedLikeTest,
  markCommentOnly,
  pathChanges,
  titlesOverlap,
  reachField,
  nameStatusEntries,
  type NameStatusEntry,
} from "./capture-paths.js";
import { number } from "./english.js";
import { cutText, cutSource, lineCount } from "./capture-text.js";
import {
  collectRemovedLiterals,
  productionLiteralPaths,
  withLiteralLocations,
} from "./capture-literals.js";
import { testIsUnread } from "./test-evidence.js";
import {
  extractTests,
  moduleSpecifiers,
  type ExtractedTests,
  type ResolvedModule,
} from "./extract.js";
import { isScriptTestPath } from "./script-tests.js";
import { isFeaturePath } from "./gherkin.js";
import {
  fitTestFacts,
  firstOf,
  namedTests,
  withFileMoves,
  supportFileChanges,
  changedUnreadEntries,
  noTestFilesRead,
  importTarget,
  nativeHelperResolver,
  noteNativeRead,
  type NativeSupport,
} from "./capture-static.js";
import { isSpecPath, parseSpecDocument } from "./spec.js";
import type {
  CaptureArtifact,
  CatalogueEntry,
  CdcScenario,
  FieldOverCap,
  IgnoredPath,
  ListOverCap,
  OverCap,
  Refusal,
  SpecEntry,
  SuiteRef,
  TestChange,
  TestFact,
  UnparsedTest,
  UnreadFile,
  UnreadSpecEntry,
} from "./types.js";

// The caps capture applies before it writes the artifact
// (.agents/ARCHITECTURE.md, "The capture caps"). Every default is the
// artifact schema's cap. A test passes smaller caps to reach a boundary
// cheaply; production callers never pass any.
export type CaptureLimits = {
  sourceReads: number;
  codeChanges: number;
  specChanges: number;
  githubChanges: number;
  testChanges: number;
  testFiles: number;
  specFiles: number;
  helperModules: number;
  listingBytes: number;
  refEntries: number;
  text: number;
  items: number;
  source: number;
  prBody: number;
  lines: number;
  fileBytes: number;
};

export const CAPTURE_LIMITS: Readonly<CaptureLimits> = Object.freeze({
  sourceReads: MAX_TEST_CHANGES,
  codeChanges: MAX_CODE_CHANGES,
  specChanges: MAX_SPEC_CHANGES,
  githubChanges: MAX_GITHUB_CHANGES,
  testChanges: MAX_TEST_CHANGES,
  testFiles: MAX_REF_ENTRIES,
  specFiles: MAX_REF_ENTRIES,
  helperModules: MAX_REF_ENTRIES,
  // Not a schema cap: the most capture reads of one listing from Git. It is
  // large enough that a test or spec listing which does not fit always holds
  // more paths than the per-ref cap.
  listingBytes: 256 * 1024 * 1024,
  refEntries: MAX_REF_ENTRIES,
  text: MAX_TEXT,
  items: MAX_ITEMS,
  source: MAX_SOURCE,
  prBody: MAX_PR_BODY,
  lines: MAX_LINE,
  // The most capture reads of one file, where Git's buffer always put it
  // (.agents/ARCHITECTURE.md, "What capture cannot read whole").
  fileBytes: 10 * 1024 * 1024,
});

export type CaptureOptions = {
  cwd: string;
  baseRef: string;
  headRef: string;
  prBody: string;
};

function scriptDiff(
  options: CaptureOptions,
  path: string,
  previousPath?: string,
): string {
  return boundedScriptDiff(
    gitPrefix(options.cwd, scriptDiffArgs(options, path, previousPath), 16000),
  );
}

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

type GitPrefixResult = { text: string; complete: boolean };

// Reads at most `bytes` of a Git command's output. Past that, Git is stopped,
// the first `bytes` are returned, and `complete` is false.
function gitPrefix(
  cwd: string,
  args: string[],
  bytes: number,
): GitPrefixResult {
  try {
    const output = execFileSync("git", args, {
      cwd,
      maxBuffer: bytes,
      stdio: ["ignore", "pipe", "pipe"],
    });

    return { text: output.toString("utf8"), complete: true };
  } catch (error) {
    // SAFETY: execFileSync throws an Error with optional code and buffered stdout.
    const failure = error as { code?: string; stdout?: Buffer };

    if (failure.code !== "ENOBUFS") throw error;
    const output = failure.stdout ?? Buffer.alloc(0);

    return {
      text: output.subarray(0, bytes).toString("utf8"),
      complete: false,
    };
  }
}

type ListingResult = { fields: string[]; complete: boolean };

// A NUL-separated listing read up to `bytes`. Only fields whose separator
// arrived are kept, so a cut listing never ends in half a path.
function listing(cwd: string, args: string[], bytes: number): ListingResult {
  const { text, complete } = gitPrefix(cwd, args, bytes);
  const fields = text.split("\0");
  fields.pop();

  return { fields, complete };
}

// A file the ref holds that capture could not read whole: too large for its
// read, or any other Git failure, with Git's first line.
type FileRead = { source?: string; problem?: FileProblem };

// One ref's files, each read from Git at most once however many parts of
// capture ask (.agents/ARCHITECTURE.md, "The reads across the repository").
// `read` gives nothing for a file that is not there or could not be read;
// `problem` says which (.agents/ARCHITECTURE.md, "What capture cannot read
// whole").
type RefFiles = {
  ref: string;
  bytes: number;
  read: (path: string) => string | undefined;
  problem: (path: string, cached?: true) => FileProblem | undefined;
  readAll: (paths: string[]) => void;
  tracked: () => ListingResult;
};

const BATCH_READ_BYTES = 64 * 1024 * 1024;

function refFiles(
  cwd: string,
  ref: string,
  limits: Readonly<CaptureLimits>,
): RefFiles {
  const { fileBytes: bytes, listingBytes } = limits;
  let tracked: ListingResult | undefined;
  const reads = new Map<string, FileRead>();

  const readOnce = (path: string): FileRead => {
    let read = reads.get(path);

    if (!read) {
      read = readAtRef(cwd, ref, path, bytes);
      reads.set(path, read);
    }

    return read;
  };

  return {
    ref,
    bytes,
    tracked: () =>
      (tracked ??= listing(
        cwd,
        ["ls-tree", "-r", "-z", "--name-only", "--full-tree", ref],
        listingBytes,
      )),
    read: (path) => readOnce(path).source,
    problem: (path, cached) =>
      (cached ? reads.get(path) : readOnce(path))?.problem,
    readAll: (paths) => {
      const pending = paths.filter(
        (path) => !reads.has(path) && !path.includes("\n"),
      );

      if (!pending.length) return;
      const input = pending.map((path) => `info ${ref}:${path}\n`).join("");

      try {
        const info = execFileSync("git", ["cat-file", "--batch-command"], {
          cwd,
          input,
          encoding: "utf8",
          maxBuffer: Buffer.byteLength(input) + pending.length * 128,
          stdio: ["pipe", "pipe", "pipe"],
        }).split("\n");

        const queued: { path: string; oid: string; size: number }[] = [];
        pending.forEach((path, index) => {
          const blob = /^(\S+) blob (\d+)$/.exec(info[index] ?? "");

          if (!blob) return;
          const size = Number(blob[2]);

          if (size > bytes) reads.set(path, { problem: { bytes: size } });
          else queued.push({ path, oid: blob[1]!, size });
        });

        while (queued.length) {
          let size = 0;
          let count = 0;

          do {
            size += queued[count++]!.size;
          } while (
            count < queued.length &&
            size + queued[count]!.size <= BATCH_READ_BYTES
          );

          const group = queued.splice(0, count);

          const output = execFileSync("git", ["cat-file", "--batch"], {
            cwd,
            input: group.map((blob) => `${blob.oid}\n`).join(""),
            maxBuffer: size + group.length * 128,
            stdio: ["pipe", "pipe", "pipe"],
          });

          const sources = new Map<string, FileRead>();
          let offset = 0;

          for (const blob of group) {
            const end = output.indexOf(10, offset);
            const header = output.subarray(offset, end).toString("utf8");

            if (
              header !== `${blob.oid} blob ${blob.size}` ||
              output[end + blob.size + 1] !== 10
            )
              return;
            sources.set(blob.path, {
              source: output
                .subarray(end + 1, end + 1 + blob.size)
                .toString("utf8"),
            });
            offset = end + 1 + blob.size + 1;
          }

          for (const [path, source] of sources) reads.set(path, source);
        }
      } catch {
        // Failed batch calls leave their paths for the usual per-file read.
        return;
      }
    },
  };
}

// Git's words for a path the ref's tree does not hold. Capture runs Git with
// LC_ALL=C, so they do not depend on the runner's language.
const NOT_AT_REF =
  /^path '.*' (?:does not exist in|exists on disk, but not in) '/s;

// Only a path the ref's tree does not hold as a file is a quiet absence.
function readAtRef(
  cwd: string,
  ref: string,
  path: string,
  bytes: number,
): FileRead {
  const object = `${ref}:${path}`;

  try {
    return {
      source: execFileSync("git", ["show", object], {
        cwd,
        encoding: "utf8",
        maxBuffer: bytes,
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, LC_ALL: "C" },
      }),
    };
  } catch (error) {
    // SAFETY: execFileSync throws an Error with optional code and captured stderr.
    const failure = error as { code?: string; stderr?: string | Buffer };

    if (failure.code === "ENOBUFS") {
      const size = Number(git(cwd, ["cat-file", "-s", object]).trim());

      return { problem: { bytes: size > bytes ? size : bytes + 1 } };
    }

    const reason = String(failure.stderr ?? "")
      .split("\n")[0]!
      .replace(/^fatal: /, "")
      .trim();

    if (NOT_AT_REF.test(reason) || !isFileAt(cwd, ref, path)) return {};

    return { problem: { reason: reason || "git show failed" } };
  }
}

function isFileAt(cwd: string, ref: string, path: string): boolean {
  return git(cwd, [
    "--literal-pathspecs",
    "ls-tree",
    "-z",
    "--full-tree",
    ref,
    "--",
    path,
  ])
    .split("\0")
    .some((line) => /^\S+ blob \S+\t/.test(line));
}

// The files of one kind capture could not read whole, as the record counts
// them: past the read, the largest and how many; any other failure, the
// first and how many.
type TooLarge = Dropped & { path: string };

type Unreadable = { path: string; reason: string; files?: number };

// The path a too-large entry names is display text, cut like the rest.
function shortPath(
  tooLarge: TooLarge | undefined,
  limits: Readonly<CaptureLimits>,
): TooLarge | undefined {
  return tooLarge && { ...tooLarge, path: cutText(tooLarge.path, limits.text) };
}

function unreadNotes(cap: number) {
  const seen = new Set<string>();
  let largest: { path: string; bytes: number } | undefined;
  let larger = 0;
  let first: { path: string; reason: string } | undefined;
  let failed = 0;

  return {
    note(files: RefFiles, path: string): void {
      const problem = files.problem(path);
      const key = `${files.ref}:${path}`;

      if (!problem || seen.has(key)) return;
      seen.add(key);

      if ("bytes" in problem) {
        larger += 1;

        if (!largest || problem.bytes > largest.bytes)
          largest = { path, bytes: problem.bytes };
      } else {
        failed += 1;
        first ??= { path, reason: problem.reason };
      }
    },
    tooLarge(): TooLarge | undefined {
      return largest
        ? { found: largest.bytes, cap, dropped: larger, path: largest.path }
        : undefined;
    },
    unreadable(): Unreadable | undefined {
      return first
        ? { ...first, ...(failed > 1 ? { files: failed } : {}) }
        : undefined;
    },
  };
}

type UnreadNotes = ReturnType<typeof unreadNotes>;

// The changed files whose object Git is missing, at each side of the
// three-dot diff, found without reading any file.
type MissingObjects = Record<"base" | "head", Unreadable | undefined>;

function missingObjects(
  cwd: string,
  range: string,
  bytes: number,
): MissingObjects {
  const { fields } = listing(
    cwd,
    ["diff", "--raw", "--no-renames", "--no-abbrev", "-z", range],
    bytes,
  );

  const sides: { side: "base" | "head"; sha: string; path: string }[] = [];

  for (let index = 0; index + 1 < fields.length; index += 2) {
    const [baseMode, headMode, baseSha, headSha] =
      fields[index]!.slice(1).split(" ");

    const path = fields[index + 1]!;

    // A submodule's commit is not in this repository; an all-zero SHA is a
    // side that does not exist.
    for (const [side, mode, sha] of [
      ["base", baseMode, baseSha],
      ["head", headMode, headSha],
    ] as const)
      if (mode !== "160000" && sha && !/^0+$/.test(sha))
        sides.push({ side, sha, path });
  }

  const missing = new Set(
    execFileSync("git", ["cat-file", "--batch-check"], {
      cwd,
      encoding: "utf8",
      input: sides.map(({ sha }) => `${sha}\n`).join(""),
      maxBuffer: bytes,
      stdio: ["pipe", "pipe", "pipe"],
    })
      .split("\n")
      .flatMap((line) =>
        line.endsWith(" missing") ? [line.split(" ")[0]!] : [],
      ),
  );

  const atSide = (side: "base" | "head"): Unreadable | undefined => {
    const lacking = sides.filter(
      (entry) => entry.side === side && missing.has(entry.sha),
    );

    const first = lacking[0];

    return first
      ? {
          path: first.path,
          reason: `unable to read ${first.sha}`,
          ...(lacking.length > 1 ? { files: lacking.length } : {}),
        }
      : undefined;
  };

  return { base: atSide("base"), head: atSide("head") };
}

// The diff, the rename search and `--shortstat` read the objects of the
// files a pull request changes. When one fails because an object is missing,
// `read` gives the fallback and `missing` names the objects; any other
// failure stops capture (.agents/ARCHITECTURE.md, "What capture cannot read
// whole").
function changedObjects(cwd: string, range: string, bytes: number) {
  let missing: MissingObjects | undefined;

  return {
    read<T>(run: () => T, fallback: (cause: unknown) => T): T {
      try {
        return run();
      } catch (error) {
        missing ??= missingObjects(cwd, range, bytes);

        if (!missing.base && !missing.head) throw error;

        return fallback(error);
      }
    },
    missing: (): MissingObjects | undefined => missing,
  };
}

type ChangedObjects = ReturnType<typeof changedObjects>;

// A per-ref count that went over its cap. A listing that did not fit always
// holds more paths than the cap with the default limits (see CAPTURE_LIMITS);
// with smaller test limits the count is raised to cap + 1 so it still says
// "more than".
type RefOverCap = { found: number; cap: number };

function overCap(
  found: number,
  cap: number,
  complete: boolean,
): RefOverCap | undefined {
  if (complete && found <= cap) return undefined;

  return { found: complete ? found : Math.max(found, cap + 1), cap };
}

// Entries left out whole because one field was past its cap: the longest or
// most of that field, the cap, and how many were left out
// (.agents/ARCHITECTURE.md, "What capture can only count after reading").
type Dropped = { found: number; cap: number; dropped: number };

function dropper(cap: number) {
  let found = 0;
  let dropped = 0;

  return {
    keeps(size: number): boolean {
      if (size <= cap) return true;
      found = Math.max(found, size);
      dropped += 1;

      return false;
    },
    result(): Dropped | undefined {
      return dropped ? { found, cap, dropped } : undefined;
    },
  };
}

// A test ID is its path, "::" and 12 hex digits (src/extract.ts,
// stableTestId), so a test file's path leaves room for those.
const TEST_ID_SUFFIX = 14;

// The repository diff keeps its first 200,000 characters. 1 MiB of UTF-8
// always decodes to more than that, so reading no further keeps the same
// text (.agents/ARCHITECTURE.md, "The capture caps").
const PATCH_CHARACTERS = 200_000;
const PATCH_READ_BYTES = 1024 * 1024;

// Only a source file outside the E2E directories needs reading to decide.
function needsReading(path: string): boolean {
  return !isDocumentation(path) && !inE2EDirectory(path) && isSourceFile(path);
}

// An E2E file is an E2E test or a support file (.agents/ARCHITECTURE.md,
// "Production code"). Capture cannot follow every way a test reaches a file,
// so it uses the bounded suite read for support inside E2E directories:
// imported files, or code beside a configured Playwright import. Named test
// files stay visible even when unread. A source file elsewhere counts when
// it imports a configured Playwright module at either ref. A file read as a test
// file at either ref counts too, including one that takes its test function
// from a fixtures module. Either ref counts, so a test file that stops
// importing Playwright still reports the tests it lost. Each path is read at
// most once per ref, and the paths are counted before the first read: past
// the cap none is read, and `unread` says how many were skipped. Ignored
// paths are left out of the count, and callers drop them before asking, so
// they are never read.
type RefReads = {
  files: RefFiles;
  config: BehaviorProofConfig;
  readAsTest: (path: string) => boolean;
  isSupport: (path: string) => boolean;
  isScriptSupport: (path: string) => boolean;
};

type E2eFileRuleResult = {
  isE2EFile: (path: string) => boolean;
  unread: number;
  notes: { base: UnreadNotes; head: UnreadNotes };
};

function e2eFileRule(
  base: RefReads,
  head: RefReads,
  entries: NameStatusEntry[],
  cap: number,
): E2eFileRuleResult {
  const toRead = new Set(
    entries
      .flatMap(({ from, to }) => [from, to])
      .filter((path) => needsReading(path) && !isIgnored(head.config, path)),
  );

  const unread = toRead.size > cap ? toRead.size : 0;
  const known = new Map<string, boolean>();

  // A file that reads as production code may be a support file capture
  // could not read; one that imports Playwright at either ref is an E2E file
  // whatever the other says (.agents/ARCHITECTURE.md, "What capture cannot
  // read whole").
  const notes = {
    base: unreadNotes(base.files.bytes),
    head: unreadNotes(head.files.bytes),
  };

  const isE2EFile = (path: string): boolean => {
    if (base.isScriptSupport(path) || head.isScriptSupport(path)) return true;

    if (base.readAsTest(path) || head.readAsTest(path)) return true;

    if (isDocumentation(path)) return false;

    if (
      head.config.xcuitest &&
      inUITestDirectory(path) &&
      /\.swift$/i.test(path)
    )
      return true;

    if (inE2EDirectory(path))
      return (
        (head.config.unittest && /\.py$/i.test(path)) ||
        namedLikeTest(path) ||
        [head, base].some(({ isSupport }) => isSupport(path))
      );

    if (!isSourceFile(path) || unread) return false;
    let answer = known.get(path);

    if (answer === undefined) {
      answer = [head, base].some(({ files, config }) =>
        isPlaywrightSource(files.read(path), config.playwrightImports, path),
      );

      if (!answer) {
        notes.head.note(head.files, path);
        notes.base.note(base.files, path);
      }

      known.set(path, answer);
    }

    return answer;
  };

  return { isE2EFile, unread, notes };
}

// The paths Git names for one literal path between the exact refs (see
// .agents/ARCHITECTURE.md, "When a pull request changes its own test
// workflow"): the same three-dot range capture reads, every change status,
// both sides of a rename, and never a glob. The caller compares each path exactly.
const WORKFLOW_CHANGE_FAILED =
  "Git could not tell whether the pull request changes the workflow that produced its test results.";

export function pathChangedPaths(
  repository: string,
  baseRef: string,
  headRef: string,
  literalPath: string,
): string[] {
  let output: string;

  try {
    output = git(repository, [
      "diff",
      "--name-status",
      "--no-renames",
      "-z",
      `${baseRef}...${headRef}`,
      "--",
      `:(literal)${literalPath}`,
    ]);
  } catch {
    throw new Error(WORKFLOW_CHANGE_FAILED);
  }

  return nameStatusEntries(output.split("\0")).flatMap(({ from, to }) =>
    from === to ? [to] : [from, to],
  );
}

export type ChangedHeadPath = {
  lines: [number, number][];
  deletionOnly: boolean;
};

/** One bounded diff between capture's refs. No partial diff can name unrun lines. */
export function changedHeadLines(
  repository: string,
  baseRef: string,
  headRef: string,
): Map<string, ChangedHeadPath> | undefined {
  try {
    const diff = gitPrefix(
      repository,
      [
        "-c",
        "core.quotePath=false",
        "diff",
        "--src-prefix=a/",
        "--dst-prefix=b/",
        "--unified=0",
        "--no-renames",
        "--no-color",
        "--no-ext-diff",
        "--no-textconv",
        `${baseRef}...${headRef}`,
        "--",
      ],
      10_485_760,
    );

    if (!diff.complete) return undefined;
    const paths = new Map<string, ChangedHeadPath>();
    let current: ChangedHeadPath | undefined;
    let inHunk = false;

    for (const line of diff.text.split("\n")) {
      if (line.startsWith("diff --git ")) {
        current = undefined;
        inHunk = false;
      }

      if (!inHunk && line.startsWith("+++ ")) {
        const name = diffPath(line.slice(4));

        if (name.startsWith("b/")) {
          current = { lines: [], deletionOnly: false };
          paths.set(name.slice(2), current);
        }
      }

      const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);

      if (!hunk) continue;
      inHunk = true;

      if (!current) continue;
      const start = Number(hunk[1]);
      const count = hunk[2] === undefined ? 1 : Number(hunk[2]);

      if (count === 0) current.deletionOnly = true;
      else current.lines.push([start, start + count - 1]);
    }

    return paths;
  } catch {
    return undefined;
  }
}

// Git still C-quotes control characters when core.quotePath is false.
function diffPath(value: string): string {
  if (!value.startsWith('"')) return value.replace(/\t$/, "");

  interface QuotedPathEscapes {
    a: string;
    b: string;
    f: string;
    n: string;
    r: string;
    t: string;
    v: string;
    [name: string]: string;
  }

  const escapes: QuotedPathEscapes = {
    a: "\x07",
    b: "\b",
    f: "\f",
    n: "\n",
    r: "\r",
    t: "\t",
    v: "\v",
  };

  return value
    .slice(1, -1)
    .replace(/\\([0-7]{1,3}|[abfnrtv\\"])/g, (_, code: string) =>
      /^[0-7]/.test(code)
        ? String.fromCharCode(parseInt(code, 8))
        : (escapes[code] ?? code),
    );
}

// Capture never lists every file at a ref; it asks Git for exactly the files
// it may read (.agents/ARCHITECTURE.md, "The reads across the repository").
// NUL-separated for the same reason as the diff: a path with unusual
// characters must arrive as committed, not in Git's quoted form.
const SOURCE_EXTENSIONS = ["", "c", "m"].flatMap((prefix) =>
  ["j", "t"].flatMap((kind) =>
    ["", "x"].map((suffix) => `${prefix}${kind}s${suffix}`),
  ),
);

// The same files as isCandidateTest, which still filters the result.
const CANDIDATE_TEST_PATHSPECS = SOURCE_EXTENSIONS.flatMap((extension) => [
  `:(top,glob,icase)**/*.e2e.${extension}`,
  `:(top,glob,icase)**/*.spec.${extension}`,
  `:(top,glob,icase)**/*.test.${extension}`,
  `:(top,glob,icase)**/e2e/**/*.${extension}`,
]);

const FEATURE_PATHSPEC = ":(top,glob,icase)**/*.feature";

type CandidateTestPathsResult = { paths: string[]; complete: boolean };

// `ls-tree` takes no glob pathspecs, so the candidate tests come from a diff
// of the empty tree against the ref, which lists every matching file once.
function candidateTestPaths(
  cwd: string,
  ref: string,
  bytes: number,
  config: BehaviorProofConfig,
): CandidateTestPathsResult {
  const emptyTree = git(cwd, ["hash-object", "-t", "tree", "/dev/null"]).trim();

  const { fields, complete } = listing(
    cwd,
    [
      "diff-tree",
      "-r",
      "--no-renames",
      "--name-only",
      "-z",
      emptyTree,
      ref,
      "--",
      ...CANDIDATE_TEST_PATHSPECS,
      ...(config.cucumber ? [FEATURE_PATHSPEC] : []),
      ...config.scripts.map(
        (pattern) => `:(top,glob)${pattern.replace(/[?[\]\\]/g, "\\$&")}`,
      ),
      ...(config.unittest ? [":(top,glob,icase)**/e2e/**/*.py"] : []),
      ...(config.xcuitest ? [":(top,glob,icase)**/*.swift"] : []),
    ],
    bytes,
  );

  return {
    paths: fields.filter((path) => isCandidateTest(path, config)),
    complete,
  };
}

type SpecPathsResult = { paths: string[]; complete: boolean };

function specPaths(cwd: string, ref: string, bytes: number): SpecPathsResult {
  const { fields, complete } = listing(
    cwd,
    [
      "ls-tree",
      "-r",
      "-z",
      "--name-only",
      "--full-tree",
      ref,
      "--",
      SPEC_DIRECTORY,
    ],
    bytes,
  );

  return { paths: fields.filter(isSpecPath), complete };
}

// Resolves relative imports to tracked files at one ref so the extractor can
// follow helper bodies. Each import is located once and each module read
// once per ref, whichever test file asks. Past the cap no new module is
// followed; the ones still wanted are counted so the record can say how many
// at least (.agents/ARCHITECTURE.md, "The reads across the repository").
function moduleResolver(
  cwd: string,
  files: RefFiles,
  limits: Readonly<CaptureLimits>,
  config: BehaviorProofConfig,
) {
  const cap = limits.helperModules;

  const paths = modulePaths(files.ref, {
    scripts: !!config.scripts.length,
    bytes: limits.listingBytes,
    git: (args) => git(cwd, args),
    listing: (args, bytes) => listing(cwd, args, bytes),
  });

  const notes = unreadNotes(files.bytes);
  const located = new Map<string, string | undefined>();
  const modules = new Map<string, ResolvedModule>();
  const followed = new Set<string>();
  const wanted = new Set<string>();

  return {
    native: nativeHelperResolver(
      () => new Set(files.tracked().fields),
      files.read,
    ),
    from(fromPath: string, onLocated?: (path: string) => void) {
      // The tracked path a specifier names, without reading it.
      const locate = (specifier: string) => {
        const base = importTarget(fromPath, specifier);

        if (!located.has(base)) located.set(base, paths.locate(base));

        return located.get(base);
      };

      return Object.assign(
        (specifier: string) => {
          const path = locate(specifier);

          if (!path) return undefined;
          // Import reach is known even for an empty file or a refused read.
          onLocated?.(path);

          if (!followed.has(path)) {
            if (followed.size >= cap) {
              wanted.add(path);

              return undefined;
            }

            followed.add(path);
          }

          const source = files.read(path);

          if (!source) notes.note(files, path);

          if (!source) return undefined;

          if (!config.scripts.length) return { path, source };

          if (!modules.has(path)) modules.set(path, cachedModule(path, source));

          return modules.get(path);
        },
        { locate },
      );
    },
    notes,
    skipped: (path: string) => wanted.has(path),
    unreadable: () => paths.unreadable() ?? notes.unreadable(),
    overCap(): RefOverCap | undefined {
      return wanted.size
        ? { found: followed.size + wanted.size, cap }
        : undefined;
    },
  };
}

const NO_TEST_CALL =
  "no test found in this test file, so capture read no tests from it";

const EMPTY_LOOP =
  "test title loops over an empty list, so capture read no tests from this test file";

const NO_CONFIGURED_IMPORT =
  "test file imports no configured Playwright module, so capture read no tests from it";

function unconfiguredReason(library: string): string {
  return `test file imports ${library}, which playwrightImports does not list, so capture read no tests from it; add ${library} to playwrightImports to read them`;
}

type TestsAtRefResult = ReadTests & {
  cdc: CdcScenario[];
  newlyIgnored: IgnoredPath[];
  readAsTest: (path: string) => boolean;
  isSupport: (path: string) => boolean;
  isScriptSupport: (path: string) => boolean;
  noTests: (path: string) => UnparsedTest | undefined;
  unconfiguredLibrary: (path: string) => string | undefined;
  unconfiguredFiles: ReadonlyMap<string, string>;
  incomplete?: (path: string) => boolean;
  testPaths?: Dropped;
  testFiles?: RefOverCap;
  testBytes?: TooLarge;
  testUnread?: Unreadable;
  testLines?: Dropped;
  helperModules?: RefOverCap;
  helperBytes?: TooLarge;
  helperUnread?: Unreadable;
  testText?: Dropped;
  testItems?: Dropped;
  testsCut?: RefOverCap;
  cdcCut?: RefOverCap;
};

// `ignore` comes from the head config for both refs: the PR's committed scope
// decides what counts as behaviour evidence, and a path the PR stops
// tracking must not surface as lost behaviour. Files the head config hides
// that the base config read are reported as `newlyIgnored`, so the record can
// say what left it and why. Accepted catalogue entries that still reference a
// hidden test hard-fail in policy, so ignoring cannot silently drop proof.
// The test files the ref's own config does not hide are counted before the
// first read; past the cap none is read (.agents/ARCHITECTURE.md, "The reads
// across the repository"). `unread` is true for every candidate test file
// capture did not read whole, for whatever reason, listed or not, so a test
// change never claims what such a file holds. `noTests` says why a
// file named like a test that capture read yields no tests, so a change to
// it can be named with its reason instead of as support code.
// An unconfigured Playwright library names that reason outside e2e/ too.
// `unparsed` is not cut to the cap here, because capture may still add those
// entries to it.

function hiddenFromHead(
  config: BehaviorProofConfig,
  path: string,
  leftScriptScope: boolean,
): boolean {
  return isIgnored(config, path) || leftScriptScope;
}

function testsAtRef(
  cwd: string,
  files: RefFiles,
  config: BehaviorProofConfig,
  limits: Readonly<CaptureLimits>,
  ignoreConfig: BehaviorProofConfig = config,
): TestsAtRefResult {
  const tests: TestFact[] = [];
  const focused: ReturnType<typeof focusedRanges> = [];
  const unparsed: UnparsedTest[] = [];
  const cdc: CdcScenario[] = [];
  const newlyIgnored: IgnoredPath[] = [];
  const nativeSupport = new Map<string, NativeSupport>();

  const listed = candidateTestPaths(cwd, files.ref, limits.listingBytes, {
    ...ignoreConfig,
    scripts: [...new Set([...config.scripts, ...ignoreConfig.scripts])],
  });

  // A file is read unless both configs hide it: at the base, the head's
  // ignore decides, and a file only the head hides is read to report it.
  const pathCap = dropper(limits.text - TEST_ID_SUFFIX);

  const paths = listed.paths
    .filter(
      (path) => !(isIgnored(config, path) && isIgnored(ignoreConfig, path)),
    )
    .filter((path) => pathCap.keeps(path.length));

  const testPaths = pathCap.result();
  const testFiles = overCap(paths.length, limits.testFiles, listed.complete);

  if (testFiles)
    return {
      ...noTestFilesRead((path) => isCandidateTest(path, ignoreConfig)),
      ...(testPaths ? { testPaths } : {}),
      testFiles,
    };
  files.readAll(paths);

  const resolver = moduleResolver(cwd, files, limits, ignoreConfig);

  const playwrightPaths = new Set<string>();
  const frameworkDirectories = new Set<string>();
  const importedSupport = new Set<string>();
  const scriptSupport = new Set<string>();
  const directory = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);
  const lineCap = dropper(limits.lines);
  // A file capture could not read whole may hold tests, so it is counted
  // (.agents/ARCHITECTURE.md, "What capture cannot read whole").
  const notes = unreadNotes(files.bytes);
  const unreadPaths = new Set(listed.paths);
  // The files named like a test that yield no tests: those read as test
  // files, and the others.
  const noTestCall = new Map<string, UnparsedTest>();
  const notTestFiles = new Map<string, ExtractedTests | undefined>();
  const unconfiguredLibraries = new Map<string, string>();
  // A syntax error can hide the Playwright import, an unclosed comment above
  // it say. A candidate test file that does not parse but still names a
  // configured import in its text is read as a test file, so its one unparsed
  // entry names it. The text check keeps out a broken file that is no
  // Playwright test, such as a Flow-typed unit test.
  const textCap = dropper(limits.text);
  const itemCap = dropper(limits.items);
  const incomplete = new Set<string>();

  for (const path of paths) {
    if (!files.problem(path)) unreadPaths.delete(path);
    // Static adapters need no framework import to identify a test file.
    const staticFile = isStaticTest(path, ignoreConfig);

    const playwright =
      !staticFile &&
      candidateSource(
        path,
        files.read(path) ?? "",
        config.playwrightImports,
        resolver.from(path),
      );

    const { script, leftScriptScope } = scriptAdapter(
      path,
      playwright,
      config,
      ignoreConfig,
    );

    const testSource = staticFile || script || playwright;

    if (hiddenFromHead(ignoreConfig, path, leftScriptScope)) {
      const source = files.read(path);

      if (!source) notes.note(files, path);

      if (!source || !testSource) continue;

      const hidden = readCandidateTest(path, source, {
        staticFile,
        local: resolver.native(path),
        script,
        items: limits.items,
        options: {
          resolve: resolver.from(path),
          browserImports: config.playwrightImports,
          scriptPatterns: ignoreConfig.scripts,
          testLikePath: isTestLikeSource,
          ...scriptLaunchOptions(script, path, files.read),
        },
      });

      playwrightPaths.add(path);
      newlyIgnored.push(ignoredEntry(path, hidden, leftScriptScope));
      continue;
    }

    // An empty file is read, so an empty spec gets its reason.
    const source = files.read(path);

    if (source === undefined || (staticFile && !source)) {
      notes.note(files, path);
      continue;
    }

    if (!testSource) {
      if (!namedLikeTest(path)) continue;
      // Its reason may name a line, so the line cap comes first. A
      // syntax error at the end of the file sits on the empty line after the
      // last line break, one past the count, so a file at the cap is parsed
      // for the line its reason would name.
      const lines = lineCount(source);

      const read =
        lines === limits.lines ? extractTests(path, source) : undefined;

      const reasonLine = read && !read.parses ? read.unparsed[0]!.line : 0;

      if (lineCap.keeps(Math.max(lines, reasonLine))) {
        notTestFiles.set(path, read);

        const library = unconfiguredLibrary(
          path,
          source,
          config.playwrightImports,
        );

        if (library) unconfiguredLibraries.set(path, library);
      } else unreadPaths.add(path);
      continue;
    }

    if (!staticFile) {
      playwrightPaths.add(path);

      if (
        moduleSpecifiers(path, source).some((specifier) =>
          config.playwrightImports.includes(specifier),
        )
      )
        frameworkDirectories.add(directory(path));
    }

    const readTests = () => {
      const extracted = readCandidateTest(path, source, {
        staticFile,
        local: resolver.native(path),
        script,
        items: limits.items,
        options: {
          resolve: resolver.from(
            path,
            script ? undefined : (imported) => importedSupport.add(imported),
          ),
          onScriptSupport: (imported) => scriptSupport.add(imported),
          browserImports: config.playwrightImports,
          scriptPatterns: ignoreConfig.scripts,
          testLikePath: isTestLikeSource,
          ...scriptLaunchOptions(script, path, files.read),
        },
      });

      noteNativeRead(nativeSupport, unreadPaths, path, extracted);

      return (focused.push(...extracted.focused), extracted);
    };

    // A syntax error at the end of the file sits on the empty line after the
    // last line break, one past the count, so a file at the cap is read for
    // the line its entry would name before the cap decides.
    const lines = lineCount(source);
    const atCap = lines === limits.lines ? readTests() : undefined;

    const reasonLine =
      atCap && !atCap.parses ? (atCap.unparsed[0]?.line ?? 0) : 0;

    if (!lineCap.keeps(Math.max(lines, reasonLine))) {
      unreadPaths.add(path);
      continue;
    }

    const extracted = atCap ?? readTests();

    if (
      namedCandidateTest(path, ignoreConfig) &&
      !extracted.facts.length &&
      !extracted.unparsed.length &&
      !(extracted.parses && extracted.plainTests)
    )
      noTestCall.set(
        path,
        extracted.parses && extracted.emptyLoop
          ? { path, line: extracted.emptyLoop, reason: EMPTY_LOOP }
          : { path, line: 1, reason: NO_TEST_CALL },
      );
    const named = namedTests(extracted.facts);
    tests.push(...named.tests);
    unparsed.push(...extracted.unparsed, ...named.untitled);
    cdc.push(...extracted.cdc);

    for (const steps of extracted.tooManySteps)
      if (!itemCap.keeps(steps)) incomplete.add(path);
  }

  const testLines = lineCap.result();
  const testBytes = shortPath(notes.tooLarge(), limits);
  const testUnread = notes.unreadable();
  const helperModules = resolver.overCap();
  const helperBytes = shortPath(resolver.notes.tooLarge(), limits);
  const helperUnread = resolver.unreadable();

  const keptTests = fitTestFacts(tests, limits.refEntries, {
    textCap,
    itemCap,
    incomplete,
    display: (fact) => displayFact(fact, limits),
  });

  const keptCdc = firstOf(
    cdc.map((scenario) => ({
      ...scenario,
      title: cutText(scenario.title, limits.text),
      suite: scenario.suite.map((name) => cutText(name, limits.text)),
    })),
    limits.refEntries,
  );

  return {
    tests: withFocus(keptTests.entries, focused, playwrightPaths),
    incomplete: (path) => incomplete.has(path) || resolver.skipped(path),
    unparsed,
    cdc: keptCdc.entries,
    newlyIgnored,
    nativeSupport,
    unread: (path) => unreadPaths.has(path),
    source: (path) => files.read(path),
    readAsTest: (path) => playwrightPaths.has(path),
    isScriptSupport: (path) => scriptSupport.has(path),
    isSupport: (path) =>
      scriptSupport.has(path) ||
      importedSupport.has(path) ||
      (isSourceFile(path) && frameworkDirectories.has(directory(path))),
    unconfiguredLibrary: (path) => unconfiguredLibraries.get(path),
    unconfiguredFiles: unconfiguredLibraries,
    noTests: noTestsAtRef(
      files,
      noTestCall,
      notTestFiles,
      unconfiguredLibraries,
    ),
    ...(testPaths ? { testPaths } : {}),
    ...(testBytes ? { testBytes } : {}),
    ...(testUnread ? { testUnread } : {}),
    ...(testLines ? { testLines } : {}),
    ...(helperModules ? { helperModules } : {}),
    ...(helperBytes ? { helperBytes } : {}),
    ...(helperUnread ? { helperUnread } : {}),
    ...keptTests.fields,
    ...(keptCdc.over ? { cdcCut: keptCdc.over } : {}),
  };
}

function noTestsAtRef(
  files: RefFiles,
  noTestCall: Map<string, UnparsedTest>,
  notTestFiles: Map<string, ExtractedTests | undefined>,
  unconfiguredLibraries: Map<string, string>,
): (path: string) => UnparsedTest | undefined {
  return (path) => {
    const noCall = noTestCall.get(path);

    if (noCall) return noCall;

    if (!notTestFiles.has(path)) return undefined;

    const read =
      notTestFiles.get(path) ?? extractTests(path, files.read(path)!);

    const library = unconfiguredLibraries.get(path);

    const reason = library ? unconfiguredReason(library) : NO_CONFIGURED_IMPORT;

    return read.parses ? { path, line: 1, reason } : read.unparsed[0];
  };
}

// Title, suite names, helper names and quoted source are display text: cut
// with a marker, never counted. The ID was made from the whole title.
function displayFact(
  fact: TestFact,
  limits: Readonly<CaptureLimits>,
): TestFact {
  const title = cutText(fact.title, limits.text);

  const suite = fact.suite.some((name) => name.length > limits.text)
    ? fact.suite.map((name) => cutText(name, limits.text))
    : fact.suite;

  const source =
    fact.source === undefined
      ? undefined
      : cutSource(fact.source, limits.source);

  const stepHelpers =
    fact.stepHelpers &&
    Object.values(fact.stepHelpers).some((name) => name.length > limits.text)
      ? Object.fromEntries(
          Object.entries(fact.stepHelpers).map(([step, name]) => [
            step,
            cutText(name, limits.text),
          ]),
        )
      : fact.stepHelpers;

  if (
    title === fact.title &&
    suite === fact.suite &&
    source === fact.source &&
    stepHelpers === fact.stepHelpers
  )
    return fact;

  return {
    ...fact,
    title,
    suite,
    ...(source === undefined ? {} : { source }),
    ...(stepHelpers === undefined ? {} : { stepHelpers }),
  };
}

type ReadTests = {
  nativeSupport: ReadonlyMap<string, NativeSupport>;
  tests: TestFact[];
  unparsed: UnparsedTest[];
  unread: (path: string) => boolean;
  source: (path: string) => string | undefined;
};

type ParseTestChangesResult = {
  changes: TestChange[];
  noTestFiles: UnparsedTest[];
  brokenFiles: Set<string>;
  changedUnread: Set<UnparsedTest>;
};

// `noTestFiles` holds the changed files named like a test that yield no
// tests and no unparsed entry at either ref. Each is a head unparsed entry
// that says why, never support code. A deleted one stays a deleted
// support file, so the record still says it was deleted. `brokenFiles` holds
// the added, modified or renamed test files that do not parse, whose head
// entry is already listed, so it can be marked as changed. `changedUnread`
// holds the unread entries the PR adds or edits in a test file capture
// read, so the record lists them as this PR's (#641).
// An unconfigured Playwright library brings a changed test file here too.
function parseTestChanges(
  base: ReadTests,
  head: ReadTests & {
    noTests: (path: string) => UnparsedTest | undefined;
    unconfiguredLibrary: (path: string) => string | undefined;
  },
  headConfig: BehaviorProofConfig,
  isE2EFile: (path: string) => boolean,
  entries: NameStatusEntry[],
): ParseTestChangesResult {
  const noTestFiles: UnparsedTest[] = [];
  const brokenFiles = new Set<string>();
  const changedUnread = new Set<UnparsedTest>();
  const baseUnparsed = new Set(base.unparsed.map((entry) => entry.path));
  const headUnparsed = new Set(head.unparsed.map((entry) => entry.path));

  const testChanges = entries.flatMap(
    ({ code, from: firstPath, to: path }): TestChange[] => {
      // Ignored first, so an ignored path is never read.
      if (isIgnored(headConfig, path) || isIgnored(headConfig, firstPath))
        return [];

      // Keep E2E tests and support files, Gherkin, and changed test files
      // whose unconfigured Playwright import needs naming.
      const feature =
        (headConfig.cucumber &&
          (isFeaturePath(path) || isFeaturePath(firstPath))) ||
        isScriptTestPath(path, headConfig.scripts) ||
        isScriptTestPath(firstPath, headConfig.scripts);

      const native =
        isStaticTest(path, headConfig) || isStaticTest(firstPath, headConfig);

      if (
        !feature &&
        !native &&
        !isE2EFile(path) &&
        !isE2EFile(firstPath) &&
        !(code !== "D" && head.unconfiguredLibrary(path))
      )
        return [];

      // A test file capture did not read is named once, where its read is
      // counted or refused or its parse failure is listed, so no change
      // claims what it holds. A head file capture did not read
      // whole that has an unparsed entry is one that does not parse.
      if (
        code !== "D" &&
        (head.unread(path) || native) &&
        headUnparsed.has(path)
      )
        brokenFiles.add(path);

      // An unread test the PR adds or edits in a file capture read (#641).
      const unreadChanged = changedUnreadEntries(
        { code, from: firstPath, to: path },
        base,
        head,
      );

      for (const entry of unreadChanged) changedUnread.add(entry);

      if (base.unread(firstPath) || head.unread(path)) return [];
      const before = base.tests.filter((test) => test.path === firstPath);
      const after = head.tests.filter((test) => test.path === path);

      if (
        code !== "D" &&
        !before.length &&
        !after.length &&
        !baseUnparsed.has(firstPath) &&
        !headUnparsed.has(path)
      ) {
        const entry = head.noTests(path);

        if (entry) {
          noTestFiles.push({ ...entry, changed: true });

          return [];
        }
      }

      const changes: TestChange[] = [];
      const matchedBefore = new Set<string>();
      const matchedAfter = new Set<string>();

      for (const headTest of after) {
        const baseTest = before.find((test) => test.id === headTest.id);

        if (!baseTest) continue;
        matchedBefore.add(baseTest.id);
        matchedAfter.add(headTest.id);

        if (
          baseTest.sourceHash !== headTest.sourceHash ||
          JSON.stringify(baseTest.edges) !== JSON.stringify(headTest.edges) ||
          baseTest.title !== headTest.title ||
          (native && baseTest.source !== headTest.source)
        ) {
          changes.push({
            path,
            status: "modified",
            testId: headTest.id,
            previousTestId: baseTest.id,
            title: headTest.title,
            previousTitle: baseTest.title,
          });
        }
      }

      let unmatchedBefore = before.filter(
        (test) => !matchedBefore.has(test.id),
      );

      let unmatchedAfter = after.filter((test) => !matchedAfter.has(test.id));

      // A retitled test keeps its body; pair by identical source hash so the
      // record shows one intent change, not a bogus delete + add.
      for (const headTest of [...unmatchedAfter]) {
        const baseTest = unmatchedBefore.find(
          (test) =>
            test.sourceHash &&
            test.sourceHash === headTest.sourceHash &&
            !changes.some((change) => change.previousTestId === test.id),
        );

        if (!baseTest) continue;
        unmatchedBefore = unmatchedBefore.filter(
          (test) => test.id !== baseTest.id,
        );
        unmatchedAfter = unmatchedAfter.filter(
          (test) => test.id !== headTest.id,
        );
        changes.push({
          path,
          status: code === "R" ? "renamed" : "modified",
          ...(code === "R" ? { previousPath: firstPath } : {}),
          testId: headTest.id,
          previousTestId: baseTest.id,
          title: headTest.title,
          previousTitle: baseTest.title,
        });
      }

      // A test that changed title and body is still the same evolving test
      // when the titles clearly overlap; pair those so the record shows one
      // intent change. Unrelated tests must never pair — that would invent
      // a Was→Now that nobody wrote.
      for (const headTest of [...unmatchedAfter]) {
        const baseTest = unmatchedBefore.find((test) =>
          titlesOverlap(test.title, headTest.title),
        );

        if (!baseTest) continue;
        unmatchedBefore = unmatchedBefore.filter(
          (test) => test.id !== baseTest.id,
        );
        unmatchedAfter = unmatchedAfter.filter(
          (test) => test.id !== headTest.id,
        );
        changes.push({
          path,
          status: code === "R" ? "renamed" : "modified",
          ...(code === "R" ? { previousPath: firstPath } : {}),
          testId: headTest.id,
          previousTestId: baseTest.id,
          title: headTest.title,
          previousTitle: baseTest.title,
        });
      }

      // A wholesale file rename carries every remaining test across.
      const paired =
        code === "R"
          ? Math.min(unmatchedBefore.length, unmatchedAfter.length)
          : 0;

      for (let index = 0; index < paired; index += 1) {
        const baseTest = unmatchedBefore[index]!;
        const headTest = unmatchedAfter[index]!;
        changes.push({
          path,
          status: "renamed",
          previousPath: firstPath,
          testId: headTest.id,
          previousTestId: baseTest.id,
          title: headTest.title,
          previousTitle: baseTest.title,
        });
      }

      // Anything left changed both title and body; the honest record is a
      // deleted behaviour plus an added one, never a speculative pairing.
      for (const test of unmatchedAfter.slice(paired)) {
        changes.push({
          path,
          status: "added",
          testId: test.id,
          title: test.title,
        });
      }

      for (const test of unmatchedBefore.slice(paired)) {
        if (code !== "D" && testIsUnread(head, test.id, test)) continue;
        changes.push({
          path: firstPath,
          status: "deleted",
          testId: test.id,
          title: test.title,
          ...(code === "R" ? { movedTo: path } : {}),
        });
      }

      // Its spec file is a test file with an unread test, not a test helper.
      if (!native && unreadChanged.length && !changes.length) return changes;

      return supportFileChanges(
        { code, from: firstPath, to: path },
        {
          native: Boolean(native),
          feature: Boolean(feature),
          before,
          after,
          unread: headUnparsed.has(path),
          nativeSupport: [base.nativeSupport, head.nativeSupport],
        },
        changes,
      );
    },
  );

  const changedPaths = new Set(
    entries.flatMap((entry) => [entry.from, entry.to]),
  );

  testChanges.push(...scriptFactChanges(base.tests, head.tests, changedPaths));

  return { changes: testChanges, noTestFiles, brokenFiles, changedUnread };
}

type SpecsAtRefResult = {
  entries: SpecEntry[];
  unread: UnreadSpecEntry[];
  specPaths?: Dropped;
  specFiles?: RefOverCap;
  specBytes?: TooLarge;
  specUnread?: Unreadable;
  specLines?: Dropped;
  specText?: Dropped;
  specItems?: Dropped;
  specsCut?: RefOverCap;
  unreadCut?: RefOverCap;
};

// The committed spec: what the product is meant to do, read from
// .behaviorproof/specs/**.md at one ref. A repository with no spec files
// yields nothing, and the record is unchanged. The spec files are counted
// before the first read; past the cap none is read. A behaviour past a field
// cap is left out with a count; an unread entry's text is display text.
function specsAtRef(
  cwd: string,
  files: RefFiles,
  limits: Readonly<CaptureLimits>,
): SpecsAtRefResult {
  const entries: SpecEntry[] = [];
  const unread: UnreadSpecEntry[] = [];
  const listed = specPaths(cwd, files.ref, limits.listingBytes);
  const pathCap = dropper(limits.text);
  const paths = listed.paths.filter((path) => pathCap.keeps(path.length));
  const specPathsCut = pathCap.result();
  const specFiles = overCap(paths.length, limits.specFiles, listed.complete);

  if (specFiles)
    return {
      entries,
      unread,
      ...(specPathsCut ? { specPaths: specPathsCut } : {}),
      specFiles,
    };
  files.readAll(paths);
  const lineCap = dropper(limits.lines);
  const notes = unreadNotes(files.bytes);

  for (const path of paths) {
    const source = files.read(path);

    if (!source) {
      notes.note(files, path);
      continue;
    }

    if (!lineCap.keeps(lineCount(source))) continue;
    const document = parseSpecDocument(path, source);
    entries.push(...document.entries);
    unread.push(...document.unread);
  }

  const specLines = lineCap.result();
  const specBytes = shortPath(notes.tooLarge(), limits);
  const specUnread = notes.unreadable();
  const textCap = dropper(limits.text);
  const itemCap = dropper(limits.items);

  const fitted = entries.filter(
    (entry) =>
      textCap.keeps(
        Math.max(
          entry.key.length,
          entry.feature.length,
          entry.given.length,
          entry.when.length,
          ...entry.then.map((clause) => clause.length),
        ),
      ) && itemCap.keeps(entry.then.length),
  );

  const specText = textCap.result();
  const specItems = itemCap.result();

  const shown = unread.map((entry) => {
    const text = cutText(entry.text, limits.text);
    const reason = cutText(entry.reason, limits.text);

    return text === entry.text && reason === entry.reason
      ? entry
      : { ...entry, reason, text };
  });

  const keptSpecs = firstOf(fitted, limits.refEntries);
  const keptUnread = firstOf(shown, limits.refEntries);

  return {
    entries: keptSpecs.entries,
    unread: keptUnread.entries,
    ...(specPathsCut ? { specPaths: specPathsCut } : {}),
    ...(specBytes ? { specBytes } : {}),
    ...(specUnread ? { specUnread } : {}),
    ...(specLines ? { specLines } : {}),
    ...(specText ? { specText } : {}),
    ...(specItems ? { specItems } : {}),
    ...(keptSpecs.over ? { specsCut: keptSpecs.over } : {}),
    ...(keptUnread.over ? { unreadCut: keptUnread.over } : {}),
  };
}

// Kept off the artifact entirely when the repository states nothing, so a
// capture without a spec is byte-identical to one taken before this existed.
function specFields(spec: { entries: SpecEntry[]; unread: UnreadSpecEntry[] }) {
  return {
    ...(spec.entries.length ? { specs: spec.entries } : {}),
    ...(spec.unread.length ? { unreadSpecs: spec.unread } : {}),
  };
}

// A refusal before capture knows which ref it is for.
type RefRefusal =
  | { file: "catalogue" | "config" | "reach"; reason: string }
  | { file: UnreadFile; path: string; reason: string; files?: number };

// SAFETY: RefRefusal is Refusal without its base/head ref discriminator.
const atRef = (ref: "base" | "head", refusal: RefRefusal | undefined) =>
  refusal ? [{ ref, ...refusal } as Refusal] : [];

// A file Git could not read whole, as a refusal: display text, cut like the
// rest (.agents/ARCHITECTURE.md, "What capture cannot read whole").
function unreadRefusal(
  file: UnreadFile,
  unreadable: Unreadable | undefined,
  limits: Readonly<CaptureLimits>,
): RefRefusal | undefined {
  if (!unreadable) return undefined;

  return {
    file,
    path: cutText(unreadable.path, limits.text),
    reason: cutText(unreadable.reason, limits.text),
    ...(unreadable.files ? { files: unreadable.files } : {}),
  };
}

// A committed catalogue or config Git could not read whole.
function committedUnread(
  file: "catalogue" | "config",
  files: RefFiles,
  path: string,
  limits: Readonly<CaptureLimits>,
): RefRefusal | undefined {
  const problem = files.problem(path);

  if (!problem) return undefined;

  return unreadRefusal(
    file,
    {
      path,
      reason:
        "bytes" in problem
          ? `it has ${number(problem.bytes)} bytes, more than capture's read of ${number(files.bytes)}`
          : problem.reason,
    },
    limits,
  );
}

type CatalogueAtRefResult = {
  entries: CatalogueEntry[];
  over?: RefOverCap;
  refused?: RefRefusal;
};

// A catalogue that cannot be read is refused with its reason; a valid one
// past the list cap keeps its first entries.
function catalogueAtRef(
  files: RefFiles,
  limits: Readonly<CaptureLimits>,
): CatalogueAtRefResult {
  const source = files.read(CATALOGUE_PATH);

  if (!source) {
    const refused = committedUnread("catalogue", files, CATALOGUE_PATH, limits);

    return refused ? { entries: [], refused } : { entries: [] };
  }

  const read = readCatalogue(source);

  if ("reason" in read)
    return {
      entries: [],
      refused: { file: "catalogue", reason: cutText(read.reason, limits.text) },
    };

  return firstOf(read.entries, limits.refEntries);
}

function configAtRef(
  files: RefFiles,
  limits: Readonly<CaptureLimits>,
): { config: BehaviorProofConfig; refused?: RefRefusal } {
  const source = files.read(CONFIG_PATH);

  if (!source) {
    const refused = committedUnread("config", files, CONFIG_PATH, limits);

    const config = withRecorder(DEFAULT_CONFIG);

    return refused ? { config, refused } : { config };
  }

  const read = readConfig(source);

  return read.refused
    ? {
        config: withRecorder(read.config),
        refused: {
          file: read.refused.file,
          reason: cutText(read.refused.reason, limits.text),
        },
      }
    : { config: withRecorder(read.config) };
}

const listCap = (
  list: ListOverCap["list"],
  over: RefOverCap | undefined,
): OverCap[] => (over ? [{ list, ...over }] : []);

// SAFETY: callers pair each list with its allowed field and supply a path only for bytes.
const fieldCap = (
  list: FieldOverCap["list"],
  field: FieldOverCap["field"],
  dropped: Dropped | undefined,
): OverCap[] => (dropped ? [{ list, field, ...dropped } as OverCap] : []);

type RefTests = ReturnType<typeof testsAtRef>;

type RefSpecs = ReturnType<typeof specsAtRef>;

// The caps on reading a ref's test files, in the order capture meets them.
function testFileCaps(ref: "base" | "head", tests: RefTests): OverCap[] {
  const list = ref === "base" ? "baseTestFiles" : "headTestFiles";

  return [
    ...fieldCap(list, "path", tests.testPaths),
    ...listCap(list, tests.testFiles),
    ...fieldCap(list, "bytes", tests.testBytes),
    ...fieldCap(list, "lines", tests.testLines),
  ];
}

function helperCaps(ref: "base" | "head", tests: RefTests): OverCap[] {
  const list = ref === "base" ? "baseHelperModules" : "headHelperModules";

  return [
    ...listCap(list, tests.helperModules),
    ...fieldCap(list, "bytes", tests.helperBytes),
  ];
}

// The caps on what a ref's tests carry, after extraction.
function testCaps(ref: "base" | "head", tests: RefTests): OverCap[] {
  const list = ref === "base" ? "baseTests" : "headTests";

  return [
    ...fieldCap(list, "text", tests.testText),
    ...fieldCap(list, "items", tests.testItems),
    ...listCap(list, tests.testsCut),
  ];
}

function specFileCaps(spec: RefSpecs): OverCap[] {
  return [
    ...fieldCap("headSpecFiles", "path", spec.specPaths),
    ...listCap("headSpecFiles", spec.specFiles),
    ...fieldCap("headSpecFiles", "bytes", spec.specBytes),
    ...fieldCap("headSpecFiles", "lines", spec.specLines),
  ];
}

function specCaps(spec: RefSpecs): OverCap[] {
  return [
    ...fieldCap("headSpecs", "text", spec.specText),
    ...fieldCap("headSpecs", "items", spec.specItems),
    ...listCap("headSpecs", spec.specsCut),
    ...listCap("headUnreadSpecs", spec.unreadCut),
  ];
}

export type SuiteOptions = Record<"cwd" | "ref", string> & {
  config?: BehaviorProofConfig;
};

// Reads one ref only: the whole suite with its accepted catalogue, for the
// inventory. It never needs a checkout or a base ref. It posts no record, so
// past a cap it stops with one sentence (.agents/ARCHITECTURE.md, "The reads
// across the repository").
export function captureSuite(
  options: SuiteOptions,
  limits: Readonly<CaptureLimits> = CAPTURE_LIMITS,
): SuiteRef {
  git(options.cwd, ["rev-parse", "--verify", `${options.ref}^{commit}`]);
  const files = refFiles(options.cwd, options.ref, limits);

  const stop = (sentence: string): never => {
    throw new Error(forRef(sentence, options.ref));
  };

  const refuse = (refusal: RefRefusal | undefined) => {
    for (const refused of atRef("head", refusal)) stop(refusalReason(refused));
  };

  const { config, refused } = options.config
    ? { config: withRecorder(options.config), refused: undefined }
    : configAtRef(files, limits);

  refuse(refused);
  const suite = testsAtRef(options.cwd, files, config, limits);

  if (suite.testFiles)
    throw new Error(
      `${options.ref} has ${number(suite.testFiles.found)} test files to read, more than capture's cap of ${number(suite.testFiles.cap)}. Add folders that hold no E2E tests to ignore in .behaviorproof/config.json.`,
    );

  if (suite.helperModules)
    throw new Error(
      `E2E tests at ${options.ref} import at least ${number(suite.helperModules.found)} modules, more than capture's cap of ${number(suite.helperModules.cap)}.`,
    );

  const unparsed = firstOf(suite.unparsed, limits.refEntries);

  for (const overCap of [
    ...testFileCaps("head", suite),
    ...helperCaps("head", suite),
    ...testCaps("head", suite),
    ...listCap("headUnparsed", unparsed.over),
    ...listCap("headCdcScenarios", suite.cdcCut),
  ])
    stop(overCapReason(overCap));
  refuse(unreadRefusal("test", suite.testUnread, limits));
  refuse(unreadRefusal("module", suite.helperUnread, limits));
  const catalogue = catalogueAtRef(files, limits);
  refuse(catalogue.refused);

  if (catalogue.over)
    stop(overCapReason({ list: "headCatalogue", ...catalogue.over }));
  const spec = specsAtRef(options.cwd, files, limits);

  if (spec.specFiles)
    throw new Error(
      `${options.ref} has ${number(spec.specFiles.found)} spec files under .behaviorproof/specs/, more than capture's cap of ${number(spec.specFiles.cap)}.`,
    );

  for (const overCap of [...specFileCaps(spec), ...specCaps(spec)])
    stop(overCapReason(overCap));
  refuse(unreadRefusal("spec", spec.specUnread, limits));
  const libraries = [...suite.unconfiguredFiles.values()];

  const unconfiguredImports = PLAYWRIGHT_LIBRARIES.flatMap((library) => {
    const files = libraries.filter((found) => found === library).length;

    return files ? [{ library, files }] : [];
  });

  return {
    ref: options.ref,
    tests: suite.tests,
    unparsed: unparsed.entries,
    catalogue: catalogue.entries,
    ...(unconfiguredImports.length ? { unconfiguredImports } : {}),
    ...specFields(spec),
    ...cdcField(suite.cdc),
  };
}

type ChangedFilesResult = {
  entries: NameStatusEntry[];
  ignoredFileCount: number;
  moveEntries?: NameStatusEntry[];
  overCap?: RefOverCap;
  longPaths?: Dropped;
};

// The files a pull request changes, read up to the listing cap. Past it the
// entries that fit are kept and the true count comes from `--shortstat`. An
// entry with a path past the text cap is left out before anything reads it,
// and counted unless the head config ignores both its sides.
function changedFiles(
  cwd: string,
  range: string,
  limits: Readonly<CaptureLimits>,
  headConfig: BehaviorProofConfig,
  objects: ChangedObjects,
): ChangedFilesResult {
  const nameStatus = (renames: string) =>
    listing(
      cwd,
      ["diff", "--name-status", renames, "-z", range],
      limits.listingBytes,
    );

  const { fields, complete } = objects.read(
    () => nameStatus("--find-renames"),
    () => nameStatus("--find-renames=100%"),
  );

  const listed = nameStatusEntries(fields);

  const ignoredFileCount = countIgnoredFileEntries(listed, headConfig);

  const pathCap = dropper(limits.text);

  const entries = listed.filter((entry) => {
    const longest = Math.max(entry.from.length, entry.to.length);

    if (longest <= limits.text) return true;

    if (!(isIgnored(headConfig, entry.from) && isIgnored(headConfig, entry.to)))
      pathCap.keeps(longest);

    return false;
  });

  const longPaths = pathCap.result();

  const fit = {
    entries,
    ignoredFileCount,
    ...(longPaths ? { longPaths } : {}),
  };

  if (complete) return { ...fit, moveEntries: listed };

  const changed = objects.read(
    () =>
      Number(
        /\d+/.exec(
          git(cwd, ["diff", "--shortstat", "--find-renames", range]),
        )?.[0],
      ),
    () => Number.NaN,
  );

  return {
    ...fit,
    overCap: {
      found: changed > listed.length ? changed : listed.length + 1,
      cap: listed.length,
    },
  };
}

// A ref name comes from the caller; the action passes commit SHAs.
function checkRefName(which: "base" | "head", ref: string, cap: number): void {
  if (ref.length > cap)
    throw new Error(
      `The ${which} ref name has ${number(ref.length)} characters, more than the record's cap of ${number(cap)}.`,
    );
}

function literalPatch(
  cwd: string,
  range: string,
  path: string,
): string | undefined {
  try {
    const patch = gitPrefix(
      cwd,
      [
        "diff",
        "--unified=0",
        "--no-renames",
        "--no-color",
        "--no-ext-diff",
        "--no-textconv",
        range,
        "--",
        `:(literal)${path}`,
      ],
      1_048_576,
    );

    return patch.complete ? patch.text : undefined;
  } catch {
    return undefined;
  }
}

// Read the base suite where the three-dot diff starts.
export function forkPoint(cwd: string, base: string, head: string): string {
  try {
    return git(cwd, ["merge-base", base, head]).trim();
  } catch {
    const shallow =
      git(cwd, ["rev-parse", "--is-shallow-repository"]).trim() === "true";

    throw new Error(
      shallow
        ? `Git found no commit that the base ref ${base} and the head ref ${head} share in this shallow clone. Fetch the full history, for example with fetch-depth: 0, and capture again.`
        : `The base ref ${base} and the head ref ${head} share no commit, so capture cannot tell what the pull request changed.`,
    );
  }
}

export function captureRepository(
  options: CaptureOptions,
  limits: Readonly<CaptureLimits> = CAPTURE_LIMITS,
): CaptureArtifact {
  checkRefName("base", options.baseRef, limits.text);
  checkRefName("head", options.headRef, limits.text);
  git(options.cwd, ["rev-parse", "--verify", `${options.baseRef}^{commit}`]);
  git(options.cwd, ["rev-parse", "--verify", `${options.headRef}^{commit}`]);

  const refs = {
    ...options,
    baseRef: forkPoint(options.cwd, options.baseRef, options.headRef),
  };

  const range = `${refs.baseRef}...${options.headRef}`;
  const objects = changedObjects(options.cwd, range, limits.listingBytes);

  const cut = (patch: string) =>
    `${patch.slice(0, PATCH_CHARACTERS)}\n[diff truncated]`;

  const cappedPatch = objects.read(
    () => {
      const patch = gitPrefix(
        options.cwd,
        ["diff", "--unified=20", range, "--"],
        PATCH_READ_BYTES,
      ).text;

      return patch.length > PATCH_CHARACTERS ? cut(patch) : patch;
    },
    // What Git wrote before the missing object stopped it.
    // SAFETY: gitPrefix throws execFileSync errors with optional buffered stdout.
    (error) => cut(String((error as { stdout?: Buffer }).stdout ?? "")),
  );

  const baseFiles = refFiles(options.cwd, refs.baseRef, limits);
  const headFiles = refFiles(options.cwd, options.headRef, limits);
  const baseRead = configAtRef(baseFiles, limits);
  const headRead = configAtRef(headFiles, limits);
  const baseConfig = baseRead.config;
  const headConfig = headRead.config;

  const base = testsAtRef(
    options.cwd,
    baseFiles,
    baseConfig,
    limits,
    headConfig,
  );

  const head = testsAtRef(options.cwd, headFiles, headConfig, limits);
  // Head only: stated-versus-proven is a question about the head state, so
  // the base spec is never needed and never read.
  const spec = specsAtRef(options.cwd, headFiles, limits);
  const changed = changedFiles(options.cwd, range, limits, headConfig, objects);
  const entries = changed.entries;

  const { isE2EFile, unread, notes } = e2eFileRule(
    {
      files: baseFiles,
      config: baseConfig,
      readAsTest: base.readAsTest,
      isSupport: base.isSupport,
      isScriptSupport: base.isScriptSupport,
    },
    {
      files: headFiles,
      config: headConfig,
      readAsTest: head.readAsTest,
      isSupport: head.isSupport,
      isScriptSupport: head.isScriptSupport,
    },
    entries,
    limits.sourceReads,
  );

  const baseCatalogue = catalogueAtRef(baseFiles, limits);
  const headCatalogue = catalogueAtRef(headFiles, limits);

  const prBodyOver = overCap(options.prBody.length, limits.prBody, true);

  // The lists are built before any is cut, so a changed file named like a
  // test that yields no tests joins the unparsed list before its cap.
  const productionPaths = pathChanges(entries, (path) =>
    isProductionCode(headConfig, isE2EFile, path),
  );

  const ignored = new Set(base.newlyIgnored.map(({ path }) => path));
  const shown = entries.filter((entry) => !ignored.has(entry.from));
  const tests = parseTestChanges(base, head, headConfig, isE2EFile, shown);
  tests.changes = withFileMoves(tests.changes, changed.moveEntries, () =>
    listing(
      options.cwd,
      ["diff", "--raw", "--no-abbrev", "--find-renames=100%", "-z", range],
      limits.listingBytes,
    ),
  );
  const baseUnparsed = firstOf(base.unparsed, limits.refEntries);

  const headUnparsed = firstOf(
    unparsedAtHead(head.unparsed, tests),
    limits.refEntries,
  );

  // In the order capture meets each cap (.agents/ARCHITECTURE.md, "The
  // capture caps"): listings and reads, then what extraction found.
  const overCaps: OverCap[] = [
    ...listCap("changedFiles", changed.overCap),
    ...fieldCap("changedFiles", "path", changed.longPaths),
    ...testFileCaps("base", base),
    ...testFileCaps("head", head),
    ...specFileCaps(spec),
    ...helperCaps("base", base),
    ...helperCaps("head", head),
    ...testCaps("base", base),
    ...testCaps("head", head),
    ...listCap("baseUnparsed", baseUnparsed.over),
    ...listCap("headUnparsed", headUnparsed.over),
    ...listCap("headCdcScenarios", head.cdcCut),
    ...listCap("baseCatalogue", baseCatalogue.over),
    ...listCap("headCatalogue", headCatalogue.over),
    ...specCaps(spec),
    ...listCap("prBody", prBodyOver),
  ];

  const codeChanges = markCommentOnly(
    withinCap(productionPaths, "codeChanges", limits.codeChanges, overCaps),
    unread || productionPaths.length > limits.sourceReads ? [] : entries,
    baseFiles.read,
    headFiles.read,
  );

  const removedLiterals =
    !unread &&
    productionPaths.length <= limits.codeChanges &&
    codeChanges.length <= limits.sourceReads
      ? collectRemovedLiterals(
          codeChanges,
          {
            productionPaths: () =>
              productionLiteralPaths(
                headFiles.tracked(),
                limits.sourceReads,
                // Script helpers that hold checks are test code, not product text.
                (path) =>
                  isProductionCode(headConfig, head.isScriptSupport, path),
              ),
            base: baseFiles.read,
            head: headFiles.read,
            readHead: headFiles.readAll,
            patch: (path) => literalPatch(options.cwd, range, path),
          },
          head.tests,
        )
      : [];

  const allTestChanges = scriptSourceChanges(
    tests.changes,
    [...base.tests, ...head.tests],
    entries,
    {
      base: baseFiles.read,
      head: headFiles.read,
      // The two-dot script diff equals the PR diff because refs.baseRef is the merge base.
      diff: (path, previousPath) => scriptDiff(refs, path, previousPath),
    },
  );

  const fileFields = changedFileFields(
    { ...changed, testChanges: allTestChanges, unread: headUnparsed.entries },
    { config: headConfig, baseConfig, isE2EFile },
    limits,
    overCaps,
  );

  const testChanges = withinCap(
    allTestChanges,
    "testChanges",
    limits.testChanges,
    overCaps,
  );

  // The source rule is asked while the lists above are built, so what it
  // could not read comes last (.agents/ARCHITECTURE.md, "What capture
  // cannot read whole").
  const sourceBytes = [notes.head.tooLarge(), notes.base.tooLarge()].reduce<
    TooLarge | undefined
  >(
    (all, one) =>
      !one
        ? all
        : !all
          ? one
          : {
              ...(one.found > all.found ? one : all),
              dropped: all.dropped + one.dropped,
            },
    undefined,
  );

  overCaps.push(
    ...fieldCap("changedFiles", "bytes", shortPath(sourceBytes, limits)),
  );

  // Base before head; at each ref config, catalogue, test files, spec files,
  // modules, changed source files, then changed files with a missing object.
  const refused: Refusal[] = [
    ...atRef("base", baseRead.refused),
    ...atRef("base", baseCatalogue.refused),
    ...atRef("base", unreadRefusal("test", base.testUnread, limits)),
    ...atRef("base", unreadRefusal("module", base.helperUnread, limits)),
    ...atRef("base", unreadRefusal("source", notes.base.unreadable(), limits)),
    ...atRef("base", unreadRefusal("change", objects.missing()?.base, limits)),
    ...atRef("head", headRead.refused),
    ...atRef("head", headCatalogue.refused),
    ...atRef("head", unreadRefusal("test", head.testUnread, limits)),
    ...atRef("head", unreadRefusal("spec", spec.specUnread, limits)),
    ...atRef("head", unreadRefusal("module", head.helperUnread, limits)),
    ...atRef("head", unreadRefusal("source", notes.head.unreadable(), limits)),
    ...atRef("head", unreadRefusal("change", objects.missing()?.head, limits)),
  ];

  return {
    schemaVersion: 1,
    base: {
      ref: options.baseRef,
      tests: base.tests,
      unparsed: baseUnparsed.entries,
      catalogue: baseCatalogue.entries,
      ...(base.newlyIgnored.length ? { newlyIgnored: base.newlyIgnored } : {}),
      ...reachField(baseConfig),
    },
    head: {
      ...(headConfig.scripts.length
        ? { scriptsConfigured: true as const }
        : {}),
      ref: options.headRef,
      tests: withLiteralLocations(head.tests, removedLiterals),
      unparsed: headUnparsed.entries,
      catalogue: headCatalogue.entries,
      ...specFields(spec),
      ...reachField(headConfig),
      ...cdcField(head.cdc),
    },
    testChanges,
    prBody: prBodyOver ? "" : options.prBody,
    diffs: cappedPatch ? [{ path: "repository.diff", patch: cappedPatch }] : [],
    ...(codeChanges.length ? { codeChanges } : {}),
    ...(removedLiterals.length ? { removedLiterals } : {}),
    ...fileFields,
    ...changedEvidenceFields(
      entries,
      { ...base, problem: baseFiles.problem, catalogue: baseCatalogue.entries },
      { ...head, problem: headFiles.problem, catalogue: headCatalogue.entries },
      {
        baseConfig,
        headConfig,
        isE2EFile,
        unread: [...tests.noTestFiles, ...spec.unread],
      },
    ),
    ...(unread ? { unreadSources: unread } : {}),
    // Only a cap other than the default travels, so the default output stays
    // the same.
    ...(unread && limits.sourceReads !== CAPTURE_LIMITS.sourceReads
      ? { unreadSourcesCap: limits.sourceReads }
      : {}),
    ...(overCaps.length ? { overCaps } : {}),
    ...(refused.length ? { refused } : {}),
  };
}
