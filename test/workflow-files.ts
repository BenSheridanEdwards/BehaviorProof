import { existsSync, readdirSync, readFileSync } from "node:fs";

// The public repository is exported from a private one with `git archive`.
// Only these two workflows go with it. They run on GitHub's hosted runners.
// Every other file under .github/workflows/ belongs to the private repository
// and stays out of the export, so a test must not need one to pass there.
export const PUBLIC_WORKFLOWS = ["public-ci.yml", "public-release.yml"];

const DIR = ".github/workflows";

export type Workflow = { name: string; yaml: string };

// Every workflow in this copy of the repository.
export function workflowFiles(): Workflow[] {
  return readdirSync(DIR)
    .filter((name) => /\.ya?ml$/.test(name))
    .sort()
    .map((name) => ({ name, yaml: readFileSync(`${DIR}/${name}`, "utf8") }));
}

// The workflows only the private repository has.
export function privateWorkflows(): Workflow[] {
  return workflowFiles().filter(({ name }) => !PUBLIC_WORKFLOWS.includes(name));
}

// One of the private repository's own workflows, or undefined in the public
// copy. test/private-workflows.test.ts fails when one of them is missing here.
export function privateWorkflow(name: string): string | undefined {
  const file = `${DIR}/${name}`;

  return existsSync(file) ? readFileSync(file, "utf8") : undefined;
}
