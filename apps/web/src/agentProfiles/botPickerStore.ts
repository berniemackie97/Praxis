import type { AgentProfileId } from "@t3tools/contracts/agentProfile";
import { create } from "zustand";

/** Which composer's bot picker is open, so a bot anywhere in that conversation can open it. */
interface BotPickerState {
  readonly open: {
    readonly target: string;
    /** The bot to show first; the first suggestion when absent. */
    readonly profileId?: AgentProfileId;
    /** Go straight to asking for a review. */
    readonly review?: { readonly fileCount?: number };
  } | null;
  readonly show: (request: NonNullable<BotPickerState["open"]>) => void;
  readonly close: () => void;
}

export const useBotPickerStore = create<BotPickerState>((set) => ({
  open: null,
  show: (open) => set({ open }),
  close: () => set({ open: null }),
}));
