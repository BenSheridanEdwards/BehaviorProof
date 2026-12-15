import eslint from "@eslint/js";
import { readdirSync } from "node:fs";
import tseslint from "typescript-eslint";
import oxlint from "eslint-plugin-oxlint";

// Each module in src/ has one role, and a role imports by value only the roles
// it allows. Type-only imports cross freely: they carry no runtime coupling.
// The pipeline runs capture -> policy -> report, so a stage never imports a
// later one. ADR 0016.
const roles = {
  // The CLI and the package entry wire every stage together.
  entry: ["cli", "index", "claim-request", "cli-output", "cli-coverage"],
  // The agent kit is shipped to consumers whole.
  kit: [
    "setup",
    "agent-kit/check-agents-source",
    "agent-kit/init-agents",
    "agent-kit/skeletons",
    "agent-kit/skills",
  ],
  // Model output reaches policy only through the entry's wiring. ADR 0002.
  model: ["openai-reviewer", "model-call"],
  report: [
    "report",
    "report-headline",
    "report-attribution",
    "report-scope",
    "report-compact",
    "report-code",
    "report-assessment",
    "report-wording",
    "report-catalogue",
    "code-kinds",
    "github-report",
    "inventory",
    "history",
    "compare",
    "script-record",
    "report-source",
    "report-removed",
    "report-caution",
  ],
  policy: [
    "claim-check",
    "policy",
    "declaration-proof",
    "record-metadata",
    "deterministic-reviewer",
    "outcome-polarity",
    "contract",
    "reach",
    "suite-summary",
    "literal-findings",
    "catalogue-reasons",
    "failure-reasons",
    "proposed-catalogue",
    "first-catalogue",
    "unbuilt",
  ],
  // Coverage evidence from CI informs the report; no gate reads it. ADR 0011.
  evidence: ["coverage"],
  // The shipped recorder and the builder that turns its recording into
  // coverage evidence. They run in the consumer's own test run. ADR 0023.
  recorder: [
    "playwright",
    "recording",
    "recording-lines",
    "recording-tools",
    "source-map",
  ],
  capture: [
    "capture",
    "capture-paths",
    "capture-script",
    "capture-modules",
    "capture-text",
    "capture-literals",
    "capture-static",
    "extract",
    "extract-source",
    "extract-waits",
    "extract-declarations",
    "extract-grade",
    "extract-assert-reads",
    "gherkin",
    "cucumber-results",
    "script-tests",
    "script-imports",
    "script-loaders",
    "script-functions",
    "script-assertions",
    "script-companions",
    "script-source",
    "unittest",
    "unittest-scan",
    "unittest-blocks",
    "unittest-phrases",
    "unittest-inspect",
    "unittest-conditions",
    "unittest-bindings",
    "unittest-flow",
    "unittest-helpers",
    "xcuitest",
    "xcuitest-support",
    "xcuitest-scan",
    "xcuitest-blocks",
    "xcuitest-phrases",
    "xcuitest-inspect",
    "xcuitest-helpers",
    "xcuitest-conditions",
    "xcuitest-bindings",
    "xcuitest-flow",
  ],
  // The runtime config reads the disk, so only the entry imports it.
  config: ["runtime-config"],
  // The run and artifact lookup gets its GitHub client from the action step, so only the entry imports it.
  lookup: ["run-artifact"],
  base: [
    "types",
    "english",
    "script-wording",
    "fact-proof",
    "test-evidence",
    "diff",
    "caps",
    "catalogue-change",
    "artifact",
    "results",
    "pr-body",
    "spec",
    "markdown",
    "unread-evidence",
    "capture-base",
  ],
};

const allows = {
  entry: Object.keys(roles),
  kit: ["kit"],
  model: ["base"],
  report: ["report", "policy", "evidence", "base"],
  policy: ["policy", "base"],
  evidence: ["base"],
  // The builder names tests by capture's test ID.
  recorder: ["recorder", "capture", "base"],
  capture: ["capture", "base"],
  config: ["base"],
  lookup: ["base"],
  base: ["base"],
};

// Only these modules touch the disk, run processes or open sockets.
const io = [
  "cli",
  "runtime-config",
  "capture",
  "agent-kit/init-agents",
  "claim-request",
  "cli-output",
  "cli-coverage",
  // The recorder writes each test's recording beside Playwright's output.
  "playwright",
];

// Only model-call calls the network.
const network = ["model-call"];

const ioModules = [
  "fs",
  "fs/promises",
  "child_process",
  "net",
  "http",
  "https",
];

const roleOf = new Map(
  Object.entries(roles).flatMap(([role, modules]) =>
    modules.map((module) => [module, role]),
  ),
);

// A module with no role would have no boundary, so lint refuses to start.
for (const file of readdirSync("src", { recursive: true })) {
  const module = String(file).replace(/\\/g, "/").replace(/\.ts$/, "");

  if (String(file).endsWith(".ts") && !roleOf.has(module))
    throw new Error(
      `src/${file} has no role in eslint.config.js. Add it to the roles table.`,
    );
}

// The import specifiers that reach `target` from `module`'s folder.
function specifiers(module, target) {
  const depth = module.split("/").length - 1;
  const prefix = depth === 0 ? "./" : "../".repeat(depth);

  return [`${prefix}${target}.js`, `${prefix}${target}`];
}

const boundaries = [...roleOf].map(([module, role]) => ({
  files: [`src/${module}.ts`],
  rules: {
    "@typescript-eslint/no-restricted-imports": [
      "error",
      {
        // A relative path that climbs out of src/ reaches the tests, the gate
        // scripts, the fixture or the build, none of which ship as source.
        patterns: [
          {
            regex: `^(\\.\\./){${module.split("/").length}}`,
            message:
              "src/ is the package: it never imports from test/, scripts/, fixture/ or dist/.",
          },
        ],
        paths: [
          ...[...roleOf]
            .filter(
              ([target, other]) =>
                !allows[role].includes(other) &&
                !(role === "model" && target === "model-call"),
            )
            .flatMap(([target, other]) =>
              specifiers(module, target).map((name) => ({
                name,
                allowTypeImports: true,
                message: `${/^[aeiou]/i.test(role) ? "An" : "A"} ${role} module may not import the ${other} module ${target}. See the roles table in eslint.config.js.`,
              })),
            ),
          ...(io.includes(module)
            ? []
            : ioModules.flatMap((name) =>
                [name, `node:${name}`].map((specifier) => ({
                  name: specifier,
                  message: `Only ${io.join(", ")} touch the disk or run processes. Pass data in instead.`,
                })),
              )),
        ],
      },
    ],
    "no-restricted-globals": [
      "error",
      ...(network.includes(module)
        ? []
        : [
            {
              name: "fetch",
              message: "Only model-call calls the network.",
            },
          ]),
    ],
  },
}));

export default tseslint.config(
  {
    ignores: [
      // Dagger generates its SDK; the module uses it unchanged.
      ".dagger/sdk/**",
      ".claude/worktrees/**",
      ".gitnexus/**",
      "dist/**",
      "node_modules/**",
      "docs/proof/**",
      "test-results/**",
      "playwright-report/**",
      // Keep upstream bytes intact; slop:vendor:check and review cover this tree.
      "tools/oxlint/anti-slop/**",
    ],
  },
  {
    // An exception to a rule lives in this file with its reason, never in an
    // inline comment. ADR 0012.
    linterOptions: {
      noInlineConfig: true,
      reportUnusedDisableDirectives: "error",
    },
    rules: {
      // Oxlint honours inline disable comments. An exception lives in
      // .oxlintrc.json with its reason (ADR 0012).
      "no-warning-comments": [
        "error",
        { terms: ["oxlint-disable", "oxlint-enable"], location: "start" },
      ],
    },
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.js", "**/*.mjs"],
    languageOptions: {
      globals: {
        process: "readonly",
        URL: "readonly",
      },
    },
  },
  {
    // The fixture's browser code runs in the page, not in Node.
    files: ["fixture/app/browser/**/*.js"],
    languageOptions: {
      globals: {
        document: "readonly",
        location: "readonly",
      },
    },
  },
  ...boundaries,
  // Oxlint runs these rules, so ESLint turns them off. ESLint keeps the role
  // walls (ADR 0016) and the inline-comment guard (ADR 0012).
  ...oxlint.buildFromOxlintConfigFile("./.oxlintrc.json"),
);
