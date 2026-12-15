import assert from "node:assert/strict";
import { test } from "vitest";
import { checkClaimFindings } from "../src/index.js";

const finding = {
  question: "claim",
  quote: "Adds a check",
  answer: "no",
  confidence: 80,
  reasons: "The check is missing.",
  citations: [{ path: "src/a.ts", line: 2 }],
};

const input = {
  prBody: "Adds  a\ncheck",
  headLines: (path: string) => (path === "src/a.ts" ? 2 : undefined),
};

test("a finding with real head lines and a matching quote is kept unchanged", () => {
  assert.deepEqual(checkClaimFindings({ findings: [finding] }, input), {
    findings: [finding],
    dropped: 0,
  });
});

test("one bad citation or absent quote drops the whole finding", () => {
  for (const path of [
    "../x",
    "/etc/passwd",
    "a\\b",
    "missing",
    "a/../x",
    "src/a.ts\nHEAD:secret",
    "./src/a.ts",
    "src//a.ts",
  ]) {
    assert.equal(
      checkClaimFindings(
        {
          findings: [
            {
              ...finding,
              citations: [...finding.citations, { path, line: 1 }],
            },
          ],
        },
        {
          ...input,
          headLines: (candidate: string) => {
            assert.ok(["src/a.ts", "missing"].includes(candidate));

            return candidate === "missing" ? undefined : 2;
          },
        },
      ).dropped,
      1,
    );
  }

  for (const change of [
    { citations: [{ path: "src/a.ts", line: 3 }] },
    { quote: "Not in the body" },
  ]) {
    assert.deepEqual(
      checkClaimFindings({ findings: [{ ...finding, ...change }] }, input),
      { findings: [], dropped: 1 },
    );
  }
});

test("an invalid shape makes the whole response unreadable", () => {
  for (const change of [
    { question: "change" },
    { quote: undefined },
    { answer: "supported" },
    { confidence: 101 },
    { confidence: 0.5 },
    { reasons: "" },
    { citations: Array(6).fill(finding.citations[0]) },
    ...[0, -1, 1.5].map((line) => ({
      citations: [{ path: "src/a.ts", line }],
    })),
    { label: "Proof" },
    { status: "pass" },
  ]) {
    assert.throws(
      () =>
        checkClaimFindings({ findings: [{ ...finding, ...change }] }, input),
      Error,
    );
  }
});

test("findings sort by question, answer and first citation", () => {
  const change = {
    question: "change",
    answer: finding.answer,
    confidence: finding.confidence,
    reasons: finding.reasons,
    citations: finding.citations,
  };

  const findings = [
    { ...change, question: "change" },
    { ...finding, answer: "yes" },
    { ...finding, answer: "not sure" },
    finding,
    { ...finding, citations: [{ path: "src/a.ts", line: 1 }] },
  ];

  assert.deepEqual(checkClaimFindings({ findings }, input).findings, [
    findings[4],
    finding,
    findings[2],
    findings[1],
    findings[0],
  ]);
});

test("whitespace-only quotes are dropped for text and empty descriptions", () => {
  for (const prBody of ["A description", ""]) {
    for (const quote of [" ", "\n\t"]) {
      assert.deepEqual(
        checkClaimFindings(
          { findings: [{ ...finding, quote }] },
          { ...input, prBody },
        ),
        { findings: [], dropped: 1 },
      );
    }
  }
});

test("exact duplicate findings merge before the 50-finding cap", () => {
  const distinct = Array.from({ length: 51 }, (_, i) => ({
    ...finding,
    reasons: `Reason ${i}`,
    citations: [{ path: "src/a.ts", line: i + 1 }],
  }));

  const raw = [distinct[50], ...distinct.slice(0, 50).reverse(), distinct[0]];
  assert.deepEqual(
    checkClaimFindings({ findings: raw }, { ...input, headLines: () => 51 }),
    {
      findings: distinct.slice(0, 50),
      dropped: 2,
    },
  );
});
