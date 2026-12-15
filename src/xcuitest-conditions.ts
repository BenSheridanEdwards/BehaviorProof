import { resolveSwift, type SwiftScope } from "./xcuitest-phrases.js";
import {
  matching,
  splitSwift,
  swiftString,
  type SwiftToken,
} from "./xcuitest-scan.js";

function scalar(tokens: SwiftToken[], scope: SwiftScope): string | undefined {
  const bound = resolveSwift(tokens, scope);

  if (bound.length !== 1) return undefined;
  const token = bound[0]!.text;
  const text = swiftString(token);

  if (text !== undefined) return JSON.stringify(text.normalize("NFC"));

  return /^(?:true|false|nil)$/.test(token) ? token : undefined;
}

// Decide only literal Boolean expressions. No Swift code is evaluated.
export function swiftCondition(
  input: SwiftToken[],
  scope: SwiftScope,
): boolean | undefined {
  if (input.length > 512) return undefined;
  const conditionScope = { ...scope, values: scope.decisions };
  let tokens = resolveSwift(input, conditionScope);

  if (tokens[0]?.text === "(" && matching(tokens).get(0) === tokens.length - 1)
    tokens = tokens.slice(1, -1);

  for (const operator of ["||", "&&"]) {
    const parts = splitSwift(tokens, operator);

    if (parts.length < 2) continue;
    const values = parts.map((part) => swiftCondition(part, scope));

    if (values.some((value) => value === undefined)) return undefined;

    return operator === "||" ? values.some(Boolean) : values.every(Boolean);
  }

  if (tokens[0]?.text === "!") {
    const value = swiftCondition(tokens.slice(1), scope);

    return value === undefined ? undefined : !value;
  }

  return comparison(tokens, scope);
}

function comparison(
  tokens: SwiftToken[],
  scope: SwiftScope,
): boolean | undefined {
  for (const operator of ["==", "!="]) {
    const parts = splitSwift(tokens, operator);

    if (parts.length !== 2) continue;
    const left = scalar(parts[0]!, { ...scope, values: scope.decisions });
    const right = scalar(parts[1]!, { ...scope, values: scope.decisions });

    if (left === undefined || right === undefined) return undefined;

    return operator === "==" ? left === right : left !== right;
  }

  const value = scalar(tokens, { ...scope, values: scope.decisions });

  return value === "true" ? true : value === "false" ? false : undefined;
}
