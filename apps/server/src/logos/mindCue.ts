import { memoryTerms } from "./memoryTerms.ts";

/** Words used to phrase entries, which say nothing about their subject. */
const PHRASING = new Set(
  "about after also always ask asked been before being bot can comes does done every for from gets goes going good had has have her him his into just keep keeps later like liked likes made make makes more most much never not now often one only over own past person prefers really said says she should some still sure than their them then there these they thing things this those time today told too until very want wants week when where which while who will with would year years yes".split(
    " ",
  ),
);

const isSameWord = (left: string, right: string): boolean =>
  left === right ||
  (Math.min(left.length, right.length) >= 4 &&
    Math.abs(left.length - right.length) <= 2 &&
    (left.startsWith(right) || right.startsWith(left)));

/**
 * True when the reply contains words of the entry that the question did not. One name or date is
 * enough. Ordinary words need two.
 */
export function replyMatcher(asked: string, reply: string) {
  const askedFor = memoryTerms(asked);
  const replied = memoryTerms(reply);
  return (entry: string) => {
    const brought = memoryTerms(entry).filter(
      (word) =>
        !PHRASING.has(word) &&
        replied.some((other) => isSameWord(word, other)) &&
        !askedFor.some((other) => isSameWord(word, other)),
    );
    if (brought.length !== 1) return brought.length > 1;
    const names = memoryTerms(
      [...entry.matchAll(/(?<=\S\s)(?:\p{Lu}|\p{N})[\p{L}\p{M}\p{N}]+/gu)].join(" "),
    );
    return names.includes(brought[0]!);
  };
}
