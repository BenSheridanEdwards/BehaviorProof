import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";

const root = "tools/oxlint/anti-slop";
const header = "path\tsha256\tcommitted_lines\tupstream_lines\tupstream_sha256";
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const lines = z.coerce.number().int().positive();
const row = z.tuple([z.string().min(1), sha256, lines, lines, sha256]);

// Only regular files in this tree may be read. Never follow a symlink.
function filesIn(directory: string): string[] {
  return readdirSync(path.join(root, directory), {
    withFileTypes: true,
  }).flatMap((entry) => {
    const name = path.posix.join(directory, entry.name);

    if (entry.isDirectory()) return filesIn(name);

    if (entry.isFile()) return [name];
    throw new Error(`${name}: not a regular file or directory`);
  });
}

try {
  if (!lstatSync(root).isDirectory())
    throw new Error(`${root}: not a directory`);
  const files = new Set(filesIn(""));

  const [heading, ...entries] = readFileSync(
    path.join(root, "MANIFEST.tsv"),
    "utf8",
  )
    .trimEnd()
    .split("\n");

  if (heading !== header) throw new Error("MANIFEST.tsv: invalid header");

  const parsed = z
    .array(row)
    .min(1)
    .safeParse(entries.map((entry) => entry.split("\t")));

  if (!parsed.success) throw new Error("MANIFEST.tsv: Invalid rows");
  files.delete("MANIFEST.tsv");
  files.delete("UPSTREAM.md");
  const seen = new Set<string>();
  let complete = 0;
  let partial = 0;

  for (const [
    name,
    expected,
    committedLines,
    upstreamLines,
    upstreamHash,
  ] of parsed.data) {
    if (seen.has(name)) throw new Error(`${name}: duplicate row`);
    seen.add(name);

    // Membership in the walked tree also prevents manifest path traversal.
    if (!files.delete(name)) throw new Error(`${name}: missing file`);
    const bytes = readFileSync(path.join(root, name));
    const actual = createHash("sha256").update(bytes).digest("hex");

    if (actual !== expected) throw new Error(`${name}: sha256 differs`);
    const actualLines = bytes.toString("utf8").split("\n").length - 1;

    if (actualLines !== committedLines || committedLines > upstreamLines)
      throw new Error(`${name}: line count differs`);

    if (committedLines === upstreamLines) {
      if (actual !== upstreamHash)
        throw new Error(`${name}: upstream sha256 differs`);
      complete += 1;
    } else {
      partial += 1;
    }
  }

  if (files.size > 0)
    throw new Error(`${[...files].sort().join(", ")}: not in manifest`);
  console.log(`slop:vendor:check: ${complete} complete, ${partial} partial.`);
} catch (error) {
  console.error(
    `slop:vendor:check: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
}
