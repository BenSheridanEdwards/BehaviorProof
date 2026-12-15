/** The message for a --cwd folder that does not exist. */
export declare function missingFolder(folder: string): string;
/**
 * The message when git cannot be started in `folder`. Only ENOENT means git
 * itself is missing: the folder was found to exist before git was started.
 */
export declare function gitStartFailure(folder: string, error: {
    code?: string;
    message: string;
}): string;
/** The message for a folder that is not inside a Git repository. */
export declare function notRepository(folder: string): string;
/**
 * Whether the run is in CI: `CI` or `GITHUB_ACTIONS` set to anything but
 * empty, "false" or "0". A run in CI always has a description, empty or not.
 */
export declare function runsInCi(env: Record<string, string | undefined>): boolean;
/** The message for a base Git cannot find. */
export declare function unresolvedBase(ref: string): string;
/** The message for a run with no base given and no default branch to use. */
export declare const NO_DEFAULT_BASE = "No --base was given, and BehaviorProof can't find a default branch to compare with. The base is the branch or commit your change will merge into, for example --base origin/main.";
/**
 * The base a capture with no --base compares with: the remote's recorded
 * default branch (`recorded`, such as "origin/main"), then origin/main,
 * origin/master, main and master, the first that names a commit.
 */
export declare function defaultBase(recorded: string | undefined, isCommit: (ref: string) => boolean): string | undefined;
export declare function chosenBaseNote(base: string): string;
/**
 * A note when tracked files have changes that are not committed. Capture
 * reads commits, so those changes are not in its record.
 */
export declare function uncommittedNote(files: number): string;
