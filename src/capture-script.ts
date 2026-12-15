import { focusedRanges, readStaticTests } from "./capture-static.js";
import { extractTests, type ExtractOptions } from "./extract.js";
import { readScriptTest } from "./script-tests.js";
import { z } from "zod";
import type { IgnoredPath, TestFact, TestChange } from "./types.js";
import type { BehaviorProofConfig } from "./artifact.js";
import { isScriptTestPath } from "./script-tests.js";
import {
  markCommentOnly,
  scriptMoveOnly,
  type NameStatusEntry,
} from "./capture-paths.js";

export function scriptSourceChanges(
  changes: TestChange[],
  tests: TestFact[],
  entries: NameStatusEntry[],
  sources: {
    base: (path: string) => string | undefined;
    head: (path: string) => string | undefined;
    diff: (path: string, previousPath?: string) => string;
  },
): TestChange[] {
  const scripts = new Set(
    tests.flatMap((fact) => (fact.kind === "script" ? [fact.path] : [])),
  );

  const modified = new Set(
    entries.flatMap((entry) => (entry.code === "M" ? [entry.to] : [])),
  );

  return changes.map((change) => {
    if (change.status === "renamed" && change.previousPath) {
      const from = change.previousPath;

      if (!scripts.has(change.path) && !scripts.has(from)) return change;
      const before = sources.base(from);

      // A pure move has the same text, so only a real edit reads as code.
      if (before === undefined || before === sources.head(change.path))
        return change;

      return scriptMoveOnly(
        { path: from, source: before },
        { path: change.path, source: sources.head(change.path) ?? "" },
      )
        ? change
        : {
            ...change,
            scriptCodeChanged: true,
            scriptDiff: sources.diff(change.path, from),
          };
    }

    if (
      change.status !== "modified" ||
      !scripts.has(change.path) ||
      !modified.has(change.path)
    )
      return change;

    const comments = markCommentOnly(
      [change],
      entries,
      sources.base,
      sources.head,
    )[0]?.commentOnly;

    return comments
      ? change
      : {
          ...change,
          scriptCodeChanged: true,
          scriptDiff: sources.diff(change.path),
        };
  });
}

export function scriptAdapter(
  path: string,
  playwright: boolean,
  config: BehaviorProofConfig,
  head: BehaviorProofConfig,
) {
  const selected = isScriptTestPath(path, head.scripts);

  const leftScriptScope =
    !playwright && !selected && isScriptTestPath(path, config.scripts);

  return {
    script: !playwright && (selected || leftScriptScope),
    leftScriptScope,
  };
}

export function scriptFactChanges(
  baseTests: TestFact[],
  headTests: TestFact[],
  changedPaths: Set<string>,
): TestChange[] {
  const changes: TestChange[] = [];

  const beforeScripts = scriptFacts(baseTests);
  const afterScripts = scriptFacts(headTests);

  for (const [id, before] of beforeScripts) {
    if (changedPaths.has(before.path)) continue;
    const after = afterScripts.get(id);

    if (after && comparedFacts(before) === comparedFacts(after)) continue;
    changes.push(
      after
        ? {
            path: after.path,
            status: "modified",
            testId: id,
            previousTestId: id,
            title: after.title,
            previousTitle: before.title,
          }
        : {
            path: before.path,
            status: "deleted",
            testId: id,
            title: before.title,
          },
    );
  }

  for (const [id, after] of afterScripts)
    if (!changedPaths.has(after.path) && !beforeScripts.has(id))
      changes.push({
        path: after.path,
        status: "added",
        testId: id,
        title: after.title,
      });

  return changes;
}

function comparedFacts(fact: TestFact): string {
  const { sourceHash, productionModules, importedModules, ...compared } = fact;
  void sourceHash;
  void productionModules;
  void importedModules;

  return JSON.stringify({
    ...compared,
    ...(fact.outcomeChecks
      ? {
          outcomeChecks: fact.outcomeChecks.map(({ name, condition }) => ({
            name,
            condition,
          })),
        }
      : {}),
  });
}

function scriptFacts(tests: TestFact[]): Map<string, TestFact> {
  const found = new Map<string, TestFact>();

  for (const test of tests)
    if (test.kind === "script") found.set(test.id, test);

  return found;
}

const packageFields = z.record(z.string(), z.unknown());
const scriptCommands = z.record(z.string(), z.string());

// A package launcher can preload a sibling before running the selected entry.
export function packageCompanions(
  path: string,
  source: string | undefined,
): string[] {
  if (!source) return [];

  try {
    const fields = packageFields.safeParse(JSON.parse(source));

    if (!fields.success) return [];
    const scripts = scriptCommands.safeParse(fields.data.scripts);

    if (!scripts.success) return [];

    return Object.values(scripts.data).flatMap((command) =>
      preloadArguments(path, command),
    );
  } catch {
    return [];
  }
}

function preloadArguments(path: string, command: string): string[] {
  const args = command
    .split(/\s+/)
    .map((arg) => arg.replace(/^["']|["']$/g, "").replace(/^\.\//, ""));

  if (
    !args.includes(path) ||
    !args.some((arg) => /^(?:bun|node|tsx|ts-node)$/.test(arg))
  )
    return [];

  return args.flatMap((arg, index) =>
    ["--preload", "--require", "--import", "-r"].includes(
      args[index - 1] ?? "",
    ) && /\.[cm]?[jt]s$/.test(arg)
      ? [arg]
      : [],
  );
}

export function readCandidateTest(
  path: string,
  source: string,
  adapter: {
    staticFile: boolean;
    local?: Parameters<typeof readStaticTests>[3];
    script: boolean;
    items: number;
    options: ExtractOptions;
  },
) {
  if (adapter.staticFile)
    return {
      ...readStaticTests(path, source, adapter.items, adapter.local),
      focused: [],
      emptyLoop: undefined,
      plainTests: undefined,
    };

  return {
    ...(adapter.script ? readScriptTest : extractTests)(
      path,
      source,
      adapter.options,
    ),
    focused: adapter.script ? [] : focusedRanges(path, source),
    cdc: [],
    tooManySteps: [],
  };
}

export function hiddenCount(
  hidden: ReturnType<typeof readCandidateTest>,
): number {
  return (
    hidden.facts.length + hidden.unparsed.length + hidden.tooManySteps.length
  );
}

export function scriptDiffArgs(
  refs: { baseRef: string; headRef: string },
  path: string,
  previousPath?: string,
): string[] {
  return [
    "--literal-pathspecs",
    "diff",
    "--no-ext-diff",
    "--no-textconv",
    "--no-color",
    "--src-prefix=a/",
    "--dst-prefix=b/",
    "--unified=3",
    refs.baseRef,
    refs.headRef,
    "--",
    ...(previousPath ? [previousPath] : []),
    path,
  ];
}

export function boundedScriptDiff(patch: {
  text: string;
  complete: boolean;
}): string {
  const lines = patch.text.trimEnd().split("\n");
  const kept = lines.slice(0, 40).join("\n");
  const cut = !patch.complete || lines.length > 40 || kept.length > 5900;

  return (
    kept.slice(0, 5900) + (cut ? "\n[diff truncated; see the file diff]" : "")
  );
}

export function ignoredEntry(
  path: string,
  hidden: Parameters<typeof hiddenCount>[0],
  leftScriptScope: boolean,
): IgnoredPath {
  return {
    path,
    tests: hiddenCount(hidden),
    ...(leftScriptScope ? { scriptScope: true as const } : {}),
  };
}

export function scriptLaunchOptions(
  script: boolean,
  path: string,
  read: (path: string) => string | undefined,
): ExtractOptions {
  return script
    ? { scriptCompanions: packageCompanions(path, read("package.json")) }
    : {};
}
