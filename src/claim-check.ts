import { z } from "zod";

const fields = {
  answer: z.enum(["yes", "no", "not sure"]),
  confidence: z.number().int().min(0).max(100),
  reasons: z.string().min(1).max(300),
  citations: z
    .array(
      z.object({ path: z.string(), line: z.number().int().min(1) }).strict(),
    )
    .min(1)
    .max(5),
};

const response = z
  .object({
    findings: z.array(
      z.discriminatedUnion("question", [
        z
          .object({
            ...fields,
            question: z.literal("claim"),
            quote: z.string().min(1),
          })
          .strict(),
        z.object({ ...fields, question: z.literal("change") }).strict(),
      ]),
    ),
  })
  .strict();

export const claimJsonSchema: z.core.JSONSchema.JSONSchema =
  z.toJSONSchema(response);

const collapse = (text: string): string => text.replace(/\s+/g, " ").trim();
const answers = { no: 0, "not sure": 1, yes: 2 };

/** Check model findings against facts supplied by the head-tree reader. */
export function checkClaimFindings(
  raw: unknown,
  input: {
    prBody: string;
    headLines: (path: string) => number | undefined;
  },
) {
  const parsed = response.safeParse(raw);

  if (!parsed.success) throw new Error("Unreadable claim findings");

  const findings = parsed.data.findings.filter((finding) => {
    if (
      finding.question === "claim" &&
      (!collapse(finding.quote) ||
        !collapse(input.prBody).includes(collapse(finding.quote)))
    )
      return false;

    return finding.citations.every(({ path, line }) => {
      if (
        !path ||
        path.startsWith("/") ||
        path.includes("\\") ||
        Array.from(path).some(
          (character) => character <= "\u001f" || character === "\u007f",
        ) ||
        path.split("/").some((segment) => ["", ".", ".."].includes(segment))
      )
        return false;
      const count = input.headLines(path);

      return count !== undefined && line <= count;
    });
  });

  findings.sort((a, b) => {
    const left = a.citations[0];
    const right = b.citations[0];

    if (!left || !right) return 0;

    return (
      (a.question === b.question ? 0 : a.question === "claim" ? -1 : 1) ||
      answers[a.answer] - answers[b.answer] ||
      (left.path < right.path ? -1 : left.path > right.path ? 1 : 0) ||
      left.line - right.line
    );
  });

  const seen = new Set<string>();

  const kept = findings
    .filter((finding) => {
      const key = JSON.stringify(finding);

      if (seen.has(key)) return false;
      seen.add(key);

      return true;
    })
    .slice(0, 50);

  return { findings: kept, dropped: parsed.data.findings.length - kept.length };
}
