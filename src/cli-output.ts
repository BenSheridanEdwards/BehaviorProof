import { createHash } from "node:crypto";
import path from "node:path";
import { forkPoint } from "./capture.js";
import { readSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { assessmentSetupLines } from "./setup.js";
import { parseConfig } from "./artifact.js";
import { runtimeConfigNote } from "./report.js";
import type { BehaviourReport } from "./types.js";

export function writeRecord(file: string, record: string, reason?: string) {
  writeFileSync(file, record + (reason ? runtimeConfigNote(reason) : ""));

  if (reason) process.stderr.write(`BehaviorProof runtime config: ${reason}\n`);
}

export function writeReportSummary(report: BehaviourReport, out: string) {
  process.stdout.write(
    `BehaviorProof report: ${report.summary.complete}/${report.summary.behaviours} complete, ${report.summary.changedTests} changed E2E entries → ${out}\n`,
  );
}

export function reportDigest(reportJson: string): string {
  return createHash("sha256").update(reportJson).digest("hex").slice(0, 12);
}

export async function chooseSetupAssessment(
  configPath: string,
): Promise<ReturnType<typeof parseConfig>> {
  process.stdout.write(
    "= Turn behaviour assessment on? [No / OpenAI / Anthropic] (default No)\n",
  );
  let answer = "";

  if (process.stdin.isTTY) {
    const prompt = createInterface({
      input: process.stdin,
      output: process.stdout,
    });

    try {
      answer = await prompt.question("");
    } finally {
      prompt.close();
    }
  } else {
    const buffer = Buffer.alloc(256);

    try {
      const length = readSync(0, buffer, 0, buffer.length, null);
      answer = buffer.toString("utf8", 0, length).split("\n")[0] ?? "";
    } catch (error) {
      if (
        !(error instanceof Error) ||
        !("code" in error) ||
        error.code !== "EAGAIN"
      )
        throw error;
    }
  }

  const provider = answer.trim().toLowerCase();

  const raw = JSON.parse(readFileSync(configPath, "utf8"));
  const assessment = { ...raw.assessment, enabled: true, provider };

  if (
    (provider === "openai" || provider === "anthropic") &&
    JSON.stringify(raw.assessment) !== JSON.stringify(assessment)
  )
    writeFileSync(
      configPath,
      JSON.stringify({ ...raw, assessment }, null, 2) + "\n",
    );
  const config = parseConfig(JSON.parse(readFileSync(configPath, "utf8")));
  process.stdout.write(assessmentSetupLines(config.assessment));

  return config;
}

/** The commits a record links to: the head, and the base for a deleted test. */
export type RecordRefs = { headSha?: string; baseRef?: string };

/**
 * The record's commits: the head SHA as given, and the commit capture read
 * the base tests at, so a deleted test's link names it (#678). The base
 * needs --repository, --base and --head; without them, or when Git cannot
 * resolve it, the record links no base commit.
 */
export function recordRefs(opts: {
  "head-sha"?: string | undefined;
  repository?: string | undefined;
  base?: string | undefined;
  head?: string | undefined;
}): RecordRefs {
  const refs: RecordRefs = opts["head-sha"]
    ? { headSha: opts["head-sha"] }
    : {};

  if (!opts.repository || !opts.base || !opts.head) return refs;

  try {
    refs.baseRef = forkPoint(
      path.resolve(opts.repository),
      opts.base,
      opts.head,
    );
  } catch {
    // Git could not resolve it: link no base commit.
  }

  return refs;
}
