import { createHash } from "node:crypto";
import { number } from "./english.js";

// The start of a text, never ending in half a surrogate pair.
function keepStart(text: string, length: number): string {
  const kept = text.slice(0, Math.max(0, length));

  return /[\uD800-\uDBFF]$/.test(kept) ? kept.slice(0, -1) : kept;
}

// Display text past its cap is cut, and the marker says from how long. The
// hash keeps two texts that differ only past the cut apart.
export function cutText(text: string, cap: number): string {
  if (text.length <= cap) return text;
  const hash = createHash("sha256").update(text).digest("hex").slice(0, 12);
  const marker = `… [cut from ${number(text.length)} characters, sha256 ${hash}]`;

  return keepStart(text, cap - marker.length) + marker;
}

// Room for the source marker's last line at any count.
const SOURCE_MARKER_ROOM = 48;

export function cutSource(source: string, cap: number): string {
  if (source.length <= cap) return source;
  const kept = keepStart(source, cap - SOURCE_MARKER_ROOM);

  return `${kept}\n// … ${number(source.length - kept.length)} more characters`;
}

// Lines as TypeScript counts them, so no test read from a file within the
// cap can carry a line number past it.
export function lineCount(text: string): number {
  let lines = 0;

  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);

    if (code === 13 && text.charCodeAt(index + 1) === 10) index += 1;

    if (code === 10 || code === 13 || code === 0x2028 || code === 0x2029)
      lines += 1;
  }

  const last = text.charCodeAt(text.length - 1);

  const ended =
    last === 10 || last === 13 || last === 0x2028 || last === 0x2029;

  return text.length && !ended ? lines + 1 : lines;
}
