import { crc32 } from "node:zlib";
import { test as vitestTest } from "vitest";

// test/github-e2e.test.ts took longer than the rest of the suite in parallel,
// so vitest.config.ts runs it as four projects. Each project sets
// GITHUB_E2E_SHARD, and a test runs only in the shard its title belongs to, so
// every test runs exactly once. Outside those projects every test runs.
export const SHARDS = ["approval-0", "approval-1", "rest-0", "rest-1"] as const;

export type GitHubE2eShard = (typeof SHARDS)[number];

// The title's group, then its CRC-32 parity, so a shard never depends on order.
export function shardOf(title: string): GitHubE2eShard {
  const group = title.startsWith("approval integrity:") ? "approval" : "rest";

  return crc32(title) % 2 === 0 ? `${group}-0` : `${group}-1`;
}

const current = process.env.GITHUB_E2E_SHARD;

// SAFETY: the wrapper takes vitest's (title, fn) call and returns what vitest's
// own skipIf(...) returns, so callers keep test's signature.
export const test = ((title: string, fn: Parameters<typeof vitestTest>[1]) =>
  vitestTest.skipIf(current !== undefined && shardOf(title) !== current)(
    title,
    fn,
  )) as typeof vitestTest;
