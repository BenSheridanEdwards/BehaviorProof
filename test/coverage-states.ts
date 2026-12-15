import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseCatalogue } from "../src/artifact.js";
import { captureRepository } from "../src/capture.js";
import { stableTestId } from "../src/extract.js";
import type { CoverageFile } from "../src/coverage.js";
import { cli, harness, removeRunnerTemps } from "./action-harness.js";
import { fixtureCatalogue } from "./fixture-catalogue.js";

export const COVERAGE_STATES = [
  "30-coverage-complete",
  "31-coverage-incomplete",
  "32-coverage-refused",
  "33-coverage-code-only",
] as const;

export type CoverageState = (typeof COVERAGE_STATES)[number];

const root = path.resolve(".");
export const COVERAGE_NAMES = { workflow: "CI", artifact: "fixture-coverage" };

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Coverage proof",
      GIT_AUTHOR_EMAIL: "proof@example.com",
      GIT_COMMITTER_NAME: "Coverage proof",
      GIT_COMMITTER_EMAIL: "proof@example.com",
      GIT_AUTHOR_DATE: "2026-10-22T10:00:00Z",
      GIT_COMMITTER_DATE: "2026-10-22T10:00:00Z",
    },
  }).trim();

/** The same behaviour-preserving edit used by the detached live proof. */
function editCoverageFixture(cwd: string, muteOnly = false): void {
  const edit = (name: string, before: string, after: string) => {
    const file = path.join(cwd, name),
      source = readFileSync(file, "utf8");

    if (!source.includes(before))
      throw new Error(`Missing proof marker in ${name}: ${before}`);
    writeFileSync(file, source.replace(before, after));
  };

  edit(
    "fixture/app/browser/mute.js",
    "String(!pressed)",
    "String(pressed === false)",
  );

  if (muteOnly) return;
  edit(
    "fixture/app/sessions.mjs",
    '<li class="card"><strong>Design critique',
    '<li class="card" data-session="expired"><strong>Design critique',
  );
  edit(
    "fixture/server.mjs",
    'import { createServer } from "node:http";',
    'import { createServer } from "http";',
  );
  edit(
    "fixture/app/layout.mjs",
    "// header navigation.",
    "// shared header navigation.",
  );
}

// The copied config's reach map names repository behaviours too; keep only
// the fixture catalogue's, as the catalogue itself is filtered.
function keepFixtureReach(cwd: string, catalogue: { key: string }[]): void {
  const configPath = path.join(cwd, ".behaviorproof/config.json");

  const config: { reach?: Record<string, string[]> } = JSON.parse(
    readFileSync(configPath, "utf8"),
  );

  const keys = new Set(catalogue.map(({ key }) => key));

  if (!config.reach) return;

  config.reach = Object.fromEntries(
    Object.entries(config.reach).flatMap(([file, reached]) => {
      const kept = reached.filter((key) => keys.has(key));

      return kept.length ? [[file, kept]] : [];
    }),
  );

  writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`);
}

function marker(cwd: string, file: string, text: string): number {
  const at = readFileSync(path.join(cwd, file), "utf8")
    .split("\n")
    .findIndex((line) => line.includes(text));

  if (at < 0) throw new Error(`Missing marker: ${text}`);

  return at + 1;
}

export function coverageFixture(muteOnly = false) {
  const cwd = mkdtempSync(path.join(tmpdir(), "behaviorproof-coverage-state-"));

  try {
    const files = git(
      root,
      "ls-tree",
      "-r",
      "--name-only",
      "HEAD",
      "--",
      "fixture",
      ".behaviorproof",
      "playwright.config.ts",
    ).split("\n");

    for (const file of files) {
      const target = path.join(cwd, file);
      mkdirSync(path.dirname(target), { recursive: true });

      const content = execFileSync("git", ["show", `HEAD:${file}`], {
        cwd: root,
      });

      if (file === ".behaviorproof/catalogue.json") {
        const fixtureCatalogue = parseCatalogue(
          JSON.parse(content.toString()),
        ).filter((entry) =>
          entry.testIds.every((id) => id.startsWith("fixture/")),
        );

        writeFileSync(target, `${JSON.stringify(fixtureCatalogue, null, 2)}\n`);
      } else writeFileSync(target, content);
    }

    const cataloguePath = path.join(cwd, ".behaviorproof/catalogue.json");
    const catalogue = fixtureCatalogue(readFileSync(cataloguePath, "utf8"));

    writeFileSync(cataloguePath, `${JSON.stringify(catalogue, null, 2)}\n`);
    keepFixtureReach(cwd, catalogue);
    git(cwd, "init", "-b", "main");
    git(cwd, "add", ".");
    git(cwd, "commit", "-m", "test: record fixture base");
    git(cwd, "switch", "-c", "proof");
    editCoverageFixture(cwd, muteOnly);
    git(cwd, "add", ".");
    git(cwd, "commit", "-m", "test: edit coverage fixture");
    const headSha = git(cwd, "rev-parse", "HEAD");

    const capture = captureRepository({
      cwd,
      baseRef: "main",
      headRef: "HEAD",
      prBody: "## Behaviour changes\n\nNone\n",
    });

    const sessions = "fixture/app/sessions.mjs",
      mute = "fixture/app/browser/mute.js",
      server = "fixture/server.mjs";

    const sessionLine = marker(cwd, sessions, "Design critique"),
      muteLine = marker(cwd, mute, "String(pressed === false)"),
      serverLine = marker(cwd, server, "import { createServer }");

    // SAFETY: Each asserted range pairs two numeric sessionLine values.
    const evidence: CoverageFile = {
      schemaVersion: 1,
      commitSha: headSha,
      complete: true,
      executions: [{ project: "chromium", shard: "1/1", reported: true }],
      recorded: [
        { path: mute, executable: [[muteLine, muteLine]] },
        { path: sessions, executable: [[sessionLine, sessionLine]] },
        { path: server, executable: [[serverLine, serverLine]] },
      ],
      tests: ["shows the session list", "refuses to join an expired session"]
        .map((title) => ({
          testId: stableTestId("fixture/e2e/sessions.spec.ts", [], title),
          files: [
            {
              path: sessions,
              lines: [[sessionLine, sessionLine] as [number, number]],
            },
          ],
        }))
        .sort((a, b) => (a.testId < b.testId ? -1 : 1)),
      shared: [{ path: server, lines: [[serverLine, serverLine]] }],
      omitted: [],
    };

    writeFileSync(
      path.join(cwd, "capture.json"),
      `${JSON.stringify(capture, null, 2)}\n`,
    );

    return {
      cwd,
      headSha,
      capture,
      evidence,
      dispose: () => rmSync(cwd, { recursive: true, force: true }),
    };
  } catch (error) {
    rmSync(cwd, { recursive: true, force: true });
    throw error;
  }
}

export function renderCoverageFixture(
  fixture: ReturnType<typeof coverageFixture>,
  evidence: CoverageFile | undefined,
  name = "after",
  extra: string[] = [],
) {
  const { cwd, headSha } = fixture,
    out = path.join(cwd, name);

  if (evidence) {
    writeFileSync(path.join(cwd, "coverage.json"), JSON.stringify(evidence));
    writeFileSync(
      path.join(cwd, "input.json"),
      JSON.stringify({ ...COVERAGE_NAMES, file: "coverage.json" }),
    );
  }

  const result = cli([
    "report",
    "--capture",
    path.join(cwd, "capture.json"),
    "--out",
    out,
    "--agent",
    "none",
    "--head-sha",
    headSha,
    "--repository",
    cwd,
    "--base",
    "main",
    "--head",
    "HEAD",
    ...(evidence ? ["--coverage", path.join(cwd, "input.json")] : []),
    ...extra,
  ]);

  if (result.status !== 0 && result.status !== 1)
    throw new Error(result.stderr);

  return {
    out,
    json: readFileSync(path.join(out, "report.json"), "utf8"),
    md: readFileSync(path.join(out, "report.md"), "utf8"),
  };
}

export async function buildCoverageState(state: CoverageState) {
  const fixture = coverageFixture(state.startsWith("33"));

  try {
    const evidence = fixture.evidence;

    if (state.startsWith("31")) {
      evidence.complete = false;
      evidence.omitted = [{ reason: "browser-incomplete", count: 1 }];
    }

    if (state.startsWith("32")) evidence.commitSha = "b".repeat(40);
    const before = renderCoverageFixture(fixture, undefined, "before");
    const after = renderCoverageFixture(fixture, evidence);
    const h = harness(214, fixture.headSha);
    const old = process.env.GITHUB_ACTION_PATH;
    process.env.GITHUB_ACTION_PATH = root;

    try {
      const beforeGate = await h.runAction(before.out, "advisory"),
        beforeStatus = h.latestStatus();

      const gate = await h.runAction(after.out, "advisory"),
        status = h.latestStatus();

      return {
        md: h.record().body,
        json: after.json,
        status: `${status.state} · ${status.description}`,
        before: {
          ...before,
          gate: beforeGate,
          status: `${beforeStatus.state} · ${beforeStatus.description}`,
        },
        gate,
      };
    } finally {
      if (old === undefined) delete process.env.GITHUB_ACTION_PATH;
      else process.env.GITHUB_ACTION_PATH = old;
    }
  } finally {
    fixture.dispose();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  if (!process.argv.includes("--write"))
    throw new Error("Use --write to regenerate coverage states");

  try {
    for (const state of COVERAGE_STATES) {
      const built = await buildCoverageState(state);

      for (const [suffix, value] of [
        ["md", built.md],
        ["report.json", built.json],
        ["status", built.status],
      ] as const)
        writeFileSync(
          path.join("docs/proof/dogfood", `${state}.${suffix}`),
          value.endsWith("\n") ? value : `${value}\n`,
        );
      process.stdout.write(`Wrote ${state}\n`);
    }
  } finally {
    removeRunnerTemps();
  }
}
