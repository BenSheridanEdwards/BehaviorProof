// behaviorproof-local
// The git calls the diff gates share: each one compares HEAD with a base ref.
import { execFileSync } from "node:child_process";

export function git(...args: string[]): string {
  return execFileSync("git", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

// A file as it is at a ref, or undefined when the ref does not have it.
export function show(ref: string, file: string): string | undefined {
  try {
    return git("show", `${ref}:${file}`);
  } catch {
    return undefined;
  }
}

// The merge base with `base`, or undefined when git cannot find one.
export function mergeBaseWith(base: string): string | undefined {
  try {
    return git("merge-base", base, "HEAD").trim();
  } catch {
    return undefined;
  }
}
