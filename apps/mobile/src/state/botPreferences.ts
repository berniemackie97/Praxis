import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import type { Preferences } from "../persistence/mobile-preferences";
import { appAtomRegistry } from "./atom-registry";
import { mobilePreferencesAtom } from "./preferences";

/** Null until preferences load, so nothing about bots shows and then disappears. */
export function useBotPreferences(): Preferences | null {
  const preferences = useAtomValue(mobilePreferencesAtom);
  return AsyncResult.isSuccess(preferences) ? preferences.value : null;
}

export function useBotsEnabled(): boolean {
  const preferences = useBotPreferences();
  return preferences !== null && preferences.botsEnabled !== false;
}

export function readBotsEnabled(): boolean {
  const preferences = appAtomRegistry.get(mobilePreferencesAtom);
  return !AsyncResult.isSuccess(preferences) || preferences.value.botsEnabled !== false;
}
