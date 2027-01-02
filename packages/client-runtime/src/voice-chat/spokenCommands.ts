// What a sentence asks of voice mode itself, decided without a model so it works at once.
const wordsOf = (text: string) =>
  text
    .toLowerCase()
    .replaceAll(/['’]/gu, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== "");

const LEAD =
  "(?:ok|okay|alright|all right|right|cool|great|thanks|thank you|well|no|oh|sorry|actually|um|uh|praxis|hey|you can|go ahead and|please|just|i think)";
const TAIL = "(?:now|for now|for today|praxis|then|thanks|thank you|please|mate|man|buddy)";
const BYE = new RegExp(
  `^(?:${LEAD} )*(?:good ?bye|bye|bye bye|see you|see ya|see you later|talk later|talk to you later|thats all|thatll be all|that will be all|that is all|thats it|were done|im done|stop talking|stop listening|stop talking to me|stop listening to me|go to sleep|go away|good night|leave me alone|dismissed)(?: ${TAIL})*$`,
  "u",
);
const END_VOICE = new RegExp(
  `^(?:${LEAD} )*(?:(?:can|could|would) you )?(?:(?:turn|switch) off|end|stop|exit|close) voice (?:mode|chat)(?: ${TAIL})*$`,
  "u",
);
const HUSH = new RegExp(
  `^(?:${LEAD} )*(?:stop|stop it|wait|wait wait|hold on|hang on|quiet|be quiet|shush|hush|shut up|enough|thats enough|never mind|nevermind|forget it|forget that|scratch that|(?:cancel|dont(?: do| send)?)(?: it| that)?|pause)(?: ${TAIL})*$`,
  "u",
);
const SWITCH =
  /^(?:(?:hey|ok|okay|praxis|please|can you|could you|now) )*(?:switch|change|swap)(?: over| models?| your model)? to (?:the )?(.+?)(?: please| model| now)*$/u;
const FILLER = new Set("uh um mm hmm hm mhm huh ah oh yeah yep ok okay right".split(" "));
const CUTS = new Set("stop wait no hang hold actually quiet".split(" "));

export type SpokenCommand =
  | { readonly type: "turn-off" }
  | { readonly type: "mic-check" }
  | { readonly type: "goodbye"; readonly farewell: string }
  /** Only an end to what is being said now. */
  | { readonly type: "hush" }
  | { readonly type: "switch-model"; readonly name: string };

export function spokenCommand(text: string): SpokenCommand | undefined {
  const said = wordsOf(text).join(" ");
  if (END_VOICE.test(said)) return { type: "turn-off" };
  if (/^(?:hey |ok |okay )?(?:can you hear me(?: now)?|mic check|microphone check)$/u.test(said))
    return { type: "mic-check" };
  if (BYE.test(said))
    return { type: "goodbye", farewell: /bye|see y|later|night/u.test(said) ? "Bye." : "Okay." };
  if (HUSH.test(said)) return { type: "hush" };
  const name = SWITCH.exec(said)?.[1];
  return name !== undefined && name.split(" ").length <= 4
    ? { type: "switch-model", name }
    : undefined;
}

/** A sound of agreement, not a wish to take over. */
export const isOnlyFiller = (text: string) => wordsOf(text).every((word) => FILLER.has(word));

/** The microphone caught the app's own voice rather than the person. */
export function isEchoOf(text: string, spoken: string): boolean {
  const words = wordsOf(text);
  if (words.length === 0 || words.some((word) => CUTS.has(word))) return false;
  const own = new Set(wordsOf(spoken));
  return words.filter((word) => own.has(word)).length / words.length > 0.75;
}

/** Drops the end of the app's own last sentence from the start of what was heard. */
export function withoutEcho(text: string, spoken: string): string {
  const parts = text.split(/\s+/u);
  const own = wordsOf(spoken);
  for (let count = Math.min(own.length, parts.length - 1); count > 0; count--)
    if (wordsOf(parts.slice(0, count).join(" ")).join(" ") === own.slice(-count).join(" "))
      return parts.slice(count).join(" ");
  return text;
}

/** Spelled by sound, since recognition writes model names many ways. */
const byEar = (text: string) =>
  text
    .replaceAll(/ai|ay|igh|ei|y/gu, "i")
    .replaceAll(/oo|ou|ew/gu, "u")
    .replaceAll(/ph/gu, "f")
    .replaceAll(/ck|[cq]/gu, "k")
    .replaceAll("z", "s")
    .replaceAll("d", "t")
    .replaceAll(/(.)\1/gu, "$1");
/** Letters in `a` and `b` that differ, give or take. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next.push(
        Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)),
      );
    row = next;
  }
  return row[b.length]!;
}

/** The model whose name sounds most like what was said, if any comes close. */
export function modelByName<T extends { readonly name: string }>(
  said: string,
  models: ReadonlyArray<T>,
): T | undefined {
  const wanted = byEar(wordsOf(said).join(""));
  let best: { readonly model: T; readonly off: number } | undefined;
  for (const model of models) {
    const words = wordsOf(model.name);
    // "Opus" means Claude Opus 5.6, and "opus five" does too.
    const names = words.flatMap((_, from) =>
      words.slice(from).map((_, count) => byEar(words.slice(from, from + count + 1).join(""))),
    );
    for (const name of names) {
      if (/^\d*$/u.test(name)) continue;
      const off = distance(wanted, name) / Math.max(wanted.length, name.length);
      if (off <= 0.34 && (best === undefined || off < best.off)) best = { model, off };
    }
  }
  return best?.model;
}
