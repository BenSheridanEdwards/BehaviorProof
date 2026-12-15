// behaviorproof-local
// Reuse passed PR gates only when main has the same tree.
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

type Pull = {
  merged: boolean;
  baseRef: string;
  headTree: string;
  requiredGates: string;
};

type CheckRun = {
  name: string;
  conclusion: string | null;
  completed_at: string | null;
};

type Api = (path: string) => Promise<ApiResponse | null | undefined>;

type Commit = { tree: { sha: string } };

type ApiPull = {
  head: { sha: string };
  base: { ref: string };
  merged_at: string | null;
};

const AGGREGATE_CHECK = "Required gates";

export type ApiResponse = Commit | ApiPull[] | { check_runs: CheckRun[] };

export function treeAlreadyPassed({
  mainTree,
  pulls,
}: {
  mainTree: string;
  pulls: Pull[];
}): boolean {
  return (
    Boolean(mainTree) &&
    pulls.some(
      (pull) =>
        pull.merged &&
        pull.baseRef === "main" &&
        pull.headTree === mainTree &&
        pull.requiredGates === "success",
    )
  );
}

export function latestConclusion(checkRuns: CheckRun[]): string {
  const completed = checkRuns
    .filter((run) => run.name === AGGREGATE_CHECK && run.completed_at)
    .sort((a, b) => (b.completed_at ?? "").localeCompare(a.completed_at ?? ""));

  return completed[0]?.conclusion ?? "missing";
}

export async function decide({
  api,
  sha,
}: {
  api: Api;
  sha: string;
}): Promise<boolean> {
  try {
    const [commit, pulls] = await Promise.all([
      // SAFETY: GitHub's git commit endpoint returns a tree SHA; bad data fails closed below.
      api(`git/commits/${sha}`) as Promise<Commit>,
      // SAFETY: GitHub's commit pulls endpoint returns PRs; bad data fails closed below.
      api(`commits/${sha}/pulls`) as Promise<ApiPull[]>,
    ]);

    const described = await Promise.all(
      pulls.map(async (pull) => {
        const query = `check_name=${encodeURIComponent(AGGREGATE_CHECK)}&per_page=100`;

        const [head, checks] = await Promise.all([
          // SAFETY: GitHub's git commit endpoint returns a tree SHA; bad data fails closed below.
          api(`git/commits/${pull.head.sha}`) as Promise<Commit>,
          // SAFETY: GitHub's check runs endpoint returns check_runs; bad data fails closed below.
          api(`commits/${pull.head.sha}/check-runs?${query}`) as Promise<{
            check_runs: CheckRun[];
          }>,
        ]);

        return {
          merged: Boolean(pull.merged_at),
          baseRef: pull.base.ref,
          headTree: head.tree.sha,
          requiredGates: latestConclusion(checks.check_runs),
        };
      }),
    );

    return treeAlreadyPassed({ mainTree: commit.tree.sha, pulls: described });
  } catch {
    return false;
  }
}

async function runCli(): Promise<void> {
  let passed = false;

  try {
    const { REPO: repo, SHA: sha } = process.env;

    if (repo && sha) {
      // SAFETY: These GitHub endpoints return ApiResponse; parse and shape errors fail closed.
      const api: Api = async (path) =>
        JSON.parse(
          execFileSync("gh", ["api", `repos/${repo}/${path}`], {
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
          }),
        ) as ApiResponse;

      passed = await decide({ api, sha });
    }
  } catch {
    passed = false;
  }

  console.log(`passed=${passed}`);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
) {
  void runCli();
}
