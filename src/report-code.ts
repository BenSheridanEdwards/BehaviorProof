import { codeKind, otherCodeLine } from "./code-kinds.js";
import {
  coverageRanges,
  type CoverageOutput,
  type CoverageView,
  type CoverageBehaviour,
  type CoverageLines,
  type CoverageOmission,
  type LineRange,
} from "./coverage.js";
import { count } from "./english.js";
import { REACH_SETUP_SENTENCE } from "./markdown.js";
import { scriptReachLines } from "./script-record.js";
import {
  emphasise,
  FILE_LIMIT,
  fileList,
  inlineCode,
  markdownText,
} from "./markdown.js";
import type {
  CapturedPathChange,
  CodeBehaviour,
  CodeReport,
  PathChange,
} from "./types.js";

const tableSafeCode = (value: string) =>
  inlineCode(value).replaceAll("|", "\\|");

export function unmappedSegment(
  code: CodeReport | undefined,
  coverage?: CoverageView,
): string {
  const total = code?.unmapped.length ?? 0;

  if (!total) return "";

  // Saved report JSON keeps its archived record (ADR 0018). New reports
  // always carry reachUnknown, including reports built from older captures.
  if (code?.reachUnknown === undefined) return reachesNothing(total);

  const app = code.unmapped.filter((path) => codeKind(path) === "app").length;

  if (code.reachUnknown)
    return `${count(app || total, app ? "app file" : "other file")} changed`;

  // #608: a file coverage linked to a test reaches that test's behaviour,
  // so only the files nothing links are counted.
  const linked = coverageLinked(coverage);

  return filesWithoutKnownBehaviours(
    code.unmapped.filter((path) => !linked.has(path)).length,
  );
}

// The archived words for a saved report.json without reachUnknown.
const reachesNothing = (total: number) =>
  `${total} ${total === 1 ? "file reaches" : "files reach"} no known behaviour`;

const filesWithoutKnownBehaviours = (total: number) =>
  total ? `${count(total, "changed file")} with no known behaviour` : "";

// The changed files coverage ties to a named test. A file whose other
// changed lines fall back to the reach map is still linked by that test.
function coverageLinked(coverage: CoverageView | undefined): Set<string> {
  if (!coverage?.output.read) return new Set();

  return new Set(
    coverage.output.paths
      .filter((path) => path.runBy.length > 0)
      .map(({ path }) => path),
  );
}

// The changed files a complete recording accounts for: a named test runs or
// no test runs each changed executable line on them. Nothing is
// left to link for such a file, so no setup or "other behaviours" line
// names it. An incomplete recording accounts for nothing.
function accountedFor(coverage: CoverageView | undefined): Set<string> {
  if (!coverage?.output.read || !coverage.output.complete) return new Set();

  return new Set(
    coverage.output.paths
      .filter((path) => !path.reachFallback)
      .map(({ path }) => path),
  );
}

function groupedAppFiles(
  paths: string[],
  changes: CapturedPathChange[],
): string {
  const folders = paths.map((path) => path.split("/").slice(0, -1));
  const root = [...folders[0]!];

  while (
    root.length &&
    !folders.every((parts) => root.every((part, i) => parts[i] === part))
  )
    root.pop();

  const groups = new Map<string, string[]>();

  for (const path of [...paths].sort()) {
    const folder =
      path.split("/").slice(root.length, -1).slice(0, 2).join("/") ||
      root.join("/") ||
      ".";

    groups.set(folder, [...(groups.get(folder) ?? []), path]);
  }

  const statuses = new Map(
    changes.map((change) => [change.path, change.status]),
  );

  const lines = [...groups].slice(0, 8).map(([folder, files]) => {
    const added = files.filter((file) => statuses.get(file) === "added").length;

    const deleted = files.filter(
      (file) => statuses.get(file) === "deleted",
    ).length;

    return `  - \`${inlineCode(folder)}\`: ${added} new · ${files.length - added - deleted} changed · ${deleted} deleted`;
  });

  if (groups.size > 8)
    lines.push(`  - …and ${groups.size - 8} more folders in \`report.json\``);

  for (const path of [...paths].sort()) {
    if (statuses.get(path) === "deleted")
      lines.push(`  - Deleted: ${fileList([path], changes, "moves")}`);
  }

  return lines.join("\n");
}

// Why a recording is incomplete, in plain words, where the recording says.
const OMISSION_WORDS: Partial<Record<CoverageOmission, string>> = {
  "browser-incomplete":
    "a test's browser page could not be recorded to the end of the test",
  "execution-missing":
    "part of the test run ended before its recording was written",
  "server-unavailable": "the recorder could not reach the app's server",
  "tests-cap": "the run was too big to record in full",
  "files-cap": "the run was too big to record in full",
  "lines-cap": "the run was too big to record in full",
  "byte-budget": "the run was too big to record in full",
  "no-source-map":
    "some recorded code could not be traced back to the files in this commit",
  "not-classified":
    "some recorded code could not be traced back to the files in this commit",
  "not-in-head":
    "some recorded code could not be traced back to the files in this commit",
};

// Reasons a second run can clear. The caps and the code that cannot be
// traced back to this commit give the same recording every time.
const RERUN_CLEARS = new Set<CoverageOmission>([
  "browser-incomplete",
  "execution-missing",
  "server-unavailable",
]);

/**
 * Said in place of the advice to link app code when a recording exists but
 * is incomplete: that advice is for a repository with no recording at all.
 * `where` names the files it is about, such as " in these files".
 */
export function incompleteRecordingSentence(
  omitted: readonly CoverageOmission[],
  where: string,
): string {
  const words = [
    ...new Set(omitted.flatMap((reason) => OMISSION_WORDS[reason] ?? [])),
  ];

  const why = words.length ? ` because ${words.join(", and ")}` : "";

  const rerun = omitted.every((reason) => RERUN_CLEARS.has(reason))
    ? " Run the Playwright tests again to record them all."
    : "";

  return `The recording of the test run is incomplete${why}. BehaviorProof can't say which tests run the changed lines${where}.${rerun}`;
}

// The line that heads the files no evidence links to a test. The full record
// lists them under it; the short record names them in the sentence.
export function setupSentence(
  coverage: CoverageView | undefined,
  where = " in these files",
): string {
  return coverage?.output.read && !coverage.output.complete
    ? incompleteRecordingSentence(coverage.omitted ?? [], where)
    : REACH_SETUP_SENTENCE;
}

export function pathsNeedingSetup(
  code: CodeReport,
  coverage?: CoverageView,
): string[] {
  if (code.reachUnknown === undefined) return [];

  // A complete recording that accounts for every changed line answers the
  // question: a test runs them, or, with a reach map configured, no test
  // does and main's line says so. Only no reach map leaves a file to link.
  const covered = new Set([
    ...(coverage?.output.paths ?? [])
      .filter(
        (path) =>
          !path.reachFallback &&
          (path.runBy.length > 0 || code.reachUnknown === false),
      )
      .map(({ path }) => path),
    ...accountedFor(coverage),
  ]);

  // Older captures may store workflow edits as production paths.
  return code.unmapped.filter(
    (path) =>
      !path.startsWith(".github/") &&
      codeKind(path) === "app" &&
      !covered.has(path),
  );
}

function unmappedLine(
  code: CodeReport,
  changes: CapturedPathChange[],
  setup: string[],
  coverage?: CoverageView,
): string {
  const setupPaths = new Set(setup);

  const accounted = code.reachUnknown ? accountedFor(coverage) : new Set();

  const remaining = code.unmapped.filter(
    (path) => !setupPaths.has(path) && !accounted.has(path),
  );

  const existing = remaining.length
    ? existingUnmappedLine(
        remaining,
        code.reachUnknown,
        changes,
        coverageLinked(coverage),
      )
    : "";

  if (!setup.length) return existing;

  const files = code.reachUnknown
    ? groupedAppFiles(setup, changes)
    : `  - ${fileList(setup, changes)}`;

  const explanation = `- ${setupSentence(coverage)}\n${files}`;

  const lines = code.reachUnknown
    ? [explanation, existing]
    : [existing, explanation];

  return lines.filter(Boolean).join("\n");
}

// Files outside the setup group (pathsNeedingSetup): coverage accounts for
// every changed line, or the file is not app code. The setup sentence and its
// link appear once, only for that group. Each sentence here stays true when
// the record also shows a test running some or all of a file's changed lines.
function existingUnmappedLine(
  paths: string[],
  reachUnknown: CodeReport["reachUnknown"],
  changes: CapturedPathChange[],
  linked: Set<string>,
): string {
  const [ran, rest] = [
    paths.filter((path) => linked.has(path)),
    paths.filter((path) => !linked.has(path)),
  ];

  if (reachUnknown) {
    const app = (list: string[]) =>
      list.filter((path) => codeKind(path) === "app");

    return [
      ...(app(ran).length
        ? [
            `- Coverage names a test that runs changed lines in ${these(app(ran))}. No links between app code and behaviours are configured, so BehaviorProof can't tell which other behaviours ${app(ran).length === 1 ? "it reaches" : "they reach"}:\n${groupedAppFiles(app(ran), changes)}`,
          ]
        : []),
      ...(app(rest).length
        ? [
            `- No links between app code and behaviours are configured, so BehaviorProof can't tell which behaviours ${app(rest).length === 1 ? "this file reaches" : "these files reach"}:\n${groupedAppFiles(app(rest), changes)}`,
          ]
        : []),
      ...otherCodeLine(paths),
    ].join("\n");
  }

  // A saved report.json keeps its archived line (ADR 0018).
  if (reachUnknown === undefined)
    return `- ${paths.length === 1 ? "1 file reaches" : `${paths.length} files reach`} no known behaviour: ${fileList(paths, changes)}`;

  // The configured links name no accepted behaviour for these files.
  // Coverage may still show a test runs them.
  return [
    ...(ran.length
      ? [
          `- BehaviorProof's settings link no accepted behaviour to ${these(ran)}, though coverage names a test that runs changed lines in ${ran.length === 1 ? "it" : "them"}: ${fileList(ran, changes)}`,
        ]
      : []),
    ...(rest.length
      ? [
          `- BehaviorProof's settings link no accepted behaviour to ${these(rest)}: ${fileList(rest, changes)}`,
        ]
      : []),
  ].join("\n");
}

const these = (paths: string[]) =>
  paths.length === 1 ? "this file" : "these files";

// Changed production files where only comments or whitespace changed.
function commentOnlySet(
  code: CodeReport | undefined,
  changes: CapturedPathChange[],
): Set<string> {
  return new Set([
    ...(code?.commentOnly ?? []),
    ...changes.flatMap((change) => (change.commentOnly ? [change.path] : [])),
  ]);
}

// The comment-only files to name. A file a script test reaches names its own
// state on the script line instead.
function commentOnlyPaths(
  code: CodeReport | undefined,
  changes: CapturedPathChange[],
): string[] {
  const scripts = new Set((code?.scriptReach ?? []).map(({ path }) => path));

  return [...commentOnlySet(code, changes)]
    .filter((path) => !scripts.has(path))
    .sort();
}

/** The summary line's comment-only segment, or "" when there is none. */
export function commentOnlySegment(code: CodeReport | undefined): string {
  const paths = commentOnlyPaths(code, []);

  // Each path is named by the kind the record gives it elsewhere.
  const parts = (
    [
      ["app", "app file"],
      ["unit-test", "unit-test file"],
      ["build", "build file"],
      ["script", "script"],
    ] as const
  ).flatMap(([kind, noun]) => {
    const total = paths.filter((path) => codeKind(path) === kind).length;

    return total ? [count(total, noun)] : [];
  });

  return parts.length
    ? `only comments or whitespace changed in ${parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0]}`
    : "";
}

// Names each comment-only file once. These files are never unmapped, so no
// reach line names them. The record says only comments changed in production
// code only when that holds for every changed file; beside a real edit, each
// file is labelled on its own.
function commentOnlyNote(
  code: CodeReport,
  changes: CapturedPathChange[],
): string[] {
  const shown = commentOnlyPaths(code, changes);

  if (!shown.length) return [];
  const comments = commentOnlySet(code, changes);

  const everyFile = [...code.changes, ...changes].every(({ path }) =>
    comments.has(path),
  );

  const label = everyFile
    ? "Only comments or whitespace changed in production code"
    : "Comments or whitespace only";

  return [`- ${label}: ${fileList(shown, changes)}`];
}

// The No/Yes row of the core grid: the product moved and the test did not.
function renderUnderChangedCode(
  behaviour: CodeBehaviour,
  codeChanges: CapturedPathChange[],
  coverage?: CoverageBehaviour,
  output?: CoverageOutput,
): string {
  const test = behaviour.tests[0];

  const where = test
    ? `\`${tableSafeCode(`${test.path}:${test.line}`)}\` — "${markdownText(test.title, 140)}"${behaviour.tests.length > 1 ? ` and ${behaviour.tests.length - 1} more` : ""}`
    : "no test recorded";

  const lines = coverage
    ? [
        ...(coverage.runBy.length
          ? [
              `  ${coverage.runBy.length === 1 ? "1 test runs" : `${coverage.runBy.length} tests run`} the lines you changed: ${coverageList(coverageRanges(coverage.runBy))}`,
            ]
          : []),
        ...(coverage.fallback.length
          ? [`  ${fallbackLine(coverage.fallback, output)}`]
          : []),
      ]
    : [
        `  The product moved and the test did not: ${fileList(behaviour.paths, codeChanges, "moves")}`,
      ];

  return `- ${emphasise(behaviour.statement, test?.path)}\n${lines.join("\n")}\n  <sub>${where} · \`${tableSafeCode(behaviour.key)}\`</sub>`;
}

function codeHeading(code: CodeReport, count: string, setup: boolean): string {
  return code.behaviours.length ||
    code.scriptReach?.length ||
    code.reachUnknown === undefined ||
    setup
    ? `\n### 🛠️ Code changed under these behaviours${count}\n\n`
    : "\n**Code changed:**\n\n";
}

// Section 3 of the record's reading order. Its last line names changed
// production code that reaches no known behaviour, so an unknown is shown,
// never hidden. The count is the behaviours listed; unmapped files are
// counted on their own line.
export function renderCodeChanged(
  code: CodeReport | undefined,
  coverage?: CoverageView,
  codeChanges: CapturedPathChange[] = code?.changes ?? [],
): string {
  if (coverage?.output.read)
    return renderCoverageCode(code, coverage, codeChanges);

  const scripts = code?.scriptReach ?? [];

  if (!code) return "";
  const comments = commentOnlyNote(code, codeChanges);

  if (
    !code.behaviours.length &&
    !code.unmapped.length &&
    !scripts.length &&
    !comments.length
  )
    return "";

  const setup = pathsNeedingSetup(code);

  const unmapped = code.unmapped.length
    ? [unmappedLine(code, codeChanges, setup)]
    : [];

  const count = code.behaviours.length ? ` — ${code.behaviours.length}` : "";

  return `${codeHeading(code, count, setup.length > 0)}${[
    ...comments,
    ...code.behaviours.map((item) => renderUnderChangedCode(item, codeChanges)),
    ...scriptReachLines(code, codeChanges),
    ...unmapped,
  ].join("\n")}\n`;
}

export function coverageItems(items: string[]): string {
  const shown = items
    .slice(0, FILE_LIMIT)
    .map((item) => `\`${tableSafeCode(item)}\``);

  if (items.length > FILE_LIMIT)
    shown.push(`…and ${items.length - FILE_LIMIT} more in \`coverage.json\``);

  return shown.join(", ");
}

// Sorted ranges, with touching ranges joined.
function joinRanges(ranges: LineRange[]): LineRange[] {
  const joined: LineRange[] = [];

  for (const [start, end] of [...ranges].sort((a, b) => a[0] - b[0])) {
    const last = joined.at(-1);

    if (last && start <= last[1] + 1) last[1] = Math.max(last[1], end);
    else joined.push([start, end]);
  }

  return joined;
}

// A path keeps its configured links when coverage names no test for some of
// its changes. The line names those changed lines. It names the whole path
// when coverage records nothing for it, as "No line coverage for" does, or
// when it has no head lines, as for a deletion.
export function fallbackLine(
  paths: string[],
  output: CoverageOutput | undefined,
): string {
  const items = paths.flatMap((path) => {
    const entry = output?.paths.find((item) => item.path === path);

    const outcome =
      entry &&
      (entry.runBy.length ||
        entry.unrun.length ||
        entry.setupOnly.length ||
        entry.observedInSetup.length);

    const lines = outcome
      ? [...entry.setupOnly, ...entry.observedInSetup, ...entry.unavailable]
      : [];

    return lines.length
      ? joinRanges(lines).map(
          ([start, end]) => `${path}:${start}${start === end ? "" : `-${end}`}`,
        )
      : [path];
  });

  return `No named test run is recorded for these changes, so the link comes from BehaviorProof's settings: ${coverageItems(items)}`;
}

export function coverageList(files: CoverageLines[]): string {
  return coverageItems(
    files.flatMap((file) =>
      file.lines.map(
        ([start, end]) =>
          `${file.path}:${start}${start === end ? "" : `-${end}`}`,
      ),
    ),
  );
}

function renderCoverageCode(
  code: CodeReport | undefined,
  coverage: CoverageView,
  codeChanges: CapturedPathChange[],
): string {
  const lines = coverage.behaviours.map((behaviour) =>
    renderUnderChangedCode(behaviour, [], behaviour, coverage.output),
  );

  for (const test of coverage.unaccepted.slice(0, FILE_LIMIT))
    lines.push(
      `- "${markdownText(test.title, 140)}" (\`${tableSafeCode(`${test.path}:${test.line}`)}\`) runs the lines you changed but backs no accepted behaviour: ${coverageList(test.files)}`,
    );

  if (coverage.unaccepted.length > FILE_LIMIT)
    lines.push(
      `- …and ${coverage.unaccepted.length - FILE_LIMIT} more tests in \`coverage.json\`.`,
    );

  const outcomes = [
    ["unrun", "No test runs these changed lines"],
    ["setupOnly", "Run only in setup, so no test is named"],
    ["observedInSetup", "Observed in setup; per-test execution is unavailable"],
  ] as const;

  for (const [key, label] of outcomes) {
    const files = coverage.output.paths
      .filter((path) => path[key].length)
      .map((path) => ({ path: path.path, lines: path[key] }));

    if (files.length) lines.push(`- ${label}: ${coverageList(files)}`);
  }

  const unavailable = coverage.output.paths.flatMap((path) => {
    const outcome =
      path.runBy.length ||
      path.unrun.length ||
      path.setupOnly.length ||
      path.observedInSetup.length;

    if (!outcome) return [path.path];

    return path.unavailable.map(
      ([start, end]) =>
        `${path.path}:${start}${start === end ? "" : `-${end}`}`,
    );
  });

  if (unavailable.length)
    lines.push(`- No line coverage for: ${coverageItems(unavailable)}`);

  if (code)
    lines.push(
      ...commentOnlyNote(code, codeChanges),
      ...scriptReachLines(code, codeChanges),
    );

  const unmapped = code?.unmapped.length
    ? unmappedLine(
        code,
        codeChanges,
        pathsNeedingSetup(code, coverage),
        coverage,
      )
    : "";

  // A complete recording can account for every unmapped file, which leaves
  // no line to show.
  if (unmapped) lines.push(unmapped);

  if (!lines.length) return "";

  const count = coverage.behaviours.length
    ? ` — ${coverage.behaviours.length}`
    : "";

  const source = coverage.output.local
    ? "a local recording, not a CI run"
    : "this pull request's own CI run";

  return `\n### 🛠️ Code changed under these behaviours${count}\n\n${lines.join("\n")}\n\nCoverage is advisory and from ${source}. Running a line is not checking it.\n`;
}

export function coverageDetail(coverage: CoverageView): string {
  const evidence = coverage.output;

  if (!evidence.read)
    return `- **Coverage evidence:** not read: ${markdownText(evidence.reason)}. Every changed path keeps the reach map.`;
  const from = evidence.runId === undefined ? "file" : "artifact";

  const run =
    evidence.runId === undefined
      ? ""
      : ` [run ${evidence.runId}, attempt ${evidence.attempt}](${evidence.runUrl}),`;

  const complete = evidence.complete
    ? "The recording is complete."
    : "The recording is incomplete, so no line is called unrun or run only in setup.";

  const origin = evidence.local
    ? `the local recording \`${tableSafeCode(evidence.artifact)}\`,`
    : `the \`${tableSafeCode(evidence.artifact)}\` ${from} from the \`${tableSafeCode(evidence.workflow)}\` workflow,${run}`;

  return `- **Coverage evidence:** ${origin} SHA-256 \`${evidence.artifactSha256.slice(0, 12)}\`. ${complete}`;
}

// Files under `.github/` are not production code, but a workflow or action
// can change how the suite runs, so the record names them on one line.
export function renderGithubChanges(changes: PathChange[] = []): string {
  return changes.length
    ? `\n**Files under \`.github/\` changed:** ${fileList(
        changes.map(({ path }) => path),
        changes,
      )}\n`
    : "";
}

// A change to the reach map is behavioural content: an edit to it could move
// code out of view, so the record names it.
export function renderMapChange(code: CodeReport | undefined): string {
  const change = code?.mapChange;

  if (!change) return "";

  const keys = (list: string[]) =>
    list.map((key) => `\`${tableSafeCode(key)}\``).join(", ");

  const lines = [
    ...change.added.map(
      (entry) =>
        `- \`${tableSafeCode(entry.prefix)}\` → ${keys(entry.keys)} (added)`,
    ),
    ...change.removed.map(
      (entry) =>
        `- \`${tableSafeCode(entry.prefix)}\` → ${keys(entry.keys)} (removed)`,
    ),
    ...change.changed.map(
      (entry) =>
        `- \`${tableSafeCode(entry.prefix)}\` → ${keys(entry.keys)} (was ${keys(entry.previousKeys)})`,
    ),
  ];

  const hidden = Math.max(0, lines.length - FILE_LIMIT);

  return `\n**Links between app code and behaviours changed**\n\n${[
    ...lines.slice(0, FILE_LIMIT),
    ...(hidden ? [`- …and ${hidden} more in \`report.json\`.`] : []),
  ].join("\n")}\n`;
}
