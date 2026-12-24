/** The search index stores these words, so a change here needs a reindex. */

const STOPWORDS = new Set(
  "a an and are as at be but by for from has have i in is it its my of on or that the this to was we were with you your".split(
    " ",
  ),
);

/** Also splits scripts written without spaces. */
const segmenter = new Intl.Segmenter("en", { granularity: "word" });

export function* memoryWords(text: string): Generator<string> {
  // Folds Latin accents, so "cafe" finds "café". Other scripts keep their marks.
  const folded = text
    .toLowerCase()
    .normalize("NFD")
    .replace(/(\p{Script=Latin})\p{M}+/gu, "$1")
    .normalize("NFC");
  for (const { segment, isWordLike } of segmenter.segment(folded)) {
    if (isWordLike === true) yield* segment.match(/[\p{L}\p{N}\p{M}]+/gu) ?? [];
  }
}

export function memoryTerms(text: string): ReadonlyArray<string> {
  const terms = new Set<string>();
  for (const word of memoryWords(text)) {
    // One Han or Hangul character can be a word. One Latin letter is not.
    if (word.length < 2 && !/[\p{Script=Han}\p{Script=Hangul}]/u.test(word)) continue;
    if (!STOPWORDS.has(word)) terms.add(word);
  }
  return [...terms];
}
