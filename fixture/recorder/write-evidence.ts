import { execFileSync } from "node:child_process";
import { readFile, readdir, writeFile } from "node:fs/promises";
import config from "../../playwright.coverage.config.js";
import { buildEvidence, rawDumpSchema } from "./evidence.js";

const git = (...args: string[]) =>
  execFileSync("git", args, { encoding: "utf8" }).trim();
const commitSha = git("rev-parse", "HEAD");
if (
  process.env.BEHAVIORPROOF_HEAD_SHA &&
  process.env.BEHAVIORPROOF_HEAD_SHA !== commitSha
) {
  throw new Error("The checkout does not match BEHAVIORPROOF_HEAD_SHA");
}
const directory = "coverage/fixture";
const dumps = await Promise.all(
  (await readdir(`${directory}/raw`))
    .sort()
    .map(async (file) =>
      rawDumpSchema.parse(
        JSON.parse(await readFile(`${directory}/raw/${file}`, "utf8")),
      ),
    ),
);
const paths = git("ls-files", "-z")
  .split("\0")
  .filter((path) => /\.(?:[cm]?js|tsx?)$/.test(path));
const headFiles = Object.fromEntries(
  await Promise.all(
    paths.map(async (path) => [path, await readFile(path, "utf8")]),
  ),
);
const evidence = buildEvidence({
  commitSha,
  root: process.cwd(),
  origin: config.use!.baseURL!,
  headFile: (path) => headFiles[path],
  executions: config.projects!.map((project) => ({
    project: project.name!,
    shard: "1/1",
  })),
  dumps,
});
await writeFile(`${directory}/coverage.json`, JSON.stringify(evidence));
process.stdout.write(
  `Wrote ${directory}/coverage.json: ${evidence.tests.length} tests; complete=${evidence.complete}\n`,
);
