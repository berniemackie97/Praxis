import * as Schema from "effect/Schema";
import { useLocalStorage } from "../hooks/useLocalStorage";

export function useBotRoster() {
  return useLocalStorage("praxis.bots.sidebar", false, Schema.Boolean);
}
export function useBotShortcuts() {
  return useLocalStorage("praxis.bots.shortcuts", true, Schema.Boolean);
}
