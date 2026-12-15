// behaviorproof-kit
// Skeleton files written by `behaviorproof init --agents`.
// Keep these generic: BehaviorProof-specific content lives in
// local-marked files in this repository, not in these skeletons.

export const KIT_MARKER = "<!-- behaviorproof-kit -->";
export const LOCAL_MARKER = "<!-- behaviorproof-local -->";

export type SkeletonFile = {
  relativePath: string;
  content: string;
  /** When true, init never overwrites an existing file. */
  preserveIfPresent: boolean;
};

export const AGENTS_SKELETON =
  "<!-- behaviorproof-kit -->\n# Agent guidance\n\nThis file is the canonical index for every agent and every human. Vendor files\nsuch as `CLAUDE.md` defer here and add only vendor-specific tooling.\n\n## Kit rules\n\n- One canonical index (this file). Keep it under sixty lines.\n- Every pointer row names a trigger and a file.\n- Agent-facing files live under `.agents/`, not at the repository root.\n- Write in plain English. Short sentences, simple words, active voice.\n\n## Read before you act\n\n| Before you...                           | Read                                         |\n| --------------------------------------- | -------------------------------------------- |\n| change anything                         | `.agents/NORTH_STAR.md`                      |\n| name a type, field, section, or concept | `.agents/CONTEXT.md`                         |\n| write code, a test, a commit, or a PR   | `.agents/CONVENTIONS.md`                     |\n| change architecture or hard decisions   | `.agents/ARCHITECTURE.md` and `.agents/adr/` |\n| open or update a PR                     | `.agents/DEFINITION_OF_DONE.md`              |\n| write or judge an example               | `.agents/examples/`                          |\n| make a decision that is hard to reverse | `.agents/adr/`, then add one                 |\n\n`npm run agents:check` verifies this file and every path it names.\n\n## Agent skills\n\n### Issue tracker\n\nSee `.agents/issue-tracker.md`.\n\n### Domain docs\n\nSee `.agents/domain.md`. The glossary is `.agents/CONTEXT.md` and decisions live in `.agents/adr/`.\n";

export const CLAUDE_SKELETON =
  "<!-- behaviorproof-kit -->\n# Claude adapter\n\nStart with `AGENTS.md`. It is the source of truth for this repository. This\nfile adds only Claude Code tooling.\n\n- Keep curated content above any generated blocks.\n- Machine-specific hooks and permissions belong in ignored local settings.\n";

export const NON_ENTRY_SKELETONS: SkeletonFile[] = [
  {
    relativePath: ".agents/NORTH_STAR.md",
    content:
      "<!-- behaviorproof-local -->\n# North star\n\n<!-- Fill in: the one question this product answers, in plain English. -->\n\nThis repository's north star is not written yet. Replace this skeleton with the\nproduct's purpose before changing behaviour.\n",
    preserveIfPresent: true,
  },
  {
    relativePath: ".agents/CONTEXT.md",
    content:
      "<!-- behaviorproof-local -->\n# Context\n\n<!-- Fill in: the glossary. One word, one meaning. -->\n\n| Term | Meaning |\n| ---- | ------- |\n| _(add terms)_ | _(define them)_ |\n",
    preserveIfPresent: true,
  },
  {
    relativePath: ".agents/CONVENTIONS.md",
    content:
      "<!-- behaviorproof-local -->\n# Conventions\n\n<!-- Fill in: approved patterns for this repository. -->\n\n- Write in plain English everywhere committed.\n- Agent files live under `.agents/`. `AGENTS.md` is the index and stays under sixty lines.\n",
    preserveIfPresent: true,
  },
  {
    relativePath: ".agents/ARCHITECTURE.md",
    content:
      "<!-- behaviorproof-local -->\n# Architecture\n\n<!-- Fill in: how the system is shaped, and which ADRs apply. -->\n\nRead `.agents/adr/` before changing a hard-to-reverse decision.\n",
    preserveIfPresent: true,
  },
  {
    relativePath: ".agents/DEFINITION_OF_DONE.md",
    content:
      "<!-- behaviorproof-local -->\n# Definition of Done\n\nA change is done when:\n\n- `npm run agents:check` proves `AGENTS.md` is within budget and every path it names exists.\n- Tests cover the behaviour under change.\n- The PR body states behaviour changes as Given/When/Then, or `None`.\n",
    preserveIfPresent: true,
  },
  {
    relativePath: ".agents/domain.md",
    content:
      "<!-- behaviorproof-kit -->\n# Domain docs\n\nHow agents consume this repository's domain documentation.\n\n## Before exploring, read\n\n- `.agents/CONTEXT.md`: the glossary. One context for the whole repository.\n- `.agents/adr/`: decision records. Read the ones that touch the area you are about to change.\n\n## Use the glossary's words\n\nWhen your output names a domain concept, use the term as `.agents/CONTEXT.md`\ndefines it. Do not drift to a synonym.\n\n## Layout\n\nSingle context. `.agents/CONTEXT.md` and `.agents/adr/` are the only\nlocations, not at the repository root, so that every agent-facing file has one home.\n",
    preserveIfPresent: true,
  },
  {
    relativePath: ".agents/issue-tracker.md",
    content:
      '<!-- behaviorproof-kit -->\n# Issue tracker\n\n<!-- Fill in: where issues and specs live for this repository. -->\n\nIssues for this repository live in its issue tracker. Infer the repository from\n`git remote -v`. Prefer the project\'s CLI or MCP tools when available.\n\n## When a skill says "publish to the issue tracker"\n\nCreate an issue in that tracker.\n\n## When a skill says "fetch the relevant ticket"\n\nRead the issue by number, including comments.\n',
    preserveIfPresent: true,
  },
  {
    relativePath: ".agents/examples/README.md",
    content:
      "<!-- behaviorproof-kit -->\n# Examples\n\nReal files to copy from. Each shows one thing the conventions describe.\n\n| Example | Where |\n| ------- | ----- |\n| _(add examples)_ | _(path under this folder or the repo)_ |\n\nReplace this table with concrete examples for this repository. Example bodies\nare local; this README is kit.\n",
    preserveIfPresent: true,
  },
  {
    relativePath: ".agents/examples/good-test.md",
    content:
      "<!-- behaviorproof-local -->\n# Good test example\n\n<!-- Replace with a concrete, copyable example for this repository. -->\n\nNot written yet.\n",
    preserveIfPresent: true,
  },
  {
    relativePath: ".agents/examples/bad-test.md",
    content:
      "<!-- behaviorproof-local -->\n# Bad test example\n\n<!-- Replace with a concrete, copyable example for this repository. -->\n\nNot written yet.\n",
    preserveIfPresent: true,
  },
  {
    relativePath: ".agents/examples/pr-body.md",
    content:
      "<!-- behaviorproof-local -->\n# PR body example\n\n<!-- Replace with a concrete, copyable example for this repository. -->\n\nNot written yet.\n",
    preserveIfPresent: true,
  },
  {
    relativePath: ".agents/adr/README.md",
    content:
      "<!-- behaviorproof-kit -->\n# Architecture decision records\n\nNumber them in order: `0001-short-title.md`. New ADRs use this shape.\n\n## Format\n\n```markdown\n---\nstatus: accepted\ndate: YYYY-MM-DD\n---\n<!-- behaviorproof-local -->\n\n# Title\n\n## Context\n\nWhy this decision is needed.\n\n## Decision\n\nWhat we chose.\n\n## Consequences\n\nThe costs and alternatives considered.\n```\n\nTo retire an ADR, set `status: superseded` and add `superseded-by: NNNN`.\nKeep its body and link to the replacement. Older ADRs can keep their shape.\nHard-to-reverse decisions get an ADR. Soft preferences stay in conventions.\n",
    preserveIfPresent: true,
  },
];
