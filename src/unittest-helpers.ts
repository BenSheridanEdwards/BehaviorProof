import type { Block, PythonBlocks } from "./unittest-blocks.js";
import { calls, type Scope } from "./unittest-phrases.js";
import { splitTokens, type PythonStatement } from "./unittest-scan.js";

function localImports(
  tokens: string[],
  localModule: (module: string) => boolean,
): string[] {
  const from = tokens[0] === "from";
  const at = tokens.indexOf("import");

  if ((!from && tokens[0] !== "import") || at < 0) return [];
  const module = from ? tokens.slice(1, at).join("") : undefined;

  if (module && !module.startsWith(".") && !localModule(module)) return [];
  const imported = tokens.slice(at + 1);

  return splitTokens(
    imported[0] === "(" ? imported.slice(1, -1) : imported,
  ).flatMap((name) => {
    const alias = name.indexOf("as");
    const path = (alias < 0 ? name : name.slice(0, alias)).join("");

    if (!from && !localModule(path)) return [];
    const binding = alias < 0 ? name[0] : name[alias + 1];

    return binding && binding !== "*" ? [binding] : [];
  });
}

function importedAt(
  imports: Map<Block | undefined, Set<string>>,
  name: string,
  block: Block,
): boolean {
  let owner: Block | undefined = block;
  const root = name.split(".")[0]!;

  while (owner) {
    if (owner.kind !== "class" && imports.get(owner)?.has(root)) return true;
    owner = owner.parent;
  }

  return imports.get(undefined)?.has(root) ?? false;
}

function importedInstances(
  statements: PythonStatement[],
  index: PythonBlocks,
  imported: (name: string, block: Block) => boolean,
): Map<Block, Set<string>> {
  const instances = new Map<Block, Set<string>>();

  for (const statement of statements) {
    const owner = index.owners.get(statement);
    const at = statement.tokens.indexOf("=");

    if (!owner || at < 0) continue;
    const target = statement.tokens.slice(0, at).join("");
    const call = calls(statement.tokens.slice(at + 1))[0];

    if (!/^self\.\w+$/.test(target) || !call || !imported(call.name, owner))
      continue;
    const names = instances.get(owner) ?? new Set<string>();
    names.add(target);
    instances.set(owner, names);
  }

  return instances;
}

// Imports are evidence of an unread helper only when their module is local.
// Inspect names and paths, never load the module or read its implementation.
export function importedHelpers(
  statements: PythonStatement[],
  index: PythonBlocks,
  localModule: (module: string) => boolean,
): (name: string, block: Block) => boolean {
  const imports = new Map<Block | undefined, Set<string>>();

  for (const statement of statements) {
    const bindings = splitTokens(statement.tokens, ";").flatMap((tokens) =>
      localImports(tokens, localModule),
    );

    if (!bindings.length) continue;
    const owner = index.owners.get(statement);
    const names = imports.get(owner) ?? new Set<string>();

    for (const binding of bindings) names.add(binding);
    imports.set(owner, names);
  }

  const imported = (name: string, block: Block) =>
    importedAt(imports, name, block);

  const instances = importedInstances(statements, index, imported);

  return (name, block) => {
    if (imported(name, block)) return true;
    let owner: Block | undefined = block;

    while (owner && owner.kind !== "class") owner = owner.parent;

    if (!owner) return false;
    const receiver = name.split(".").slice(0, -1).join(".");

    return [block, ...index.lifecycle(owner)].some((hook) =>
      instances.get(hook)?.has(receiver),
    );
  };
}

export function helperName(name: string, scope: Scope): string {
  const bound = scope.aliases?.get(name) ?? name;
  const [receiver, ...parts] = bound.split(".");
  const base = scope.aliases?.get(receiver!) ?? receiver!;

  return parts.length === 1 && scope.testCases?.has(base)
    ? `self.${parts[0]}`
    : bound;
}

export function carriesTestCase(tokens: string[], scope: Scope): boolean {
  if (tokens[1] === "=") tokens = tokens.slice(2);

  if (tokens.includes("lambda"))
    return calls(tokens.slice(tokens.indexOf(":") + 1)).some((call) =>
      carriesTestCase([call.name], scope),
    );
  const name = helperName(tokens.join(""), scope);
  const [receiver, method, ...rest] = name.split(".");
  const base = scope.aliases?.get(receiver!) ?? receiver!;

  return (
    Boolean(scope.testCases?.has(base)) &&
    !rest.length &&
    (method === undefined || /^(?:assert\w*|fail)$/.test(method))
  );
}

function classHelper(name: string, index: PythonBlocks): Block | undefined {
  const [owner, method] = name.split(".");
  const type = index.members.get(undefined)?.get(owner!);

  return type?.kind === "class"
    ? index.members.get(type)?.get(method!)
    : undefined;
}

export function helperFor(
  name: string,
  walk: { current: Block; testClass: Block },
  index: PythonBlocks,
): Block | undefined {
  if (
    !name.includes(".") &&
    walk.current.body.some(
      (item) => item.tokens[0] === name && item.tokens[1] === "=",
    )
  )
    return undefined;

  if (name.startsWith("super().")) {
    const owner = walk.current.parent;
    const lineage = index.lineage(walk.testClass);

    return lineage
      .slice(lineage.indexOf(owner!) + 1)
      .map((base) => index.members.get(base)?.get(name.slice(8)))
      .find((item) => item?.kind === "def");
  }

  if (name.startsWith("self."))
    return index.methodMap(walk.testClass).get(name.slice(5));

  const qualified = classHelper(name, index);

  if (qualified) return qualified;

  let owner: Block | undefined = walk.current;

  while (owner) {
    const local =
      owner.kind === "class" ? undefined : index.members.get(owner)?.get(name);

    if (local?.kind === "def") return local;
    owner = owner.parent;
  }

  const module = index.members.get(undefined)?.get(name);

  return module?.kind === "def" ? module : undefined;
}

function importedName(
  part: string[],
  from: boolean,
): [string, string | undefined] {
  const alias = part.indexOf("as");
  const name = part[0]!;
  const binding = alias < 0 ? name : part[alias + 1]!;

  return [
    binding,
    from ? `unittest.${name}` : name === "unittest" ? name : undefined,
  ];
}

export function unittestNames(
  statements: PythonStatement[],
): Map<string, string> {
  const names = new Map<string, string>();

  for (const statement of statements) {
    const tokens = statement.tokens;
    const from = tokens[0] === "from";

    if (tokens[0] === "import" || from) {
      const imported = tokens.slice(tokens.indexOf("import") + 1);

      for (const part of splitTokens(
        imported[0] === "(" ? imported.slice(1, -1) : imported,
      )) {
        const [binding, name] = importedName(
          part,
          from && tokens[1] === "unittest",
        );

        names.delete(binding);

        if (name && (!from || tokens[1] === "unittest"))
          names.set(binding, name);
      }
    } else if (
      tokens[1] === "=" ||
      tokens[0] === "def" ||
      tokens[0] === "class"
    ) {
      names.delete(
        tokens[0] === "def" || tokens[0] === "class" ? tokens[1]! : tokens[0]!,
      );
    }
  }

  return names;
}

export function canonical(name: string, names: Map<string, string>): string {
  return name.replace(/^\w+/, (root) => names.get(root) ?? root);
}
