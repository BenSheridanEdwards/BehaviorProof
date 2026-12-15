import { byCodeUnit } from "./english.js";
import { resolveRelative } from "./extract-source.js";
import { loadedSpecifiers } from "./script-loaders.js";
// As deep as capture follows a script's helper modules.
const IMPORT_DEPTH = 4;
// A relative specifier that climbs above the repository root names a file
// outside it, never the repository's own file of that name.
function insideRepository(fromPath, specifier) {
    let depth = fromPath.split("/").length - 1;
    for (const part of specifier.split("/")) {
        if (part === ".." && --depth < 0)
            return false;
        if (part !== ".." && part !== "." && part !== "")
            depth += 1;
    }
    return true;
}
// Only `.`, `..`, `./…` and `../…` are relative. `.hidden` is a package name.
function relative(specifier) {
    return /^\.\.?(?:\/|$)/.test(specifier);
}
function repoPath(fromPath, specifier) {
    const parts = fromPath.split("/").slice(0, -1);
    for (const part of specifier.split("/"))
        if (part === "..")
            parts.pop();
        else if (part !== "." && part !== "")
            parts.push(part);
    return parts.join("/");
}
// Whether the repository holds exactly this file, with no other extension.
function exists(resolve, path) {
    const found = resolve.locate
        ? resolve.locate(`/${path}`)
        : resolve(`/${path}`)?.path;
    return found === path;
}
const NODE_FILES = ["", ".js", ".json", ".node"];
const NODE_INDEXES = ["/index.js", "/index.json", "/index.node"];
// The file Node's require loads for a relative specifier: the exact file,
// then `.js`, `.json` and `.node`, then the folder's index files. Node reads
// a folder's package.json main field first, so capture links nothing there.
// A `.ts` file answers only when named in full.
function nodeTarget(resolve, fromPath, specifier) {
    const target = repoPath(fromPath, specifier);
    if (!target)
        return undefined;
    // `./dir/`, `.` and `..` name a folder, never `dir.js`.
    const file = /(?:^|\/)\.{0,2}$/.test(specifier)
        ? undefined
        : NODE_FILES.find((suffix) => exists(resolve, target + suffix));
    if (file !== undefined)
        return target + file;
    if (exists(resolve, `${target}/package.json`))
        return undefined;
    const index = NODE_INDEXES.find((suffix) => exists(resolve, target + suffix));
    return index === undefined ? undefined : target + index;
}
function nodeLoaded(resolve, fromPath, specifier) {
    const path = nodeTarget(resolve, fromPath, specifier);
    if (!path)
        return [];
    const module = /\.[cm]?[jt]sx?$/.test(path) ? resolve(`/${path}`) : undefined;
    return [{ path, ...(module?.path === path ? { module } : {}) }];
}
// The files one module loads. A file the resolver locates but cannot read,
// such as an empty one, is still loaded; only its own imports stay unread.
function loadedModules(from, resolve) {
    return loadedSpecifiers(from.source, from.path)
        .filter(({ specifier }) => relative(specifier) && insideRepository(from.path, specifier))
        .flatMap(({ specifier, node }) => {
        if (node)
            return nodeLoaded(resolve, from.path, specifier);
        const module = resolveRelative(from.path, specifier, resolve);
        const { locate } = resolve;
        const path = module?.path ??
            (locate && resolveRelative(from.path, specifier, locate));
        return path ? [{ path, ...(module ? { module } : {}) }] : [];
    });
}
// The production files a script test loads, followed through the modules it
// loads. A path the script only names, such as a file passed to Git, stays
// out, so reach can trust this list for a test the PR adds or changes.
export function importedModules(file, resolve, isSupport) {
    const imported = new Set();
    const seen = new Set([file.fileName]);
    let level = [{ path: file.fileName, source: file.text }];
    for (let depth = 0; depth < IMPORT_DEPTH && level.length; depth += 1) {
        const next = [];
        for (const loaded of level.flatMap((from) => loadedModules(from, resolve)))
            if (!seen.has(loaded.path)) {
                seen.add(loaded.path);
                if (!isSupport(loaded.path))
                    imported.add(loaded.path);
                if (loaded.module)
                    next.push(loaded.module);
            }
        level = next;
    }
    return [...imported].sort(byCodeUnit).slice(0, 1000);
}
