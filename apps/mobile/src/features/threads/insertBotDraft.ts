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

/** The unsent text, or null when it holds chips or attachments a replacement would drop. */
export function readBotDraft(draftKey: string): string | null {
  const draft = getComposerDraftSnapshot(draftKey);
  return draft.attachments.length > 0 || (draft.context?.records.length ?? 0) > 0
    ? null
    : draft.text;
}

export function replaceBotDraft(draftKey: string, text: string): void {
  const draft = getComposerDraftSnapshot(draftKey).text;
  insertComposerDraftText(draftKey, text, { text: draft, start: 0, end: draft.length });
}
