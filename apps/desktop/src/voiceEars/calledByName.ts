// Whether a sentence calls Praxis, allowing for how speech recognition spells the name. Only its
// start counts, or its very end after a pause: talking about Praxis mid-sentence is not a call.
const LEAD = "(?:hey|hay|hi|pay|fake|vague|take|say|okay|ok|k|a|yo|and|so|hello)";
// Everyday words in an office that are spelled almost like it.
const NOT_IT = "(?!\\W*(?:(?:a|and|so|the|take|say)\\W+)*(?:prox(?:y|ies)|brexit)\\b)";
const START = new RegExp(
  `^${NOT_IT}\\W*(?:(?:${LEAD})\\W*){0,2}(?:the )?\\w{0,2}[pbk]r[aeo](?:x|ks)\\w*\\W*`,
  "iu",
);
const NEAR_MISS = new RegExp(
  `^\\W*${LEAD}\\W+(?:practi[cs]e|bra (?:9|nine)|proxies|access)(?:[,.?!]+\\s*|$)`,
  "iu",
);
const END = /[,.?!]\s*(?:hey )?[pb]r[aeo](?:x|ks)\w*\W*$/iu;
// On its own nothing else in the sentence can be confused with it, so near misses count too.
const ALONE = /^\W*(?:\w{1,5}\W+)?(?:\w{0,4}[pbk]r[aeo]x\w*|practi[cs](?:e|es|ing)|prac?tis)\W*$/iu;
const ANYWHERE = /\b(?:\w{0,3}[pbk]r[aeo]x\w*|practi[cs]\w*)\W*/giu;

/** What was said besides the name, or undefined when nobody called. */
export function calledByName(text: string): string | undefined {
  if (ALONE.test(text)) return "";
  for (const pattern of [START, NEAR_MISS])
    if (pattern.test(text)) return text.replace(pattern, "").trim();
  return END.test(text) ? text.replace(END, "?").trim().replace(/^\?$/u, "") : undefined;
}

/** What followed the name, when the sound of it was heard but the text may have missed it. */
export function wordsAfterName(text: string): string {
  const called = calledByName(text);
  if (called !== undefined) return called;
  const last = [...text.matchAll(ANYWHERE)].at(-1);
  if (last !== undefined) return text.slice(last.index + last[0].length).trim();
  return text.split(/\s+/u).filter(Boolean).length <= 5 ? "" : text;
}

/** They stopped mid-sentence, so more is coming. */
export const soundsUnfinished = (text: string) =>
  /(?:\b(?:and|but|so|or|because|the|a|to|of|with|for|if|when|like|um|uh|wait|then|that|is|my|its|it's|about)|[,…-])[.…]*$|\.\.\.$/iu.test(
    text.trim(),
  );

export const TURN_OFF = /\b(?:turn|switch) off voice mode\b/iu;
