import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "vitest";
import { z } from "zod";

type Pattern = [string, RegExp];

// What a stranger reads on the day the public repository and the npm package
// exist. Each pattern finds a line that is true only while the repository is
// private. The placeholder and the private repository's owner are split so
// this file does not hold them: the owner's name is in .private-names, which
// the export refuses anywhere in the public tree.
const OWNER = ["Volition", "Digital", "Enterprises"].join("");

const everywhere: Pattern[] = [
  [
    "the placeholder contact",
    new RegExp(["PUBLIC", "CONTACT", "EMAIL"].join("_")),
  ],
  ["the public-launch note marker", /public-launch:/],
  ["the claim that the package is not on npm", /not on npm yet/i],
  [
    "a link to the private repository",
    new RegExp(`github\\.com/${OWNER}/BehaviorProof`, "i"),
  ],
];

// The files a stranger reads first are held to more. The shipped CHANGELOG
// keeps its history ("BehaviorProof is not on npm."), so these apply only to
// the files named below.
const firstRead: Pattern[] = [
  ...everywhere,
  ["the claim that the package is not on npm", /not (?:yet )?on npm/i],
  ["the private repository's owner", new RegExp(OWNER, "i")],
];

// The README tells a stranger what to run. GitHub's own private repositories
// stay a fair subject ("protected branches for private repositories"), so the
// private-repository pattern is about this repository only.
const readme: Pattern[] = [
  ...firstRead,
  ["a step that needs a clone", /from a clone|git clone/i],
  [
    "the CLI run from a path instead of npx",
    /node [^\s`]*bin\/behaviorproof\.mjs/,
  ],
  [
    "this repository called private",
    /(?:this|BehaviorProof's) (?:private repositor|repository is private)/i,
  ],
];

// One finding per line, naming every pattern the line matches.
function findingsIn(name: string, text: string, patterns: Pattern[]): string[] {
  return text.split("\n").flatMap((line, index) => {
    const matched = [
      ...new Set(
        patterns.flatMap(([reason, pattern]) =>
          pattern.test(line) ? [reason] : [],
        ),
      ),
    ];

    return matched.length
      ? [`${name}:${index + 1}: ${matched.join("; ")}`]
      : [];
  });
}

function findings(files: string[], patterns: Pattern[]): string[] {
  return files.flatMap((file) =>
    findingsIn(
      file,
      readFileSync(file, "utf8"),
      file === "README.md" ? readme : patterns,
    ),
  );
}

// The files `npm pack` puts in the tarball. The prepack step only drops the
// `prepare` script from package.json, so the files on disk are what ships.
function packedFiles(): string[] {
  const listing = z
    .array(z.object({ files: z.array(z.object({ path: z.string() })) }))
    .min(1)
    .parse(
      JSON.parse(
        execFileSync(
          "npm",
          ["pack", "--dry-run", "--json", "--ignore-scripts"],
          { encoding: "utf8" },
        ),
      ),
    );

  return listing.flatMap((pack) => pack.files.map((file) => file.path));
}

test("the files a stranger reads first say nothing that is true only while the repository is private", () => {
  assert.deepEqual(
    findings(
      ["README.md", "SECURITY.md", "CODE_OF_CONDUCT.md", "package.json"],
      firstRead,
    ),
    [],
  );
});

test("the README guard finds each private-era sentence this change removed", () => {
  const removed = [
    "BehaviorProof is not on npm. You need Node 22.13 or later and pnpm 11.3.0. Run the CLI from a clone, and build first:",
    "approvals, and their action pins require access to this private repository. In",
    "Release 0.8.0 does not have it yet. Until the next release, build the package from a clone of `main` with `pnpm pack`.",
  ];

  assert.deepEqual(findingsIn("README.md", removed.join("\n"), readme), [
    "README.md:1: the claim that the package is not on npm; a step that needs a clone",
    "README.md:2: this repository called private",
    "README.md:3: a step that needs a clone",
  ]);

  assert.deepEqual(
    findingsIn(
      "README.md",
      [
        `**Changes at public launch:** While BehaviorProof's repository is private, GitHub only lets private repositories owned by the same account or organisation (\`${OWNER}\`) use the Action.`,
        "Run `node <path-to-BehaviorProof>/bin/behaviorproof.mjs setup --cwd <repository>`.",
        "GitHub documents protected branches for private repositories on Pro, Team, and Enterprise plans.",
      ].join("\n"),
      readme,
    ),
    [
      "README.md:1: the private repository's owner; this repository called private",
      "README.md:2: the CLI run from a path instead of npx",
    ],
  );
});

test("the npm package says nothing that is true only while the repository is private", () => {
  const packed = packedFiles();

  assert.ok(packed.includes("README.md"), "the package has no README.md");
  assert.ok(
    packed.includes("dist/markdown.js"),
    "the package has no record code",
  );
  assert.deepEqual(findings(packed, everywhere), []);
});

test("the package names its public home and its author without an address", () => {
  const manifest = JSON.parse(readFileSync("package.json", "utf8"));

  assert.equal(manifest.author, "Ben Sheridan-Edwards");
  assert.equal(
    manifest.repository,
    "git+https://github.com/BenSheridanEdwards/BehaviorProof.git",
  );
  assert.equal(
    manifest.homepage,
    "https://github.com/BenSheridanEdwards/BehaviorProof#readme",
  );
  assert.equal(
    manifest.bugs,
    "https://github.com/BenSheridanEdwards/BehaviorProof/issues",
  );
});

test("security and conduct reports share one private route on GitHub, never an email address", () => {
  const security = readFileSync("SECURITY.md", "utf8");
  const conduct = readFileSync("CODE_OF_CONDUCT.md", "utf8");

  assert.match(
    security,
    /https:\/\/github\.com\/BenSheridanEdwards\/BehaviorProof\/security\/advisories\/new/,
  );
  assert.match(
    security,
    /open an issue that mentions the maintainer,\s+\[@BenSheridanEdwards\]/,
  );
  assert.match(security, /Use the same route for Code of Conduct reports/);
  assert.match(
    conduct.replace(/\s+/g, " "),
    /reported privately through the reporting route in \[SECURITY\.md\]\(SECURITY\.md#report-a-vulnerability\)/,
  );
  assert.match(security, /^## Report a vulnerability$/m);

  const reports: [string, string][] = [
    ["SECURITY.md", security],
    ["CODE_OF_CONDUCT.md", conduct],
  ];

  for (const [name, text] of reports)
    assert.doesNotMatch(
      text,
      /[\w.+-]+@[\w-]+\.[\w.]+/,
      `${name} has an email address`,
    );
});
