export type LoadedSpecifier = {
    specifier: string;
    node: boolean;
};
export declare function loadedSpecifiers(source: string, path: string): LoadedSpecifier[];
