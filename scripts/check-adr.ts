import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

function checkSections(text: string): string[] {
  const lines = text.split("\n");
  const visible: string[] = [];
  let fence = "";

  for (const line of lines) {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];

    if (marker && !fence) fence = marker;
    else if (marker && marker[0] === fence[0] && marker.length >= fence.length)
      fence = "";
    else if (!fence) visible.push(line);
  }

  const body = visible.join("\n");

  const headings = [
    ...body.matchAll(/^## (Context|Decision|Consequences)[ \t]*$/gm),
  ];

  const failures: string[] = [];

  for (const title of ["Context", "Decision", "Consequences"]) {
    const heading = headings.find((match) => match[1] === title);

    if (!heading) failures.push(title + " section is missing");
    else {
      const rest = body
        .slice(heading.index + heading[0].length)
        .split(/^#{1,6} /m)[0];

      if (!rest?.trim()) failures.push(title + " section needs text");
    }
  }

  if (
    headings.map((match) => match[1]).join(",") !==
    "Context,Decision,Consequences"
  )
    failures.push(
      "sections must appear once in Context, Decision, Consequences order",
    );

  return failures;
}

function checkDate(front: string): string[] {
  const date = /^date: (\d{4}-\d{2}-\d{2})$/m.exec(front)?.[1];

  if (
    !date ||
    Number.isNaN(Date.parse(date)) ||
    new Date(date).toISOString().slice(0, 10) !== date
  )
    return ["date must be a real YYYY-MM-DD date"];

  return [];
}

function checkRecord(
  text: string,
  number: string,
  numbers: string[],
): string[] {
  const errors: string[] = [];
  const front = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text)?.[1];

  if (!front) errors.push("front matter must start at byte 0");

  const status = /^status: (proposed|accepted|superseded|deprecated)$/m.exec(
    front ?? "",
  )?.[1];

  if (!status)
    errors.push("status must be proposed, accepted, superseded or deprecated");
  errors.push(...checkDate(front ?? ""));

  if (status === "superseded") {
    const replacement = /^superseded-by: (\d{4})$/m.exec(front ?? "")?.[1];

    if (
      !replacement ||
      replacement === number ||
      !numbers.includes(replacement)
    )
      errors.push("superseded-by must name an existing replacement ADR");
  } else
    errors.push(...checkSections(text.slice(front ? front.length + 8 : 0)));

  return errors;
}

export function checkAdrs(files: { name: string; text: string }[]): string[] {
  const records = files.filter(
    (file) => file.name.endsWith(".md") && file.name !== "README.md",
  );

  const numbers = records.map((file) => file.name.slice(0, 4));

  return records.flatMap(({ name, text }) => {
    const errors: string[] = [];

    if (!/^\d{4}-[a-z0-9-]+\.md$/.test(name))
      return [name + ": use the NNNN-slug.md name"];
    const number = name.slice(0, 4);

    if (numbers.filter((value) => value === number).length > 1)
      errors.push("numbers must be unique");

    if (Number(number) < 14) return errors.map((error) => name + ": " + error);
    errors.push(...checkRecord(text, number, numbers));

    return errors.map((error) => name + ": " + error);
  });
}

export function main(dir = ".agents/adr"): number {
  const errors = checkAdrs(
    readdirSync(dir).map((name) => ({
      name,
      text: readFileSync(join(dir, name), "utf8"),
    })),
  );

  for (const error of errors) console.error(error);

  return errors.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.exitCode = main(process.argv[2]);
