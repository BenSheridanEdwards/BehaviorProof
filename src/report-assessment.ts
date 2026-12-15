import type { ClaimAssessment } from "./types.js";
import { inlineCode } from "./markdown.js";

// Assessment text is untrusted prose. Escape code spans as well as links.
function text(value: string): string {
  const singleLine = value.replace(/\s+/g, " ").trim();

  const bounded =
    singleLine.length > 400 ? `${singleLine.slice(0, 399)}…` : singleLine;

  return bounded
    .replace(/[\\`*_[\]<>|~]/g, "\\$&")
    .replaceAll("://", "\\://")
    .replace(/(www)\./gi, "$1\\.")
    .replaceAll("@", "@\u200b")
    .replace(/#(?=\d)/g, "#\u200b")
    .replace(/\b(GH)-(?=\d)/gi, "$1\u200b-")
    .replace(/\b[0-9a-f]{7,40}\b/gi, (hex) =>
      /\d/.test(hex) && /[a-f]/i.test(hex)
        ? `${hex[0]}\u200b${hex.slice(1)}`
        : hex,
    );
}

export function renderAssessment(assessment?: ClaimAssessment): string {
  if (!assessment) return "";

  const opening = `Assessment, not proof. ${text(assessment.provider)} ${text(assessment.model)} read the diff and the PR description. It never changes the status.`;

  if (assessment.state !== "done")
    return `\n### 🧭 Assessment\n\n${opening}\n\n${assessment.state}: ${text(assessment.reason)}.\n`;

  const count = assessment.findings.length;
  const heading = `### 🧭 Assessment${count ? ` — ${count}` : ""}`;

  const findings = assessment.findings.map((finding) => {
    const subject =
      finding.question === "claim"
        ? `“${text(finding.quote!)}”`
        : "The description does not say this change.";

    const citations = finding.citations
      .map(({ path, line }) => `\`${inlineCode(`${path}:${line}`)}\``)
      .join(", ");

    return `- ${finding.answer} · ${finding.confidence}% · ${subject} — ${text(finding.reasons)} ${citations}`;
  });

  const dropped = assessment.dropped
    ? `${assessment.dropped} ${assessment.dropped === 1 ? "finding dropped because its citation did" : "findings dropped because their citation did"} not resolve.`
    : "";

  return `\n${[heading, opening, findings.join("\n"), dropped].filter(Boolean).join("\n\n")}\n`;
}
