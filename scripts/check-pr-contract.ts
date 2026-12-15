// behaviorproof-local
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const base = process.env.PR_BASE_SHA ?? "";

export const CHECKS = [
  { name: "up-to-date", command: ["sh", "scripts/require-up-to-date-main.sh"] },
  {
    name: "signoff",
    command: ["pnpm", "exec", "tsx", "scripts/check-signoff.ts", base],
  },
  { name: "changelog", command: ["pnpm", "run", "changelog:check", base] },
  { name: "dependency-adr", command: ["pnpm", "run", "deps:check", base] },
];

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (!/^[a-f0-9]{40}$/i.test(base)) {
    console.error("PR_BASE_SHA must be 40 hexadecimal characters.");
    process.exitCode = 1;
  } else {
    const results = CHECKS.map(({ name, command }) => {
      console.log(`::group::${name}`);

      const result = spawnSync(command[0]!, command.slice(1), {
        stdio: "inherit",
        env: process.env,
      });

      if (result.error) console.error(result.error.message);
      console.log("::endgroup::");

      return { name, command, code: result.status ?? 1 };
    });

    for (const { name, code } of results) {
      console.log(code === 0 ? `✓ ${name}` : `✗ ${name}: exit ${code}`);
    }

    if (process.env.GITHUB_STEP_SUMMARY) {
      appendFileSync(
        process.env.GITHUB_STEP_SUMMARY,
        "| Check | Result | Command |\n| --- | --- | --- |\n" +
          results
            .map(
              ({ name, code, command }) =>
                `| ${name} | ${code === 0 ? "✓" : "✗"} | \`${command.join(" ")}\` |\n`,
            )
            .join(""),
      );
    }

    if (results.some(({ code }) => code !== 0)) process.exitCode = 1;
  }
}
