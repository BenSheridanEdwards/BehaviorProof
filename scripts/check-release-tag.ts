// behaviorproof-local
// The release workflow publishes only when the pushed tag is vX.Y.Z and
// X.Y.Z is the version in package.json. Run: node scripts/check-release-tag.ts v1.2.3
import { readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

const RELEASE_TAG = /^v(\d+\.\d+\.\d+)$/;

export function releaseTagProblem(tag: string, version: string): string {
  const match = RELEASE_TAG.exec(tag);

  if (!match)
    return `Refusing "${tag}": a release tag is v followed by three numbers, such as v1.2.3.`;

  if (match[1] !== version)
    return `Refusing ${tag}: package.json says ${version}. Tag the commit whose package.json says ${match[1]}, or push v${version}.`;

  return "";
}

function runCli(): void {
  const tag = process.argv[2] ?? "";

  // SAFETY: package.json is this repository's own manifest; a missing
  // version gives "undefined", which no tag matches.
  const { version } = JSON.parse(readFileSync("package.json", "utf8")) as {
    version: string;
  };

  const problem = releaseTagProblem(tag, String(version));

  if (problem) {
    console.error(problem);
    process.exitCode = 1;

    return;
  }

  console.log(`${tag} matches package.json version ${version}.`);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
) {
  runCli();
}
