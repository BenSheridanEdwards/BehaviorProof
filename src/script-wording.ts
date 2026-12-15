import type { TestFact } from "./types.js";
import { UNDESCRIBED_OUTCOME } from "./english.js";

// Keep the full phrase in the fact; the record needs only enough to recognise it.
export function shortOutcome(text: string): string {
  const line = text.replace(/\s+/g, " ").trim().replace(/\.$/, "");

  if (line.length <= 100) return line;
  const head = line.slice(0, 99);
  const boundary = head.lastIndexOf(" ");

  return `${head.slice(0, boundary > 0 ? boundary : head.length)}…`;
}

export function scriptWording(test: TestFact) {
  const preferred = test.preferredOutcomes ?? [];

  const preconditions = new Set(test.preconditions ?? []);

  const all = [...new Set([...preferred, ...test.expectations])].filter(
    (phrase) => !/^…and \d+ more \(sha256 /.test(phrase),
  );

  const primary = all.filter((phrase) => !preconditions.has(phrase));

  const then = (primary.length ? primary : all).slice(0, 3).map(shortOutcome);

  if (!then.length) then.push(UNDESCRIBED_OUTCOME);

  const count = (items: string[]) =>
    items.reduce((sum, item) => {
      const folded = item.match(/^…and (\d+) more \(sha256 [a-f0-9]{12}\)$/);

      return sum + (folded ? Number(folded[1]) : 1);
    }, 0);

  const outcomes = count(test.expectations);
  const primaryCount = outcomes - count(test.preconditions ?? []);
  const total = primaryCount || outcomes;

  if (total > 3) then.push(`${total - 3} more`);

  return { given: "a fresh run", when: `${test.title} runs`, then };
}
