// A small reader for version 3 source maps, the kind Vite, esbuild and the
// TypeScript compiler write. It decodes the mappings into entries and does
// nothing else. Coverage evidence uses it (ADR 0011).
import { z } from "zod";

const mapSchema = z
  .object({
    version: z.literal(3),
    sources: z.array(z.string().nullable()),
    sourcesContent: z.array(z.string().nullable()).optional(),
    sourceRoot: z.string().optional(),
    mappings: z.string(),
  })
  .loose();

/** One mapping entry: a position in the built script and, if any, its source. */
export type MapEntry = {
  line: number;
  column: number;
  source?: number;
  sourceLine?: number;
};

export type SourceMap = {
  sources: (string | null)[];
  sourcesContent: (string | null)[];
  sourceRoot: string;
  entries: MapEntry[];
};

const BASE64 =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

const DIGITS = new Map([...BASE64].map((char, index) => [char, index]));

// One segment is a comma-free run of base64 VLQ numbers.
function decodeSegment(text: string): number[] | undefined {
  const values: number[] = [];
  let value = 0;
  let shift = 0;

  for (const char of text) {
    const digit = DIGITS.get(char);

    if (digit === undefined || shift > 30) return undefined;
    value += (digit & 31) * 2 ** shift;
    shift += 5;

    if (digit & 32) continue;
    values.push(value & 1 ? -Math.floor(value / 2) : Math.floor(value / 2));
    value = 0;
    shift = 0;
  }

  return shift === 0 ? values : undefined;
}

function decodeMappings(
  mappings: string,
  sources: number,
): MapEntry[] | undefined {
  const entries: MapEntry[] = [];
  let source = 0;
  let sourceLine = 0;
  let sourceColumn = 0;

  for (const [line, text] of mappings.split(";").entries()) {
    let column = 0;

    for (const segment of text.split(",")) {
      if (!segment) continue;
      const values = decodeSegment(segment);

      if (!values || ![1, 4, 5].includes(values.length)) return undefined;
      column += values[0]!;

      if (values.length === 1) {
        entries.push({ line, column });
        continue;
      }

      source += values[1]!;
      sourceLine += values[2]!;
      sourceColumn += values[3]!;

      if (column < 0 || source < 0 || source >= sources || sourceLine < 0)
        return undefined;
      entries.push({ line, column, source, sourceLine });
    }
  }

  return entries;
}

/** Parse a map's JSON text. Anything this reader cannot use is undefined. */
export function parseSourceMap(text: string): SourceMap | undefined {
  let json: unknown;

  try {
    json = JSON.parse(text);
  } catch {
    return undefined;
  }

  const parsed = mapSchema.safeParse(json);

  if (!parsed.success) return undefined;
  const map = parsed.data;
  const entries = decodeMappings(map.mappings, map.sources.length);

  if (!entries) return undefined;

  return {
    sources: map.sources,
    sourcesContent: map.sourcesContent ?? [],
    sourceRoot: map.sourceRoot ?? "",
    entries,
  };
}

/** The map a script names in its last sourceMappingURL comment, if any. */
export function sourceMappingUrl(script: string): string | undefined {
  const matches = [
    ...script.matchAll(/\/\/[#@][ \t]+sourceMappingURL=([^\s'"]+)[ \t]*$/gm),
  ];

  return matches.at(-1)?.[1];
}

/** The JSON text of an inline `data:` map, or undefined for any other URL. */
export function inlineSourceMap(url: string): string | undefined {
  const match =
    /^data:application\/json(?:;charset=[\w-]+)?(;base64)?,(.*)$/i.exec(url);

  if (!match) return undefined;

  try {
    return match[1]
      ? Buffer.from(match[2]!, "base64").toString("utf8")
      : decodeURIComponent(match[2]!);
  } catch {
    return undefined;
  }
}
