/**
 * What a spoken reply asks the app to do. The model writes it as `[mark]`, and it is never said.
 * Both `work` and `change` pass the words on; `change` is meant for the job that is running.
 */
export type SpokenMark = "skip" | "bye" | "work" | "change";

const MARK = /\[\s*(skip|bye|work|change)\s*\]/giu;
const FIRST_MARK = /^\s*\[\s*(skip|bye|work|change)\s*\]/iu;
// A mark that has not fully arrived: nothing after this bracket can be said yet.
const OPEN_MARK = /\[[^\]]{0,8}$/u;
const SENTENCE = /^\s*(.+?[.!?…]["'”’)]?)(?=\s)/su;
// The first sound matters most, so a long first sentence starts at its first pause.
const FIRST_CLAUSE = /^\s*(.{18,}?[,;:.!?…]["'”’)]?)(?=\s)/su;

const speakable = (text: string) =>
  text
    .replaceAll(/\[([^\]]+)\]\([^)]+\)/gu, "$1")
    .replaceAll(/^\s*(?:[-*#>]+|\d+\.)\s+/gmu, "")
    .replaceAll(/[*_`#]+/gu, "")
    .replaceAll(/\s+/gu, " ")
    .trim();

/** Cuts a reply into pieces to say while it is still being written. */
export function makeSpokenText() {
  const marks = new Set<SpokenMark>();
  let pending = "";
  let started = false;
  let leading = true;

  const take = (match: RegExpExecArray): ReadonlyArray<string> => {
    pending = pending.slice(match[0].length);
    const piece = speakable(match[1]!);
    if (piece === "") return [];
    started = true;
    return [piece];
  };
  const settleMarks = () => {
    // Later in a reply a mark may be something the model is quoting, and must start nothing.
    for (let mark = FIRST_MARK.exec(pending); leading && mark; mark = FIRST_MARK.exec(pending)) {
      marks.add(mark[1]!.toLowerCase() as SpokenMark);
      pending = pending.slice(mark[0].length);
    }
    leading &&= /^\s*(?:\[[^\]]{0,8})?$/u.test(pending);
    pending = pending.replaceAll(MARK, (_, mark: string) => {
      if (mark.toLowerCase() === "bye") marks.add("bye");
      return " ";
    });
  };

  return {
    marks: marks as ReadonlySet<SpokenMark>,
    push(delta: string): ReadonlyArray<string> {
      pending += delta;
      settleMarks();
      const held = OPEN_MARK.exec(pending)?.[0] ?? "";
      if (held !== "") pending = pending.slice(0, -held.length);
      const pieces: string[] = [];
      if (!started) {
        const clause = FIRST_CLAUSE.exec(pending);
        const sentence = SENTENCE.exec(pending);
        if (clause && (!sentence || clause[0].length < sentence[0].length))
          pieces.push(...take(clause));
      }
      for (
        let sentence = SENTENCE.exec(pending);
        sentence !== null;
        sentence = SENTENCE.exec(pending)
      )
        pieces.push(...take(sentence));
      pending += held;
      return pieces;
    },
    end(): ReadonlyArray<string> {
      settleMarks();
      const rest = speakable(pending);
      pending = "";
      return rest === "" ? [] : [rest];
    },
  };
}
