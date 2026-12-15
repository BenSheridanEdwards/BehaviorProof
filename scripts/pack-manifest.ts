import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { z } from "zod";

const backup = "node_modules/.cache/behaviorproof/package.json.orig";
const command = z.enum(["strip", "restore"]).parse(process.argv[2]);

if (command === "restore") {
  writeFileSync("package.json", readFileSync(backup));
  unlinkSync(backup);
} else {
  const original = readFileSync("package.json");

  const manifest = z
    .object({
      scripts: z.record(z.string(), z.string()),
    })
    .loose()
    .parse(JSON.parse(original.toString()));

  mkdirSync("node_modules/.cache/behaviorproof", { recursive: true });
  writeFileSync(backup, original, { flag: "wx" });
  delete manifest.scripts.prepare;
  writeFileSync("package.json", `${JSON.stringify(manifest, null, 2)}\n`);
}
