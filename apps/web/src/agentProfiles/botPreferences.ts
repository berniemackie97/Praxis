import * as Schema from "effect/Schema";
import type { CompanionPosition } from "@t3tools/client-runtime/state/bot-reviews";
import { useLocalStorage } from "../hooks/useLocalStorage";

export function useBotRoster() {
  return useLocalStorage("praxis.bots.sidebar", false, Schema.Boolean);
}
export function useBotShortcuts() {
  return useLocalStorage("praxis.bots.shortcuts", true, Schema.Boolean);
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
