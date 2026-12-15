import { parse } from "./extract-source.js";
import {
  parses,
  moduleSpecifiers,
  testFunctionSpecifiers,
  type ResolvedModule,
  type ExtractOptions,
} from "./extract.js";

export function modulePaths(
  ref: string,
  queries: {
    scripts: boolean;
    bytes: number;
    git: (args: string[]) => string;
    listing: (
      args: string[],
      bytes: number,
    ) => { fields: string[]; complete: boolean };
  },
) {
  const { scripts, bytes } = queries;

  function firstTracked(candidates: string[]): string | undefined {
    const asked = [...new Set(candidates.filter(Boolean))];

    if (!asked.length) return undefined;

    const tracked = new Set(
      queries
        .git([
          "--literal-pathspecs",
          "ls-tree",
          "-z",
          "--full-tree",
          ref,
          "--",
          ...asked,
        ])
        .split("\0")
        .flatMap((line) => {
          const match = /^\S+ (\S+) \S+\t(.*)$/s.exec(line);

          return match && match[1] !== "tree" ? [match[2]!] : [];
        }),
    );

    return candidates.find((candidate) => tracked.has(candidate));
  }

  // One listing also bounds lookups for distinct missing literal paths.
  let tracked: Set<string> | undefined;
  let listingRefused: { path: string; reason: string } | undefined;

  const locate = (candidates: string[]) => {
    if (!scripts) return firstTracked(candidates);

    if (!tracked) {
      const read = queries.listing(
        ["ls-tree", "-r", "-z", "--name-only", "--full-tree", ref],
        bytes,
      );

      tracked = new Set(read.fields);

      if (!read.complete)
        listingRefused = {
          path: ".",
          reason: `module path listing exceeds the ${bytes}-byte cap`,
        };
    }

    return candidates.find((candidate) => tracked!.has(candidate));
  };

  return {
    locate: (base: string) =>
      locate([
        ...MODULE_SUFFIXES.map((suffix) => `${base}${suffix}`),
        base.replace(/\.js$/, ".ts"),
        base.replace(/\.mjs$/, ".mts"),
      ]),
    unreadable: () => listingRefused,
  };
}

const MODULE_SUFFIXES = [
  "",
  ".ts",
  ".tsx",
  ".mts",
  ".js",
  ".mjs",
  ".cjs",
  "/index.ts",
  "/index.js",
];

export const PLAYWRIGHT_LIBRARIES = [
  "@playwright/experimental-ct-react",
  "@playwright/test",
  "playwright",
  "playwright-core",
  "playwright-chromium",
  "playwright-firefox",
  "playwright-webkit",
];

// The shipped recorder re-exports Playwright's test and expect. Capture reads
// it whatever the config lists, so it is never part of a config's scope and
// adding or keeping a config never narrows what capture reads (ADR 0023).
export const RECORDER_IMPORT = "behaviorproof/playwright";

/** The config capture reads: its imports plus the recorder's. */
export function withRecorder<C extends { playwrightImports: string[] }>(
  config: C,
): C {
  return config.playwrightImports.includes(RECORDER_IMPORT)
    ? config
    : {
        ...config,
        playwrightImports: [...config.playwrightImports, RECORDER_IMPORT],
      };
}

export function unconfiguredLibrary(
  path: string,
  source: string,
  imports: string[],
): string | undefined {
  if (!source.includes("playwright") || !parses(path, source)) return undefined;

  return moduleSpecifiers(path, source).find(
    (specifier) =>
      PLAYWRIGHT_LIBRARIES.includes(specifier) && !imports.includes(specifier),
  );
}

// With `resolve`, a source also counts when it takes `test` or `it` from a
// relative module that itself imports a configured specifier: a fixtures
// module. That module is checked without `resolve`, so capture follows
// one import and no further. Relative configured specifiers are dropped for
// that check: they name a file from the spec's directory, and the same string
// in the fixtures module points somewhere else. Only testsAtRef passes
// `resolve`, for candidate test files, which are never production code, so
// following the import cannot hide a production change.
// Dynamic import() counts only with `resolve` too, so it cannot hide a
// production change.
export function isPlaywrightSource(
  source: string | undefined,
  playwrightImports: string[],
  path: string,
  resolve?: (specifier: string) => ResolvedModule | undefined,
): boolean {
  if (!source) return false;

  return (
    moduleSpecifiers(path, source, { dynamic: resolve !== undefined }).some(
      (specifier) => playwrightImports.includes(specifier),
    ) ||
    (resolve !== undefined &&
      testFunctionSpecifiers(path, source).some((specifier) => {
        const module = resolve(specifier);

        return (
          module !== undefined &&
          isPlaywrightSource(
            module.source,
            playwrightImports.filter((imported) => !imported.startsWith(".")),
            module.path,
          )
        );
      }))
  );
}

export function candidateSource(
  path: string,
  source: string,
  imports: string[],
  resolve: ExtractOptions["resolve"],
): boolean {
  return (
    isPlaywrightSource(source, imports, path, resolve) ||
    (imports.some((imported) => source.includes(imported)) &&
      !parses(path, source))
  );
}

// Each ref owns this object; parse lazily and share its tree across scripts.
export function cachedModule(path: string, source: string): ResolvedModule {
  let parsed: ReturnType<typeof parse> | undefined;

  return {
    path,
    source,
    get parsed() {
      return (parsed ??= parse(path, source));
    },
  };
}
