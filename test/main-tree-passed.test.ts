// behaviorproof-local
// Check when a merged tree can reuse its PR's passed gates.
import { describe, expect, it } from "vitest";
import {
  type ApiResponse,
  decide,
  latestConclusion,
  treeAlreadyPassed,
} from "../scripts/main-tree-passed.js";

const TREE = "tree-of-main";

const merged = {
  merged: true,
  baseRef: "main",
  headTree: TREE,
  requiredGates: "success",
};

describe("treeAlreadyPassed", () => {
  it("accepts a merged PR with the same tree and passed gates", () => {
    expect(treeAlreadyPassed({ mainTree: TREE, pulls: [merged] })).toBe(true);
  });

  it.each([
    ["the tree differs", { ...merged, headTree: "other-tree" }],
    ["the gates failed", { ...merged, requiredGates: "failure" }],
    ["the gates never ran", { ...merged, requiredGates: "missing" }],
    ["the PR is not merged", { ...merged, merged: false }],
    ["the PR targets another branch", { ...merged, baseRef: "release" }],
  ])("runs CI when %s", (_label, pull) => {
    expect(treeAlreadyPassed({ mainTree: TREE, pulls: [pull] })).toBe(false);
  });

  it("runs CI for a direct push", () => {
    expect(treeAlreadyPassed({ mainTree: TREE, pulls: [] })).toBe(false);
  });
});

describe("latestConclusion", () => {
  it("reads the most recently completed Required gates run", () => {
    const runs = [
      {
        name: "Required gates",
        conclusion: "success",
        completed_at: "2026-10-31T10:00:00Z",
      },
      {
        name: "Required gates",
        conclusion: "failure",
        completed_at: "2026-10-31T11:00:00Z",
      },
      {
        name: "Other",
        conclusion: "success",
        completed_at: "2026-10-31T12:00:00Z",
      },
      { name: "Required gates", conclusion: null, completed_at: null },
    ];

    expect(latestConclusion(runs)).toBe("failure");
  });

  it("reports missing when no run completed", () => {
    expect(latestConclusion([])).toBe("missing");
  });
});

describe("decide", () => {
  const responses = new Map<string, ApiResponse>([
    ["git/commits/main-sha", { tree: { sha: TREE } }],
    [
      "commits/main-sha/pulls",
      [
        {
          head: { sha: "head-sha" },
          base: { ref: "main" },
          merged_at: "2026-10-31T11:00:00Z",
        },
      ],
    ],
    ["git/commits/head-sha", { tree: { sha: TREE } }],
    [
      "commits/head-sha/check-runs?check_name=Required%20gates&per_page=100",
      {
        check_runs: [
          {
            name: "Required gates",
            conclusion: "success",
            completed_at: "2026-10-31T10:00:00Z",
          },
        ],
      },
    ],
  ]);

  const api = async (path: string) => {
    if (!responses.has(path)) throw new Error(`unexpected ${path}`);

    return responses.get(path);
  };

  it("accepts API proof that the merged head passed with this tree", async () => {
    await expect(decide({ api, sha: "main-sha" })).resolves.toBe(true);
  });

  it("runs CI when the API errors", async () => {
    const api = async () => {
      throw new Error("HTTP 500");
    };

    await expect(decide({ api, sha: "main-sha" })).resolves.toBe(false);
  });

  it("runs CI when the API returns malformed data", async () => {
    await expect(
      decide({ api: async () => null, sha: "main-sha" }),
    ).resolves.toBe(false);
  });
});
