export interface FilePlan {
  path: string;
  text: string;
  state: "write" | "unchanged" | "kept";
}

export function planFiles(
  shipped: Record<string, string>,
  existing: Record<string, string>,
): FilePlan[] {
  return Object.entries(shipped).map(([path, text]) => ({
    path,
    text,
    state:
      existing[path] === undefined
        ? "write"
        : existing[path] === text
          ? "unchanged"
          : "kept",
  }));
}

export function renderSetup(plans: FilePlan[]): string {
  return (
    plans
      .map((plan) => {
        if (plan.state === "write") return `+ wrote ${plan.path}`;

        if (plan.state === "unchanged") return `= unchanged ${plan.path}`;

        return `~ kept ${plan.path} (differs from the shipped copy)`;
      })
      .join("\n") +
    "\n= Next: Review the workflows before committing; in the report workflow, rename or remove the Tests workflow, test-results and behaviorproof-coverage artifact settings as its comments explain.\n"
  );
}

export function withPointer(
  text: string,
  skillsFolder = ".agents/skills",
): string {
  const block = `<!-- behaviorproof:start -->\n- Pull requests get a BehaviorProof record. Declare user-visible behaviour changes under \`## Behaviour changes\` in the PR body as Given/When/Then, or \`None\`. Settings: [\`.behaviorproof/config.json\`](.behaviorproof/config.json). Skills: \`${skillsFolder}/\` (\`behaviorproof-*\`).\n<!-- behaviorproof:end -->`;

  const pattern =
    /<!-- behaviorproof:start -->[\s\S]*?<!-- behaviorproof:end -->/;

  return pattern.test(text)
    ? text.replace(pattern, block)
    : `${text}${text.endsWith("\n") ? "" : "\n"}${block}\n`;
}

export function assessmentSetupLines(assessment?: {
  enabled: boolean;
  provider?: "openai" | "anthropic";
}): string {
  if (assessment?.enabled) {
    const name = assessment.provider === "anthropic" ? "Anthropic" : "OpenAI";

    const model =
      assessment.provider === "anthropic" ? "claude-opus-5-5" : "gpt-5.4";

    return `= Behaviour assessment is on with ${name} (${model}); sends the PR description and the diff to ${name}.\n`;
  }

  return "= Behaviour assessment is off.\n= To turn it on, set assessment.enabled and assessment.provider in .behaviorproof/config.json and add the provider's key as a repository secret or in gitignored .behaviorproof/local.json; sends the PR description and the diff to that provider when on.\n";
}
