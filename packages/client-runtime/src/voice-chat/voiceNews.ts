import type { RunId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { isSpokenMessageId } from "@t3tools/contracts/voiceChat";
import * as Option from "effect/Option";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import type { createEnvironmentThreadDetailAtoms } from "../state/threadDetail.ts";

const MAX_SENTENCES = 3;
const MAX_LENGTH = 400;
const SCREEN = "The rest is on your screen.";

/** The start of a written answer that is worth hearing; the chat holds all of it. */
function spokenGist(markdown: string): string {
  const prose = markdown
    .replace(/```[\s\S]*?(?:```|$)/gu, "\n\n")
    .split(/\n+/u)
    .map((line) => line.trim())
    .filter((line) => line !== "" && !/^(?:#|\||[-*+] |\d+[.)] |>|<|-{3,}|\*{3,})/u.test(line));
  // oxlint-disable-next-line t3code/no-untranslated-copy -- spoken, and the voice speaks English
  if (prose.length === 0) return "It's done. The answer is on your screen.";
  const sentences = prose.flatMap((line) => line.split(/(?<=[.!?])\s+/u));
  let gist = "";
  let taken = 0;
  for (const sentence of sentences.slice(0, MAX_SENTENCES)) {
    if (taken > 0 && gist.length + sentence.length > MAX_LENGTH) break;
    gist += `${taken === 0 ? "" : " "}${sentence}`;
    taken += 1;
  }
  const whole = markdown.trim().length <= gist.length + 2;
  if (gist.length > MAX_LENGTH) {
    // Text without spaces, as in Japanese, is cut anywhere.
    const end = gist.lastIndexOf(" ", MAX_LENGTH);
    gist = `${gist.slice(0, end > 0 ? end : MAX_LENGTH)}.`;
  }
  return whole ? gist : `${gist} ${SCREEN}`;
}

const DONE: ReadonlySet<string> = new Set([
  "completed",
  "interrupted",
  "failed",
  "cancelled",
  "rolled_back",
]);

/** Notices when the work someone asked for out loud is over, and says what came of it. */
function makeVoiceNews() {
  let known: Set<RunId> | undefined;

  return (
    projection: Pick<OrchestrationV2ThreadProjection, "runs" | "messages">,
  ): string | undefined => {
    // Words said during a run join it, so a run that began with typing can answer them too.
    const spoken = new Set(
      projection.messages.filter(({ id }) => isSpokenMessageId(id)).map(({ runId }) => runId),
    );
    const over = projection.runs.filter(
      ({ id, status, userMessageId }) =>
        DONE.has(status) && (isSpokenMessageId(userMessageId) || spoken.has(id)),
    );
    if (known === undefined) {
      known = new Set(over.map(({ id }) => id));
      return undefined;
    }
    let news: string | undefined;
    for (const run of over) {
      if (known.has(run.id)) continue;
      known.add(run.id);
      if (run.status === "failed") news = "That didn't work. The details are on your screen.";
      if (run.status !== "completed") continue;
      const answer = projection.messages.findLast(
        ({ role, runId, text }) => role === "assistant" && runId === run.id && text.trim() !== "",
      );
      news = spokenGist(answer?.text ?? "");
    }
    return news;
  };
}

/** Tells what the chat's work came to, and when it waits for an answer on screen. */
export function followVoiceWork(
  registry: AtomRegistry.AtomRegistry,
  details: Pick<
    ReturnType<typeof createEnvironmentThreadDetailAtoms>,
    "stateAtom" | "pendingRequestsAtom"
  >,
  chat: ScopedThreadRef,
  tell: (text: string) => void,
): () => void {
  const news = makeVoiceNews();
  const asked = new Set<string>();
  const check = () => {
    const state = registry.get(details.stateAtom(chat));
    // What is cached can lack what ended since, which would sound new.
    if (state.status !== "live" || Option.isNone(state.data)) return;
    const text = news(state.data.value);
    if (text !== undefined) tell(text);
    const pending = registry.get(details.pendingRequestsAtom(chat));
    const isFresh = ({ requestId }: { readonly requestId: string }) => {
      if (asked.has(requestId)) return false;
      asked.add(requestId);
      return true;
    };
    const approvals = (pending?.approvals ?? []).filter(isFresh);
    const questions = (pending?.userInputs ?? []).filter(isFresh);
    if (approvals.length > 0) tell("I need your okay before I go on. It's on your screen.");
    else if (questions.length > 0) tell("I have a question about this one. It's on your screen.");
  };
  const unsubscribes = [
    registry.subscribe(details.stateAtom(chat), check, { immediate: true }),
    registry.subscribe(details.pendingRequestsAtom(chat), check),
  ];
  return () => {
    for (const unsubscribe of unsubscribes) unsubscribe();
  };
}
