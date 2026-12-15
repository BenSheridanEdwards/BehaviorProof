// What a local capture tells its reader before it reads anything: which base
// it compares with when none is given, and that edits not yet committed are
// not part of the record. The CLI reads the repository; this module only
// chooses and words. Neither changes what capture writes.

const BASE_ADVICE =
  "The base is the branch or commit your change will merge into, for example --base origin/main.";

const FOLDER_ADVICE =
  "Run capture in your repository, or give its folder with --cwd.";

/** The message for a --cwd folder that does not exist. */
export function missingFolder(folder: string): string {
  return `The folder "${folder}" does not exist. ${FOLDER_ADVICE}`;
}

/** The message when git itself cannot be started. */
const GIT_NOT_FOUND =
  "Git is not installed, or it is not on your PATH, so BehaviorProof can't run it.";

/**
 * The message when git cannot be started in `folder`. Only ENOENT means git
 * itself is missing: the folder was found to exist before git was started.
 */
export function gitStartFailure(
  folder: string,
  error: { code?: string; message: string },
): string {
  if (error.code === "ENOENT") return GIT_NOT_FOUND;

  if (error.code === "ENOTDIR")
    return `The path "${folder}" given to --cwd is a file, not a folder. ${FOLDER_ADVICE}`;

  return `Git could not be started in the folder "${folder}": ${error.message}`;
}

/** The message for a folder that is not inside a Git repository. */
export function notRepository(folder: string): string {
  return `The folder "${folder}" is not a Git repository. ${FOLDER_ADVICE}`;
}

/**
 * Whether the run is in CI: `CI` or `GITHUB_ACTIONS` set to anything but
 * empty, "false" or "0". A run in CI always has a description, empty or not.
 */
export function runsInCi(env: Record<string, string | undefined>): boolean {
  return [env.CI, env.GITHUB_ACTIONS].some(
    (value) =>
      value !== undefined &&
      !["", "false", "0"].includes(value.trim().toLowerCase()),
  );
}

/** The message for a base Git cannot find. */
export function unresolvedBase(ref: string): string {
  return `Git can't find the base "${ref}". ${BASE_ADVICE}`;
}

/** The message for a run with no base given and no default branch to use. */
export const NO_DEFAULT_BASE = `No --base was given, and BehaviorProof can't find a default branch to compare with. ${BASE_ADVICE}`;

// Tried in order after the remote's recorded default. The remote's branches
// come first, because a local main may be behind it.
const FALLBACK_BASES = ["origin/main", "origin/master", "main", "master"];

/**
 * The base a capture with no --base compares with: the remote's recorded
 * default branch (`recorded`, such as "origin/main"), then origin/main,
 * origin/master, main and master, the first that names a commit.
 */
export function defaultBase(
  recorded: string | undefined,
  isCommit: (ref: string) => boolean,
): string | undefined {
  return [...(recorded ? [recorded] : []), ...FALLBACK_BASES].find(isCommit);
}

export function chosenBaseNote(base: string): string {
  return `No --base given, so BehaviorProof compares this change with ${base}. Use --base to choose another.\n`;
}

/**
 * A note when tracked files have changes that are not committed. Capture
 * reads commits, so those changes are not in its record.
 */
export function uncommittedNote(files: number): string {
  if (!files) return "";

  const subject =
    files === 1 ? "1 file has changes" : `${files} files have changes`;

  return `${subject} that are not committed. BehaviorProof compares commits, so those changes are not in this record. Commit them and run capture again to include them.\n`;
}
