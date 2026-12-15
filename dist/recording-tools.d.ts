/** The namespaces a Vite dev server serves its own modules from. */
export declare const TOOL_NAMESPACE_LIST: readonly ["@vite/client", "@react-refresh"];
export type ToolNamespace = (typeof TOOL_NAMESPACE_LIST)[number];
/** The package that ships each namespace's module. */
export declare const TOOL_NAMESPACES: {
    readonly "@vite/client": "vite";
    readonly "@react-refresh": "@vitejs/plugin-react";
};
/** What the installed tools ship, read by the caller from the install. */
export type ToolTexts = {
    files: (namespace: ToolNamespace, webRoot: string) => readonly string[];
    inlineScripts: (webRoot: string) => readonly string[];
};
/**
 * True when `served` is the tool file `tool` after only the edits a Vite dev
 * server makes: a placeholder filled with a JSON value, a placeholder in a
 * string or template filled with plain text, a module specifier rewritten
 * to a URL, and Vite's own `__vite__injectQuery` import and call wrapped
 * around a dynamic import's argument. Every other token must be equal.
 */
export declare function isToolText(served: string, tool: string): boolean;
/**
 * True when an inline script is exactly a preamble a tool injects, with its
 * base filled in. The base is read from the script and may only be a path.
 */
export declare function isToolInlineScript(text: string, preambles: readonly string[]): boolean;
