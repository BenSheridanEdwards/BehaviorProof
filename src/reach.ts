import type { ReachMap } from "./artifact.js";
import { statement } from "./english.js";
import type {
  CaptureArtifact,
  CatalogueEntry,
  CodeBehaviour,
  CodeReport,
  ReachEntry,
  TestChange,
} from "./types.js";

// The reach stage (.agents/ARCHITECTURE.md, item 7). It answers one question:
// which accepted behaviours does this changed production path reach? This is
// the one resolver; a later blast-radius source can replace it without
// changing the record. A path reaches the union of the keys of every prefix
// it starts with. Prefixes are plain string prefixes, as `ignore` is.
export function resolveReach(path: string, map: ReachMap): string[] {
  const keys = new Set<string>();

  for (const [prefix, prefixKeys] of Object.entries(map))
    if (path.startsWith(prefix)) for (const key of prefixKeys) keys.add(key);

  return [...keys].sort();
}

const sameKeys = (a: string[], b: string[]) =>
  JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

function mapChange(base: ReachMap, head: ReachMap): CodeReport["mapChange"] {
  const prefixes = [
    ...new Set([...Object.keys(base), ...Object.keys(head)]),
  ].sort();

  const added: ReachEntry[] = [];
  const removed: ReachEntry[] = [];
  const changed: (ReachEntry & { previousKeys: string[] })[] = [];

  for (const prefix of prefixes) {
    const before = base[prefix];
    const after = head[prefix];

    if (!before && after) added.push({ prefix, keys: after });
    else if (before && !after) removed.push({ prefix, keys: before });
    else if (before && after && !sameKeys(before, after))
      changed.push({ prefix, keys: after, previousKeys: before });
  }

  return added.length || removed.length || changed.length
    ? { added, removed, changed }
    : undefined;
}

export type ReachResult = {
  code?: CodeReport;
  // For each captured test change, in order: the changed production paths
  // that reach its behaviour, when there are any.
  codeChanged: (string[] | undefined)[];
};

function reachState(map: ReachMap) {
  return { reachUnknown: Object.keys(map).length === 0 };
}

// Assets stay in report.json and still reach mapped behaviours.
function isAsset(path: string): boolean {
  return (
    /\.(png|jpg|jpeg|gif|webp|avif|bmp|ico|tif|tiff|woff|woff2|ttf|otf|eot|mp3|mp4|webm|wav|ogg|mov|pdf|zip|gz|tgz)$/i.test(
      path,
    ) ||
    /(^|\/)(__snapshots__|[^/]*-snapshots)\//.test(path) ||
    (/(^|\/)evidence\//.test(path) && !/\.[cm]?[jt]sx?$/i.test(path))
  );
}

// Places each accepted behaviour by the core grid's two questions: did its
// test change, and did code under it change. Policy calls this after every
// gate decision and copies the result into the report; no gate reads it.

type ScriptReachTest = NonNullable<
  CodeReport["scriptReach"]
>[number]["tests"][number];

// How each head script test may reach production code. An unchanged test
// keeps its reached modules, as before. A test this PR adds or changes counts
// only through the files it imports, since a path it merely names is no
// evidence (#615). A capture from an older build has no imported modules, so
// such a test reaches nothing, as it did then.
function scriptReachers(
  capture: CaptureArtifact,
): { test: ScriptReachTest; modules: string[] }[] {
  const changed = new Set(
    capture.testChanges.flatMap((change) =>
      [change.testId, change.previousTestId].filter((id) => id !== undefined),
    ),
  );

  const status = new Map(
    capture.testChanges.flatMap((change) =>
      change.testId === undefined ? [] : [[change.testId, change.status]],
    ),
  );

  const before = new Set(capture.base.tests.map((fact) => fact.id));

  return capture.head.tests.flatMap((fact) => {
    if (fact.kind !== "script") return [];
    const test = { path: fact.path, line: fact.line, title: fact.title };

    if (!changed.has(fact.id))
      return before.has(fact.id)
        ? [{ test, modules: fact.productionModules ?? [] }]
        : [];
    const change = status.get(fact.id);

    if (change === undefined || change === "deleted") return [];

    return [
      {
        test: {
          ...test,
          change: change === "added" ? "added" : "changed",
        },
        modules: fact.importedModules ?? [],
      },
    ];
  });
}

function scriptReach(
  capture: CaptureArtifact,
): NonNullable<CodeReport["scriptReach"]> {
  if (Object.keys(capture.head.reach ?? {}).length) return [];

  // Tests this PR adds or changes come first, so the five named always
  // include them.
  const reachers = scriptReachers(capture).sort(
    (a, b) => Number(!a.test.change) - Number(!b.test.change),
  );

  return (capture.codeChanges ?? []).flatMap((change) => {
    const tests: ScriptReachTest[] = reachers
      .filter(({ modules }) => modules.includes(change.path))
      .map(({ test }) => test);

    return tests.length ? [{ path: change.path, tests }] : [];
  });
}

function scriptReachFields(
  imports: NonNullable<CodeReport["scriptReach"]>,
  capture: CaptureArtifact,
) {
  return imports.length
    ? { scriptReach: imports, changes: capture.codeChanges! }
    : {};
}

// Changed paths no accepted behaviour reaches. Assets, files a script test
// reaches and comment-only files each have their own line instead.
function unmappedPaths(
  reach: { path: string; keys: string[] }[],
  importedPaths: Set<string>,
  commentOnly: string[],
): string[] {
  return reach.flatMap((entry) =>
    entry.keys.length === 0 &&
    !isAsset(entry.path) &&
    !importedPaths.has(entry.path) &&
    !commentOnly.includes(entry.path)
      ? [entry.path]
      : [],
  );
}

function commentOnlyField(commentOnly: string[]) {
  return commentOnly.length ? { commentOnly } : {};
}

// The changed paths capture found only comments or whitespace in.
function commentOnlyPaths(capture: CaptureArtifact): string[] {
  return (capture.codeChanges ?? []).flatMap((change) =>
    change.commentOnly ? [change.path] : [],
  );
}

export function placeReach(capture: CaptureArtifact): ReachResult {
  const commentOnly = commentOnlyPaths(capture);

  const imports = scriptReach(capture);
  const importFields = scriptReachFields(imports, capture);
  const importedPaths = new Set(imports.map((entry) => entry.path));
  const headMap = capture.head.reach ?? {};
  const baseMap = capture.base.reach ?? {};
  const headCatalogue = capture.head.catalogue ?? [];
  const baseCatalogue = capture.base.catalogue ?? [];
  const known = new Set(headCatalogue.map((entry) => entry.key));

  // Rename details are display-only; report.json keeps its path/status shape.
  const changes = (capture.codeChanges ?? []).map(({ path, status }) => ({
    path,
    status,
  }));

  const reach = changes.map((change) => ({
    path: change.path,
    keys: resolveReach(change.path, headMap).filter((key) => known.has(key)),
  }));

  const pathsReaching = (keys: Set<string>) =>
    reach
      .filter((entry) => entry.keys.some((key) => keys.has(key)))
      .map((entry) => entry.path);

  // A behaviour's tests are the IDs its head and base entries name, so a
  // retitled test (new ID, previous ID in the base entry) still counts.
  const keysByTestId = new Map<string, Set<string>>();

  for (const entry of [...headCatalogue, ...baseCatalogue])
    for (const id of entry.testIds)
      keysByTestId.set(id, (keysByTestId.get(id) ?? new Set()).add(entry.key));

  const keysTouchedBy = (change: TestChange) =>
    new Set(
      [change.testId, change.previousTestId].flatMap((id) =>
        id === undefined ? [] : [...(keysByTestId.get(id) ?? [])],
      ),
    );

  const testChanged = new Set(
    capture.testChanges.flatMap((change) => [...keysTouchedBy(change)]),
  );

  const headTests = new Map(capture.head.tests.map((fact) => [fact.id, fact]));

  const behaviours: CodeBehaviour[] = headCatalogue
    .filter((entry) => !testChanged.has(entry.key))
    .map((entry: CatalogueEntry) => ({
      entry,
      paths: pathsReaching(new Set([entry.key])),
    }))
    .filter(({ paths }) => paths.length > 0)
    .map(({ entry, paths }) => ({
      key: entry.key,
      feature: entry.feature,
      statement: statement(entry.given, entry.when, entry.then),
      paths,
      tests: entry.testIds.flatMap((id) => {
        const fact = headTests.get(id);

        return fact
          ? [{ path: fact.path, line: fact.line, title: fact.title }]
          : [];
      }),
    }));

  const unknown = new Map<string, string[]>();

  for (const [prefix, keys] of Object.entries(headMap))
    for (const key of keys)
      if (!known.has(key))
        unknown.set(key, [...(unknown.get(key) ?? []), prefix]);

  // Only an intent change carries the code line; new and deleted tests stay
  // in their own sections.
  const codeChanged = capture.testChanges.map((change) => {
    if (change.status !== "modified" && change.status !== "renamed")
      return undefined;
    const paths = pathsReaching(keysTouchedBy(change));

    return paths.length ? paths : undefined;
  });

  const changeToMap = mapChange(baseMap, headMap);

  if (!changes.length && !changeToMap) return { codeChanged };

  return {
    code: {
      changes,
      reach,
      unmapped: unmappedPaths(reach, importedPaths, commentOnly),
      ...reachState(headMap),
      ...commentOnlyField(commentOnly),
      behaviours,
      ...importFields,
      unknownKeys: [...unknown.entries()]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, prefixes]) => ({ key, prefixes: prefixes.sort() })),
      ...(changeToMap ? { mapChange: changeToMap } : {}),
    },
    codeChanged,
  };
}
