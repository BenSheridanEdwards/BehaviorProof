import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "vitest";
import { unchangedRefs } from "./exact-refs.js";
import { tempDir } from "./temp-dir.js";

const cases: {
  name: string;
  omit?: string;
  cut?: boolean;
  body?: string;
  bytes?: number;
  reason?: string;
  failure?: string;
}[] = [
  ...["http", "refusal", "non-json"].map((failure) => ({
    name: `${failure} is unavailable`,
    failure,
  })),
  {
    name: "missing repository",
    omit: "repository",
    reason: "the report has no exact refs to read the diff",
  },
  {
    name: "missing base",
    omit: "base",
    reason: "the report has no exact refs to read the diff",
  },
  {
    name: "missing head",
    omit: "head",
    reason: "the report has no exact refs to read the diff",
  },
  {
    name: "cut description",
    cut: true,
    reason: "the PR description was over capture's cap",
  },
  {
    name: "empty description",
    body: "",
    reason: "the PR description is empty",
  },
  {
    name: "whitespace description",
    body: " \n\t ",
    reason: "the PR description is empty",
  },
  { name: "diff at the cap", bytes: 400_000 },
  {
    name: "diff over the process buffer default",
    bytes: 1_100_000,
    reason: "the diff is 1100000 bytes, over the 400,000-byte cap",
  },
  {
    name: "diff one byte over the cap",
    bytes: 400_001,
    reason: "the diff is 400001 bytes, over the 400,000-byte cap",
  },
];

for (const example of cases) {
  test(`claim check explains ${example.name} while the behaviour review runs`, (t) => {
    const dir = tempDir(t, "claim-bounds-");
    const refs = unchangedRefs();
    t.onTestFinished(() => rmSync(refs.repo, { recursive: true, force: true }));

    const git = (...args: string[]) =>
      execFileSync("git", ["-C", refs.repo, ...args], {
        encoding: "utf8",
        maxBuffer: 2_000_000,
      });

    const base = refs.args[3]!;
    const file = path.join(refs.repo, "generated.txt");
    writeFileSync(file, "x\n");
    git("add", "generated.txt");

    const patchBytes = () =>
      Buffer.byteLength(
        git(
          "diff",
          "--cached",
          "--no-ext-diff",
          "--no-textconv",
          "--no-color",
          "--no-renames",
          base,
        ),
      );

    if (example.bytes) {
      writeFileSync(file, `${"x".repeat(1 + example.bytes - patchBytes())}\n`);
      git("add", "generated.txt");
      assert.equal(patchBytes(), example.bytes);
    }

    const head = git("write-tree").trim();
    const capture = path.join(dir, "capture.json");
    writeFileSync(
      capture,
      JSON.stringify({
        schemaVersion: 1,
        base: { ref: base, tests: [] },
        head: { ref: head, tests: [] },
        testChanges: [],
        diffs: [],
        prBody: example.body ?? "Adds a generated file",
        ...(example.cut
          ? { overCaps: [{ list: "prBody", found: 100001, cap: 100000 }] }
          : {}),
      }),
    );
    const requests = path.join(dir, "requests.jsonl");
    const stub = path.join(dir, "stub.mjs");
    writeFileSync(requests, "");
    writeFileSync(
      stub,
      `import {appendFileSync} from 'node:fs';
globalThis.fetch = async (_url, init) => {
 const body = JSON.parse(init.body);
 appendFileSync(${JSON.stringify(requests)}, body.text.format.name+'\\n');
 if (body.text.format.name === 'behaviorproof_claims') {
  if (${JSON.stringify(example.failure)} === 'http') return new Response('test-bound-key', {status:500});
  if (${JSON.stringify(example.failure)} === 'refusal') return new Response(JSON.stringify({output:[{type:'message',content:[{type:'refusal',refusal:'test-bound-key'}]}]}));
  if (${JSON.stringify(example.failure)} === 'non-json') return new Response('test-bound-key');
 }
 const answer = body.text.format.name === 'behaviorproof_claims' ? {findings:[]} : {behaviours:[],gaps:[],intentReviews:[]};
 return new Response(JSON.stringify({output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(answer)}]}]}));
};`,
    );
    const out = path.join(dir, "out");

    const options = {
      capture,
      out,
      cwd: dir,
      agent: "required",
      repository: path.join(refs.repo, ".git"),
      base,
      head,
    };

    const args = Object.entries(options)
      .filter(([key]) => key !== example.omit)
      .flatMap(([key, value]) => [`--${key}`, value]);

    const result = spawnSync(
      process.execPath,
      ["--import", "tsx", "--import", stub, "src/cli.ts", "report", ...args],
      {
        encoding: "utf8",
        env: { ...process.env, OPENAI_API_KEY: "test-bound-key" },
      },
    );

    assert.equal(result.status, 0, result.stderr);

    const assessment = JSON.parse(
      readFileSync(path.join(out, "assessment.json"), "utf8"),
    );

    if (example.failure) {
      assert.equal(assessment.state, "unavailable");
      assert.match(assessment.reason, /.+/);
      const off = path.join(dir, "off");

      const offArgs = args.map((arg) =>
        arg === "required" ? "none" : arg === out ? off : arg,
      );

      const baseline = spawnSync(
        process.execPath,
        ["--import", "tsx", "src/cli.ts", "report", ...offArgs],
        { encoding: "utf8", maxBuffer: 2_000_000 },
      );

      assert.equal(result.status, baseline.status, baseline.stderr);

      for (const file of ["report.json", "report.md", "catalogue.json"])
        assert.equal(
          readFileSync(path.join(out, file), "utf8"),
          readFileSync(path.join(off, file), "utf8"),
        );

      for (const text of [
        result.stdout,
        result.stderr,
        ...readdirSync(out).map((file) =>
          readFileSync(path.join(out, file), "utf8"),
        ),
      ])
        assert.ok(!text.includes("test-bound-key"));
    } else
      assert.deepEqual(assessment, {
        label: "Assessment, not proof",
        provider: "openai",
        model: "gpt-5.4",
        ...(example.reason
          ? { state: "not run", reason: example.reason }
          : { state: "done", findings: [], dropped: 0 }),
      });
    assert.deepEqual(
      readFileSync(requests, "utf8").trim().split("\n"),
      example.reason
        ? ["behaviorproof_assessment"]
        : [
            "behaviorproof_assessment",
            ...Array(example.failure === "http" ? 2 : 1).fill(
              "behaviorproof_claims",
            ),
          ],
    );
  });
}
