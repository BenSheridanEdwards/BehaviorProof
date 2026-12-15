export type InitAgentsResult = {
    skillsFolder: string;
    written: string[];
    skipped: string[];
    entry: "AGENTS.md" | "CLAUDE.md" | "both";
};
/**
 * Install the agent kit into a consumer repository.
 *
 * Entry-file rule: edit the one that already exists, never both. A fresh
 * repository gets AGENTS.md and CLAUDE.md. When only one exists, that one is
 * written or left alone if preserve applies; the other is not created.
 */
export declare function initAgents(cwd: string): InitAgentsResult;
export declare function linkedPath(root: string, relative: string): boolean;
export declare function canInstallAgents(root: string): boolean;
export declare function setupAgents(root: string, pointer: (text: string, skillsFolder: string) => string): void;
export declare function initAgentsCommand(cwd: string): number;
