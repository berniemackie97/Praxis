import {
  BOT_FIX_REQUEST,
  botFixPhase,
  botFixText,
  finishBotFix,
  resumeBotFix,
  setBotFixDraft,
  shelveBotFix,
  stageBotFix,
  type BotFixStep,
} from "@t3tools/client-runtime/state/bot-fix-draft";
import type { BotReview } from "@t3tools/client-runtime/state/bot-reviews";
import { useMessages } from "gt-react";

import { useBotFixDrafts } from "./botPreferences";

/** What a bot's answer may do to the thread's composer. */
export interface BotComposer {
  readonly insert: (text: string) => boolean;
  /** The unsent text, or null when it holds chips or attachments a replacement would drop. */
  readonly read: () => string | null;
  readonly replace: (text: string) => boolean;
}

/** The fix drafted from a finding in this thread, and every way to move it in and out. */
export function useBotFix(input: {
  readonly threadKey: string;
  readonly composer: BotComposer;
  readonly sentAt: number;
}) {
  const { composer, threadKey } = input;
  const m = useMessages();
  const [fixes, setFixes] = useBotFixDrafts();
  const fix = fixes[threadKey];
  const phase = fix === undefined ? null : botFixPhase(fix, input.sentAt);
  const take = (step: BotFixStep) => {
    if (composer.read() === null || !composer.replace(step.text)) return;
    setFixes((drafts) => setBotFixDraft(drafts, threadKey, step.draft));
  };
  return {
    fix,
    phase,
    draft: (review: BotReview, name: string, now: number) => {
      const text = botFixText(m(BOT_FIX_REQUEST(name)), review);
      const written = composer.read();
      // Chips and attachments cannot be set aside, so the fix joins that message instead.
      if (written === null) {
        composer.insert(text);
        return;
      }
      take(
        stageBotFix({
          review,
          current: fix,
          sent: phase === "sent",
          composer: written,
          text,
          now,
        }),
      );
    },
    shelve: () => fix && take(shelveBotFix(fix, composer.read() ?? "")),
    finish: () => fix && take(finishBotFix(fix, composer.read() ?? "")),
    resume: (now: number) => fix && take(resumeBotFix(fix, composer.read() ?? "", now)),
    discard: () => setFixes((drafts) => setBotFixDraft(drafts, threadKey, null)),
  };
}
