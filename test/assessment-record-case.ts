import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { TestContext } from "vitest";
import { extractTestFacts } from "../src/index.js";
import { unchangedRefs } from "./exact-refs.js";
import { tempDir } from "./temp-dir.js";

export function assessmentRecord(
  t: TestContext,
  options: {
    provider?: string;
    quote?: string;
    state?: string;
    empty?: boolean;
  } = {},
) {
  const dir = tempDir(t, "assessment-record-");
  const refs = unchangedRefs();
  t.onTestFinished(() => rmSync(refs.repo, { recursive: true, force: true }));
  writeFileSync(path.join(refs.repo, "pay.ts"), "export const paid = true;\n");
  execFileSync("git", ["-C", refs.repo, "add", "pay.ts"]);

  const head = execFileSync("git", ["-C", refs.repo, "write-tree"], {
    encoding: "utf8",
  }).trim();

  const fact = extractTestFacts(
    "payment.spec.ts",
    `import {test,expect} from '@playwright/test';
 test('a customer sees payment confirmed', async ({page}) => {
 await page.goto('/pay'); await page.getByRole('button', {name:'Pay'}).click();
 await expect(page.getByText('Paid')).toBeVisible(); });`,
  )[0]!;

  delete fact.source;

  const capture = path.join(dir, "capture.json");
  const quote = options.quote ?? "Payment is confirmed.";
  writeFileSync(
    capture,
    JSON.stringify({
      schemaVersion: 1,
      base: { ref: refs.args[3], tests: [] },
      head: { ref: head, tests: options.empty ? [] : [fact] },
      testChanges: options.empty
        ? []
        : [
            {
              path: fact.path,
              status: "added",
              testId: fact.id,
              title: fact.title,
            },
          ],
      diffs: [],
      codeChanges: [{ path: "pay.ts", status: "added" }],
      prBody: quote,
    }),
  );

  const findings = [
    {
      question: "claim",
      answer: "not sure",
      confidence: 65,
      quote,
      reasons: options.quote ?? "The payment service could not be seen.",
      citations: [{ path: "pay.ts", line: 1 }],
    },
    {
      question: "change",
      answer: "no",
      confidence: 90,
      reasons: "Payment now completes.",
      citations: [{ path: "pay.ts", line: 1 }],
    },
    {
      question: "change",
      answer: "no",
      confidence: 90,
      reasons: "Missing line.",
      citations: [{ path: "pay.ts", line: 999 }],
    },
  ];

  const requests = path.join(dir, "requests.jsonl");
  writeFileSync(requests, "");
  const stub = path.join(dir, "stub.mjs");
  writeFileSync(
    stub,
    `import {appendFileSync} from 'node:fs';
 globalThis.fetch = async (url,init) => {
 const body=JSON.parse(init.body); const anthropic=url==='https://api.anthropic.com/v1/messages';
 if (!anthropic && url!=='https://api.openai.com/v1/responses') throw Error('Unexpected URL');
 const name=anthropic ? body.output_config.format.schema : body.text.format.name;
 const claim=anthropic ? JSON.stringify(name).includes('question') : name==='behaviorproof_claims';
 appendFileSync(${JSON.stringify(requests)},JSON.stringify({url,body})+'\\n');
 const answer=claim ? ${JSON.stringify(options.state === "unavailable" ? "unreadable" : { findings })} : {behaviours:[],gaps:[],intentReviews:[]};
 const text=typeof answer==='string' ? answer : JSON.stringify(answer);
 return new Response(JSON.stringify(anthropic ? {content:[{type:'text',text}]} : {output:[{type:'message',content:[{type:'output_text',text}]}]}));
 };`,
  );

  const run = (agent: string, out: string) => {
    const args = [
      "--import",
      "tsx",
      "--import",
      stub,
      "src/cli.ts",
      "report",
      "--capture",
      capture,
      "--out",
      path.join(dir, out),
      "--cwd",
      dir,
      "--agent",
      agent,
    ];

    if (options.state !== "not run")
      args.push(
        "--repository",
        path.join(refs.repo, ".git"),
        "--base",
        refs.args[3]!,
        "--head",
        head,
      );

    const result = spawnSync(process.execPath, args, {
      encoding: "utf8",
      env: {
        ...process.env,
        BEHAVIORPROOF_PROVIDER: options.provider ?? "openai",
        BEHAVIORPROOF_MODEL: "",
        OPENAI_API_KEY: "test-key",
        ANTHROPIC_API_KEY: "test-key",
      },
    });

    assert.equal(result.status, 0, result.stderr);

    return readFileSync(path.join(dir, out, "report.md"), "utf8");
  };

  const off = run("none", "off");
  const on = run("required", "on");

  const assessment = JSON.parse(
    readFileSync(path.join(dir, "on", "assessment.json"), "utf8"),
  );

  return {
    on,
    off,
    assessment,
    section:
      on.match(/### 🧭 Assessment[\s\S]*?(?=\n<details>)/)?.[0].trim() ?? "",
  };
}
