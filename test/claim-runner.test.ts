import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { test } from "vitest";
import { unchangedRefs } from "./exact-refs.js";
import { gitReads } from "./git-reads.js";
import { tempDir } from "./temp-dir.js";

test("claim requests use the chosen provider and keep unavailable output private", (t) => {
  const dir = tempDir(t, "claims-");
  const refs = unchangedRefs();
  const capture = path.join(dir, "capture.json");
  writeFileSync(
    capture,
    `{"schemaVersion":1,"base":{"ref":"${refs.args[3]}","tests":[]},"head":{"ref":"${refs.args[5]}","tests":[]},"testChanges":[],"diffs":[],"prBody":"Adds a check"}`,
  );
  const stub = path.join(dir, "stub.mjs");
  const requests = path.join(dir, "requests.jsonl");

  const run = (provider: string, unreadable = false) => {
    writeFileSync(requests, "");
    writeFileSync(
      stub,
      `import {appendFileSync} from 'node:fs';
globalThis.fetch = async (url, init) => {  const body = JSON.parse(init.body); appendFileSync(${JSON.stringify(requests)}, JSON.stringify({url,headers:init.headers,model:body.model})+'\\n');
 const claim = body.system?.startsWith('Answer two questions') || body.text?.format.name === 'behaviorproof_claims';
 const text = claim ? ${unreadable} ? 'test-private-key unreadable' : '{"findings":[]}' : '{"behaviours":[],"gaps":[],"intentReviews":[]}';
 return new Response(JSON.stringify(body.messages ? {content:[{type:'text',text}]} : {output:[{type:'message',content:[{type:'output_text',text}]}]}));
};`,
    );
    const out = path.join(dir, provider + unreadable);

    const result = spawnSync(
      process.execPath,
      `--import tsx --import ${stub} src/cli.ts report --capture ${capture} --out ${out} --cwd ${dir} --agent required --repository ${refs.repo}/.git --base ${refs.args[3]} --head ${refs.args[5]}`.split(
        " ",
      ),
      {
        encoding: "utf8",
        env: Object.assign(
          {},
          process.env,
          JSON.parse(
            `{"BEHAVIORPROOF_PROVIDER":"${provider}","BEHAVIORPROOF_MODEL":"","OPENAI_API_KEY":"test-openai-key","ANTHROPIC_API_KEY":"test-private-key"}`,
          ),
        ),
      },
    );

    assert.equal(result.status, 0, result.stderr);

    const outputs = readdirSync(out)
      .map((file) => readFileSync(path.join(out, file), "utf8"))
      .join("");

    assert.doesNotMatch(
      result.stdout + result.stderr + outputs,
      /test-private-key/,
    );
    const file = path.join(out, "assessment.json");

    return { out, assessment: JSON.parse(String(readFileSync(file))) };
  };

  run("openai");

  const openaiCalls = readFileSync(requests, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));

  assert.equal(openaiCalls.length, 2);

  for (const call of openaiCalls) {
    assert.equal(call.url, "https://api.openai.com/v1/responses");
    assert.equal(call.model, "gpt-5.4");
  }

  const done = run("anthropic");
  assert.deepEqual(
    done.assessment,
    JSON.parse(
      '{"label":"Assessment, not proof","provider":"anthropic","model":"claude-opus-5-5","state":"done","findings":[],"dropped":0}',
    ),
  );

  const calls = JSON.parse(
    "[" + readFileSync(requests, "utf8").trim().replaceAll("\n", ",") + "]",
  );

  for (const call of (assert.equal(calls.length, 2), calls)) {
    assert.equal(call.url, "https://api.anthropic.com/v1/messages");
    assert.equal(call.headers["x-api-key"], "test-private-key");
  }

  const unavailable = run("anthropic", true);
  const { reason } = unavailable.assessment;
  assert.ok(reason.length <= 200);
  assert.deepEqual(
    unavailable.assessment,
    JSON.parse(
      `{"label":"Assessment, not proof","provider":"anthropic","model":"claude-opus-5-5","state":"unavailable","reason":${JSON.stringify(reason)}}`,
    ),
  );

  const proof = (out: string) =>
    "report.json report.md catalogue.json"
      .split(" ")
      .map((file) => readFileSync(path.join(out, file), "utf8"));

  assert.deepEqual(proof(done.out), proof(unavailable.out));
});

test("claims keep head citations, ignore executable drivers and never alter proof", (t) => {
  const dir = tempDir(t, "claims-");
  const refs = unchangedRefs();
  t.onTestFinished(() => rmSync(refs.repo, { recursive: true, force: true }));

  const git = (...args: string[]) =>
    String(execFileSync("git", ["-C", refs.repo, ...args])).trim();

  writeFileSync(path.join(refs.repo, "pay.ts"), "one\ntwo\nthree\n");
  writeFileSync(path.join(refs.repo, ".gitattributes"), "* diff=evil\n");
  git("config", "user.name", "t");
  git("config", "user.email", "t@t");
  git("add", ".");
  git("commit", "-qm", "head files");
  const head = git("rev-parse", "HEAD");
  const bare = path.join(dir, "repo.git");
  git("clone", "--bare", "-q", refs.repo, bare);

  const read = (...args: string[]) =>
    String(execFileSync("git", ["--git-dir", bare, ...args])).trim();

  const marker = path.join(dir, "executed");

  for (const setting of ["diff.external", "diff.evil.textconv"])
    read("config", setting, `touch ${marker}`);
  read("read-tree", head);
  read(
    "update-index",
    "--add",
    "--cacheinfo",
    `120000,${git("rev-parse", "HEAD:pay.ts")},link`,
  );
  read("update-index", "--add", "--cacheinfo", `160000,${head},sub`);
  const tree = read("write-tree");
  const capture = path.join(dir, "capture.json");
  writeFileSync(
    capture,
    `{"schemaVersion":1,"base":{"ref":"${refs.args[3]}","tests":[]},"head":{"ref":"${tree}","tests":[]},"testChanges":[],"diffs":[],"prBody":"Adds a check"}`,
  );
  const requests = path.join(dir, "requests.jsonl");
  const stub = path.join(dir, "stub.mjs");

  const finding = JSON.parse(
    '{"question":"claim","quote":"Adds a check","answer":"no","confidence":80,"reasons":"The check is absent.","citations":[{"path":"pay.ts","line":3}]}',
  );

  let count = 0;

  const run = (agent: string, unreadable = false, anthropic = false) => {
    writeFileSync(requests, "");
    writeFileSync(
      stub,
      `import { appendFileSync } from 'node:fs';
import assert from 'node:assert/strict';
globalThis.fetch = async (url, init) => {
 const body = JSON.parse(init.body); appendFileSync(${JSON.stringify(requests)}, JSON.stringify({url, body, headers: init.headers})+'\\n');
 const claim = (body.text?.format.name === 'behaviorproof_claims' || body.system?.startsWith('Answer two questions'));
 if (claim) {
  const input = JSON.parse(body.input ?? body.messages[0].content); assert.equal(input.untrustedPrBody, 'Adds a check'); assert.match(input.untrustedDiff, /\\+three/); assert.ok(!JSON.stringify(body).includes('test-claim-key'));
 }
 const finding = ${JSON.stringify(finding)};
 const findings = [finding, ...['missing','link','sub'].map(path => ({...finding,citations:[{path,line:1}]})), {...finding,citations:[{path:'pay.ts',line:999}]}];
 const text = claim ? ${unreadable} ? 'test-claim-key unreadable' : JSON.stringify({findings}) : JSON.stringify({behaviours:[],gaps:[],intentReviews:[]});
 if (body.messages) return new Response(JSON.stringify({content:[{type:'text',text}]}));
 return new Response(JSON.stringify({output:[{type:'message',content:[{type:'output_text',text}]}]}));
};`,
    );
    const out = path.join(dir, `out-${count++}`);

    const args = [
      "--capture",
      capture,
      "--out",
      out,
      "--cwd",
      dir,
      "--agent",
      agent,
      "--repository",
      bare,
      "--base",
      refs.args[3]!,
      "--head",
      tree,
    ];

    const result = spawnSync(
      process.execPath,
      ["--import", "tsx", "--import", stub, "src/cli.ts", "report", ...args],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          BEHAVIORPROOF_PROVIDER: anthropic ? "anthropic" : "openai",
          BEHAVIORPROOF_MODEL: "",
          ANTHROPIC_API_KEY: "test-anthropic-key",
          OPENAI_API_KEY: "test-claim-key",
        },
      },
    );

    assert.equal(result.status, 0, result.stderr);

    for (const text of [
      result.stdout,
      result.stderr,
      ...readdirSync(out).map((file) =>
        readFileSync(path.join(out, file), "utf8"),
      ),
    ])
      assert.ok(!text.includes("test-claim-key"));

    const outputs = ["report.json", "report.md", "catalogue.json"].map((file) =>
      readFileSync(path.join(out, file), "utf8"),
    );

    return { out, outputs };
  };

  let done!: ReturnType<typeof run>;

  const trace = gitReads(() => {
    done = run("required");
  });

  const assessment = JSON.parse(
    readFileSync(path.join(done.out, "assessment.json"), "utf8"),
  );

  const expected = `{"label":"Assessment, not proof","provider":"openai","model":"gpt-5.4","state":"done","findings":[${JSON.stringify(finding)}],"dropped":4}`;
  assert.deepEqual(assessment, JSON.parse(expected));
  assert.ok(trace.ran.some((line) => line.includes("--no-renames")));
  assert.equal(existsSync(marker), false);
  const unavailable = run("required", true);
  assert.deepEqual(unavailable.outputs, done.outputs);

  const { reason } = JSON.parse(
    readFileSync(path.join(unavailable.out, "assessment.json"), "utf8"),
  );

  assert.ok(reason.length <= 200);

  const readAssessment = (out: string) =>
    JSON.parse(readFileSync(path.join(out, "assessment.json"), "utf8"));

  assert.deepEqual(
    readAssessment(unavailable.out),
    JSON.parse(
      `{"label":"Assessment, not proof","provider":"openai","model":"gpt-5.4","state":"unavailable","reason":${JSON.stringify(reason)}}`,
    ),
  );
  const anthropic = run("required", false, true);
  assert.deepEqual(readAssessment(anthropic.out), {
    ...assessment,
    ...JSON.parse('{"provider":"anthropic","model":"claude-opus-5-5"}'),
  });

  for (const request of readFileSync(requests, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line))) {
    assert.equal(request.url, "https://api.anthropic.com/v1/messages");
    assert.equal(request.headers["x-api-key"], "test-anthropic-key");
  }

  const off = run("none");
  assert.equal(existsSync(path.join(off.out, "assessment.json")), false);
  assert.equal(readFileSync(requests, "utf8"), "");
  assert.deepEqual(run("none", true).outputs, off.outputs);
});
