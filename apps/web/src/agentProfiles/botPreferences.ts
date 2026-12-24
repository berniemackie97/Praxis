import * as Schema from "effect/Schema";
import { BotFixDrafts } from "@t3tools/client-runtime/state/bot-fix-draft";
import type { CompanionPosition } from "@t3tools/client-runtime/state/bot-reviews";
import { readLocalStorageValue, useLocalStorage } from "../hooks/useLocalStorage";

const BOTS_ENABLED = "praxis.bots.enabled";
export const readBotsEnabled = () => readLocalStorageValue(BOTS_ENABLED, true, Schema.Boolean);

/** The one switch over every bot entry point; conversations, drafts and profiles stay as they are. */
export function useBotsEnabled() {
  return useLocalStorage(BOTS_ENABLED, true, Schema.Boolean);
}
export function useBotRoster() {
  return useLocalStorage("praxis.bots.sidebar", false, Schema.Boolean);
}
export function useBotShortcuts() {
  return useLocalStorage("praxis.bots.shortcuts", true, Schema.Boolean);
}
/** Whether the composer offers bots: its picker and the bots under @. */
export function useBotShortcutsShown(): boolean {
  const [enabled] = useBotsEnabled();
  const [shortcuts] = useBotShortcuts();
  return enabled && shortcuts;
}
export function useBotCompanionEnabled() {
  return useLocalStorage("praxis.bots.companion", false, Schema.Boolean);
}

const CORNER: CompanionPosition = { x: 1, y: 1 };
const Position = Schema.Struct({ x: Schema.Number, y: Schema.Number });
export function useCompanionPosition() {
  return useLocalStorage<CompanionPosition, CompanionPosition>(
    "praxis.bots.companionPosition",
    CORNER,
    Position,
  );
}

const NONE: ReadonlyArray<string> = [];
const DismissedReviews = Schema.Array(Schema.String);
export function useDismissedBotReviews() {
  return useLocalStorage<ReadonlyArray<string>, ReadonlyArray<string>>(
    "praxis.bots.dismissedReviews",
    NONE,
    DismissedReviews,
  );
}

const ClearedAttention = Schema.Array(Schema.String);
export function useClearedBotAttention() {
  return useLocalStorage<ReadonlyArray<string>, ReadonlyArray<string>>(
    "praxis.bots.clearedAttention",
    NONE,
    ClearedAttention,
  );
}

const NO_FIXES: BotFixDrafts = {};
export function useBotFixDrafts() {
  return useLocalStorage<BotFixDrafts, BotFixDrafts>(
    "praxis.bots.fixDrafts",
    NO_FIXES,
    BotFixDrafts,
  );
}
