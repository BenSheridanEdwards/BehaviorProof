// behaviorproof-kit
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

import { AGENT_SKILLS } from "./skills.js";
import { CHECK_AGENTS_SOURCE } from "./check-agents-source.js";
import {
  AGENTS_SKELETON,
  CLAUDE_SKELETON,
  NON_ENTRY_SKELETONS,
} from "./skeletons.js";

export type InitAgentsResult = {
  skillsFolder: string;
  written: string[];
  skipped: string[];
  entry: "AGENTS.md" | "CLAUDE.md" | "both";
};

function writeFile(
  cwd: string,
  relativePath: string,
  content: string,
  preserveIfPresent: boolean,
  written: string[],
  skipped: string[],
): void {
  const target = path.join(cwd, relativePath);

  if (preserveIfPresent && existsSync(target)) {
    skipped.push(relativePath);

    return;
  }

  mkdirSync(path.dirname(target), { recursive: true });
  const body = content.endsWith("\n") ? content : `${content}\n`;
  writeFileSync(target, body);
  written.push(relativePath);
}

function ensureAgentsCheckScript(cwd: string): void {
  const packagePath = path.join(cwd, "package.json");

  if (!existsSync(packagePath)) {
    writeFileSync(
      packagePath,
      `${JSON.stringify(
        {
          name: "app",
          version: "0.0.0",
          private: true,
          scripts: { "agents:check": "node scripts/check-agents.mjs" },
        },
        null,
        2,
      )}\n`,
    );

    return;
  }

  const text = readFileSync(packagePath, "utf8");
  const indent = /\n([\t ]+)\S/.exec(text)?.[1] ?? "  ";

  // SAFETY: assumes an npm manifest with string scripts; user input is not validated.
  const raw = JSON.parse(text) as {
    scripts?: Record<string, string>;
  };

  const scripts = { ...(raw.scripts ?? {}) };

  if (scripts["agents:check"] === "node scripts/check-agents.mjs") return;
  scripts["agents:check"] = "node scripts/check-agents.mjs";
  writeFileSync(
    packagePath,
    `${JSON.stringify({ ...raw, scripts }, null, indent)}\n`,
  );
}

function chooseSkillsFolder(root: string): string {
  const folders = [".agents/skills", ".claude/skills"];

  for (const folder of folders) {
    const target = path.join(root, folder);

    if (linkedPath(root, folder) || !existsSync(target)) continue;

    if (
      readdirSync(target).some(
        (name) =>
          name.startsWith("behaviorproof-") &&
          existsSync(path.join(target, name, "SKILL.md")),
      )
    )
      return folder;
  }

  return (
    folders.find(
      (folder) =>
        existsSync(path.join(root, folder)) || linkedPath(root, folder),
    ) ?? folders[0]!
  );
}

/**
 * Install the agent kit into a consumer repository.
 *
 * Entry-file rule: edit the one that already exists, never both. A fresh
 * repository gets AGENTS.md and CLAUDE.md. When only one exists, that one is
 * written or left alone if preserve applies; the other is not created.
 */
export function initAgents(cwd: string): InitAgentsResult {
  const root = path.resolve(cwd);
  const written: string[] = [];
  const skipped: string[] = [];
  const skillsFolder = chooseSkillsFolder(root);

  const agentsExists =
    existsSync(path.join(root, "AGENTS.md")) || linkedPath(root, "AGENTS.md");

  const claudeExists =
    existsSync(path.join(root, "CLAUDE.md")) || linkedPath(root, "CLAUDE.md");

  let entry: InitAgentsResult["entry"];

  if (!agentsExists && !claudeExists) {
    writeFile(root, "AGENTS.md", AGENTS_SKELETON, false, written, skipped);
    writeFile(root, "CLAUDE.md", CLAUDE_SKELETON, false, written, skipped);
    entry = "both";
  } else if (agentsExists && !claudeExists) {
    // Existing AGENTS.md is the index; do not create CLAUDE.md.
    entry = "AGENTS.md";
  } else if (!agentsExists && claudeExists) {
    // Existing CLAUDE.md is the index; do not create AGENTS.md.
    entry = "CLAUDE.md";
  } else {
    // Both exist: touch neither entry file; install the rest of the kit.
    entry = "AGENTS.md";
  }

  for (const skeleton of NON_ENTRY_SKELETONS) {
    writeFile(
      root,
      skeleton.relativePath,
      skeleton.content,
      skeleton.preserveIfPresent,
      written,
      skipped,
    );
  }

  writeFile(
    root,
    "scripts/check-agents.mjs",
    CHECK_AGENTS_SOURCE,
    true,
    written,
    skipped,
  );

  for (const skill of AGENT_SKILLS) {
    writeFile(
      root,
      `${skillsFolder}/${skill.name}/SKILL.md`,
      skill.content,
      true,
      written,
      skipped,
    );
  }

  ensureAgentsCheckScript(root);

  return { written, skipped, entry, skillsFolder };
}

export function linkedPath(root: string, relative: string): boolean {
  let target = root;

  return relative.split("/").some((part) => {
    target = path.join(target, part);

    try {
      return lstatSync(target).isSymbolicLink();
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT")
        return false;
      throw error;
    }
  });
}

export function canInstallAgents(root: string): boolean {
  for (const folder of [
    ".agents",
    ".claude",
    ".agents/skills",
    ".claude/skills",
  ]) {
    const target = path.join(root, folder);

    if (
      !linkedPath(root, folder) &&
      existsSync(target) &&
      lstatSync(target).isFile()
    ) {
      process.stdout.write(`~ no agent kit written (${folder} is a file)\n`);

      return false;
    }
  }

  const skillsFolder = chooseSkillsFolder(root);

  const paths = [
    ...AGENT_SKILLS.map((skill) => `${skillsFolder}/${skill.name}/SKILL.md`),
    ...NON_ENTRY_SKELETONS.map((file) => file.relativePath),
    "scripts/check-agents.mjs",
    "package.json",
  ];

  const linked = paths.find((file) => linkedPath(root, file));

  if (linked) {
    process.stdout.write(`~ no agent kit written (${linked} is a link)\n`);

    return false;
  }

  return true;
}

export function setupAgents(
  root: string,
  pointer: (text: string, skillsFolder: string) => string,
): void {
  if (!canInstallAgents(root)) return;

  const manifest = path.join(root, "package.json");

  const before = existsSync(manifest)
    ? readFileSync(manifest, "utf8")
    : undefined;

  const kit = initAgents(root);
  const entry = kit.entry === "CLAUDE.md" ? "CLAUDE.md" : "AGENTS.md";

  if (linkedPath(root, entry))
    process.stdout.write(`~ no pointer added to ${entry} (it is a link)\n`);
  else {
    const target = path.join(root, entry);
    const text = readFileSync(target, "utf8");

    if (
      text.includes("<!-- behaviorproof:start -->") &&
      !text.includes("<!-- behaviorproof:end -->")
    ) {
      process.stdout.write(
        `~ no pointer added to ${entry} (marker block is unfinished)\n`,
      );
    } else {
      const next = pointer(text, kit.skillsFolder);
      writeFileSync(target, next);
      process.stdout.write(
        text === next
          ? `= unchanged ${entry} (pointer already current)\n`
          : `+ added the BehaviorProof pointer to ${entry}\n`,
      );
    }
  }

  for (const file of kit.written) process.stdout.write(`+ wrote ${file}\n`);

  for (const file of kit.skipped)
    process.stdout.write(`= kept ${file} (already present)\n`);
  process.stdout.write(
    before === readFileSync(manifest, "utf8")
      ? "= unchanged package.json\n"
      : "+ wrote package.json (agents:check script)\n",
  );
}

export function initAgentsCommand(cwd: string): number {
  if (!canInstallAgents(cwd)) return 0;

  const result = initAgents(cwd);
  process.stdout.write(
    `BehaviorProof init --agents: wrote ${result.written.length} file(s) in ${cwd} (entry: ${result.entry})\n`,
  );

  for (const file of result.written) process.stdout.write(`  + ${file}\n`);

  if (result.skipped.length)
    process.stdout.write(
      `  skipped ${result.skipped.length} existing file(s)\n`,
    );

  return 0;
}
