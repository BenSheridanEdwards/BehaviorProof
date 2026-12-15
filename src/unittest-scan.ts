// Python's logical lines. Strings stay single tokens, so their contents can
// never look like a call or change the indentation of a method.
export type PythonStatement = {
  tokens: string[];
  indent: number;
  line: number;
  end: number;
};

export class PythonProblem {
  constructor(
    readonly line: number,
    readonly detail: string,
  ) {}
}

function namedCharacter(name: string): string | undefined {
  const letter = /^LATIN (CAPITAL|SMALL) LETTER ([A-Z])$/.exec(name);

  if (letter)
    return letter[1] === "SMALL" ? letter[2]!.toLowerCase() : letter[2];

  return new Map(
    Object.entries({
      SNOWMAN: "☃",
      "EM DASH": "—",
      "EN DASH": "–",
      "NO-BREAK SPACE": "\u00a0",
      "CHECK MARK": "✓",
      "BLACK HEART SUIT": "♥",
      "GREEK SMALL LETTER PI": "π",
      "LATIN SMALL LETTER E WITH ACUTE": "é",
      "PILE OF POO": "💩",
    }),
  ).get(name);
}

const STRING = /^(?:[rubf]{0,2})("""|'''|"|')/i;

function stringEnd(source: string, start: number, delimiter: string): number {
  let index = start;

  while (index < source.length) {
    if (source.startsWith(delimiter, index)) return index + delimiter.length;

    if (source[index] === "\\") index += 2;
    else {
      if (source[index] === "\n" && delimiter.length === 1) return -1;
      index += 1;
    }
  }

  return -1;
}

export function stringValue(token: string | undefined): string | undefined {
  if (!token) return undefined;
  const match = STRING.exec(token);

  if (!match) return undefined;
  const text = token.slice(match[0].length, -match[1]!.length);

  // Interpolated values are unknown. Still keep the whole string as a token.
  if (/f/i.test(match[0]) && /[{}]/.test(text)) return undefined;

  if (/r/i.test(match[0])) return text;

  return text.replace(
    /\\(?:u([\da-fA-F]{4})|x([\da-fA-F]{2})|N\{([^}]+)\}|(\n)|([nrt\\"']))/g,
    (escape: string, ...groups: (string | undefined)[]) => {
      const [unicode, hex, name, newline, char] = groups;

      if (unicode || hex)
        return String.fromCodePoint(Number.parseInt((unicode ?? hex)!, 16));

      if (name) return namedCharacter(name) ?? escape;

      if (newline) return "";

      return { n: "\n", r: "\r", t: "\t" }[char!] ?? char!;
    },
  );
}

function checkIndentation(statements: PythonStatement[]): void {
  const levels = [0];
  let previous: PythonStatement | undefined;

  for (const statement of statements) {
    const current = levels.at(-1)!;
    const opens = previous?.tokens.at(-1) === ":";

    if (statement.indent > current) {
      if (!opens)
        throw new PythonProblem(statement.line, "unexpected indentation");
      levels.push(statement.indent);

      if (levels.length > 64)
        throw new PythonProblem(
          statement.line,
          "block depth exceeds the per-file read bound",
        );
    } else {
      if (opens)
        throw new PythonProblem(statement.line, "expected an indented block");

      while (statement.indent < levels.at(-1)!) levels.pop();

      if (statement.indent !== levels.at(-1))
        throw new PythonProblem(
          statement.line,
          "indentation does not match a block",
        );
    }

    previous = statement;
  }

  if (previous?.tokens.at(-1) === ":")
    throw new PythonProblem(previous.line, "expected an indented block");
}

type ScanState = {
  source: string;
  index: number;
  line: number;
  lineStart: number;
  brackets: string[];
  statement: PythonStatement;
  statements: PythonStatement[];
  tokensRead: number;
};

function newline(state: ScanState, continued: boolean): void {
  if (!state.brackets.length && !continued && state.statement.tokens.length) {
    state.statement.end = state.line;
    state.statements.push(state.statement);
    state.statement = { tokens: [], indent: 0, line: 0, end: 0 };
  }

  state.line += 1;
  state.index += 1;
  state.lineStart = state.index;
}

function tokenAt(state: ScanState): string {
  const rest = state.source.slice(state.index);
  const quoted = STRING.exec(rest);

  if (quoted) {
    const end = stringEnd(
      state.source,
      state.index + quoted[0].length,
      quoted[1]!,
    );

    if (end < 0) throw new PythonProblem(state.line, "unterminated string");

    return state.source.slice(state.index, end);
  }

  return (
    /^(?:==|!=|<=|>=|:=|\*\*|\/\/|<<|>>|->)|^[\p{L}_][\p{L}\p{N}_]*|^\d+(?:\.\d+)?/u.exec(
      rest,
    )?.[0] ?? rest[0]!
  );
}

function appendToken(state: ScanState): void {
  const token = tokenAt(state);

  if (!state.statement.tokens.length) {
    const prefix = state.source.slice(state.lineStart, state.index);

    // Mixed tabs and spaces have context-dependent widths. Refuse them.
    if (/\t/.test(prefix))
      throw new PythonProblem(state.line, "tab indentation is not supported");
    state.statement.indent = prefix.length;
    state.statement.line = state.line;
  }

  if (["(", "[", "{"].includes(token)) state.brackets.push(token);
  else if ([")", "]", "}"].includes(token)) {
    const expected = { ")": "(", "]": "[", "}": "{" }[token];

    if (state.brackets.pop() !== expected)
      throw new PythonProblem(state.line, "mismatched brackets");
  }

  if (state.brackets.length > 64 || state.statement.tokens.length >= 4_096)
    throw new PythonProblem(
      state.line,
      "statement exceeds the depth or token read bound",
    );
  state.tokensRead += 1;

  if (state.tokensRead > 65_536)
    throw new PythonProblem(state.line, "per-file token read bound exceeded");
  state.statement.tokens.push(token);
  const breaks = token.split("\n");
  state.line += breaks.length - 1;
  state.index += token.length;

  if (breaks.length > 1) state.lineStart = state.index - breaks.at(-1)!.length;
}

export function scanPython(source: string): PythonStatement[] {
  if (source.length > 2_097_152)
    throw new PythonProblem(1, "file exceeds the read bound");

  const state: ScanState = {
    source: source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n"),
    index: 0,
    line: 1,
    lineStart: 0,
    brackets: [],
    statement: { tokens: [], indent: 0, line: 0, end: 0 },
    statements: [],
    tokensRead: 0,
  };

  while (state.index < state.source.length) {
    const char = state.source[state.index]!;

    if (char === "\n") newline(state, false);
    else if (char === "\\" && state.source[state.index + 1] === "\n") {
      state.index += 1;
      newline(state, true);
    } else if (char === "#") {
      const end = state.source.indexOf("\n", state.index);
      state.index = end < 0 ? state.source.length : end;
    } else if (/\s/.test(char)) state.index += 1;
    else appendToken(state);
  }

  if (state.brackets.length)
    throw new PythonProblem(state.statement.line, "unclosed brackets");

  if (state.source.endsWith("\\\n"))
    throw new PythonProblem(state.line, "unfinished line continuation");
  newline(state, false);
  checkIndentation(state.statements);

  return state.statements;
}

// Split arguments or statements only at their own bracket level.
export function splitTokens(tokens: string[], separator = ","): string[][] {
  const result: string[][] = [[]];
  let depth = 0;

  for (const token of tokens) {
    if (token === separator && depth === 0) result.push([]);
    else result.at(-1)!.push(token);

    if (["(", "[", "{"].includes(token)) depth += 1;

    if ([")", "]", "}"].includes(token)) depth -= 1;
  }

  return result.filter((part) => part.length);
}
