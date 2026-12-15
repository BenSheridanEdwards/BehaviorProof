// behaviorproof-local
import { existsSync } from "node:fs";

const body = (process.env.ISSUE_BODY ?? "").replace(/<!--[^]*?-->/g, "");
const sections = new Map<string, string>();
let heading = "";

for (const line of body.split(/\r?\n/)) {
  const match = /^#{1,3}\s+(.+?)\s*$/.exec(line);

  if (match) {
    heading = /^#{2,3}\s/.test(line) ? (match[1] ?? "").toLowerCase() : "";
    sections.set(heading, "");
  } else {
    sections.set(heading, `${sections.get(heading) ?? ""}\n${line}`);
  }
}

const problems: string[] = [];

for (const name of ["Intent", "North-star goal", "Conflicts"]) {
  const answer = sections.get(name.toLowerCase())?.trim();

  if (!answer || answer === "_No response_") {
    problems.push(`${name} is empty and needs an answer.`);
  }
}

const conflicts = sections.get("conflicts")?.trim() ?? "";

const paths = [
  ...new Set(
    conflicts.match(/(?:docs\/prd|\.agents\/adr)\/[\w.-]+\.md\b/g) ?? [],
  ),
];

const prds = paths.filter((file) => file.startsWith("docs/prd/"));

if (
  conflicts &&
  conflicts !== "_No response_" &&
  !/^None\b/i.test(conflicts) &&
  paths.length === 0
) {
  problems.push("Conflicts names no PRD or ADR path that can be checked.");
}

for (const file of paths) {
  if (!existsSync(file))
    problems.push(`The conflict path ${file} does not exist.`);
}

if (
  prds.length &&
  !/https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:pull\/\d+\b|compare\/[^\s<>]+)/.test(
    conflicts,
  )
) {
  problems.push("The PRD diff is missing. Link a pull request or compare URL.");
}

const notes = prds.map(
  (file) =>
    `This change to ${file} needs the maintainer's sign-off before the code.`,
);

const comment =
  problems.length || notes.length
    ? ["<!-- issue-intent -->", ...problems, ...notes].join("\n\n")
    : null;

console.log(
  JSON.stringify({ label: problems.length ? "add" : "remove", comment }),
);
