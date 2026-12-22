import { appendToDraft } from "@t3tools/client-runtime/state/bot-reviews";

import { getComposerDraftSnapshot, insertComposerDraftText } from "../../state/use-composer-drafts";

/** Adds a bot request after whatever is already written, leaving the caret at its end. */
export function insertBotDraft(draftKey: string, text: string): void {
  const draft = getComposerDraftSnapshot(draftKey).text;
  insertComposerDraftText(draftKey, appendToDraft(draft, text), {
    text: draft,
    start: 0,
    end: draft.length,
  });
}
