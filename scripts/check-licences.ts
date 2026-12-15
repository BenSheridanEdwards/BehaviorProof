import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { z } from "zod";

type LicenceListingInput = z.infer<ReturnType<typeof z.json>>;

const packageSchema = z
  .object({
    name: z.string().min(1),
    license: z.string().optional(),
    versions: z.array(z.string()).optional(),
    paths: z.array(z.string()).optional(),
    author: z.string().optional(),
    homepage: z.string().optional(),
    description: z.string().optional(),
  })
  .strict();

const listingSchema = z.record(z.string(), z.array(packageSchema));

const allowed = new Set([
  "MIT",
  "Apache-2.0",
  "ISC",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "0BSD",
]);

function permits(expression: string): boolean {
  const tokens = expression.match(/\(|\)|[^\s()]+/g) ?? [];
  let position = 0;

  function atom(): boolean {
    const token = tokens[position++];

    if (!token || ["OR", "AND", ")"].includes(token))
      throw new Error("Missing licence");

    if (token !== "(") return allowed.has(token ?? "");
    const value = or();

    if (tokens[position++] !== ")") throw new Error("Unclosed expression");

    return value;
  }

  function and(): boolean {
    let value = atom();

    while (tokens[position] === "AND") {
      position++;
      const right = atom();
      value = value && right;
    }

    return value;
  }

  function or(): boolean {
    let value = and();

    while (tokens[position] === "OR") {
      position++;
      const right = and();
      value = value || right;
    }

    return value;
  }

  const value = or();

  return position === tokens.length && value;
}

export function checkLicences(listing: LicenceListingInput): string[] {
  const parsed = listingSchema.safeParse(listing);

  if (!parsed.success) return ["Runtime licence listing has an invalid shape."];
  const packages = Object.values(parsed.data).flat();

  if (!packages.length) return ["Runtime licence listing is empty."];

  return packages.flatMap((pkg) => {
    try {
      if (pkg.license && permits(pkg.license)) return [];
    } catch {
      // A malformed expression cannot establish an allowed licence.
    }

    return [
      `${pkg.name}: runtime licence ${pkg.license ?? "missing"} is not allowed.`,
    ];
  });
}

export function main(
  listing: LicenceListingInput,
  report: (message: string) => void = console.error,
): number {
  const failures = checkLicences(listing);

  for (const failure of failures) report(failure);

  return failures.length ? 1 : 0;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const result = spawnSync("pnpm", ["licenses", "list", "--prod", "--json"], {
    encoding: "utf8",
  });

  try {
    if (result.status !== 0)
      throw new Error(result.stderr || "pnpm licence listing failed");
    process.exitCode = main(JSON.parse(result.stdout));
  } catch (error) {
    console.error(`Cannot check runtime licences: ${String(error)}`);
    process.exitCode = 1;
  }
}
