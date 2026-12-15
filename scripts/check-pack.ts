// behaviorproof-local
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { z } from "zod";

const from = process.argv.indexOf("--from");

const raw =
  from < 0
    ? execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], {
        encoding: "utf8",
      })
    : readFileSync(process.argv[from + 1] ?? "", "utf8");

const listing = z
  .array(z.object({ files: z.array(z.object({ path: z.string() })) }))
  .min(1)
  .parse(JSON.parse(raw));

const packed = new Set(
  listing.flatMap((pack) => pack.files.map((file) => file.path)),
);

const required = new Set([
  "action.yml",
  "capture/action.yml",
  "bin/behaviorproof.mjs",
]);

const tracked = execFileSync(
  "git",
  ["ls-files", "-z", "dist/*.js", "dist/**/*.js"],
  { encoding: "utf8" },
);

for (const file of tracked.split("\0").filter(Boolean)) required.add(file);

const sources = [
  "action.yml",
  "capture/action.yml",
  ...readdirSync("bin")
    .filter((name) => name.endsWith(".mjs"))
    .map((name) => `bin/${name}`),
];

for (const source of sources) {
  for (const match of readFileSync(source, "utf8").matchAll(
    /(?:\.\.\/)?dist\/[\w./-]+\.js/g,
  ))
    required.add(match[0].replace(/^\.\.\//, ""));
}

const missing = [...required].filter((file) => !packed.has(file));

if (missing.length) {
  console.error(`Pack is missing:\n${missing.join("\n")}`);
  process.exitCode = 1;
} else console.log(`pack:check: checked ${required.size} required files.`);
