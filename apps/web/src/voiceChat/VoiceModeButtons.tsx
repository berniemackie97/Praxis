import { useAtomValue } from "@effect/atom-react";
import type { AgentProfileId } from "@t3tools/contracts/agentProfile";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";
import { AudioLinesIcon } from "lucide-react";

import { Kbd } from "../components/ui/kbd";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { SidebarMenuButton } from "../components/ui/sidebar";
import { shortcutLabelForCommand } from "../keybindings";
import { cn } from "../lib/utils";
import { primaryServerKeybindingsAtom } from "../state/server";
import {
  toggleVoiceChat,
  turnOffVoiceChat,
  turnOnVoiceChat,
  useVoiceChat,
  useVoiceChatBot,
  useVoiceChatOffered,
  useVoiceShortcutToggles,
} from "./voiceChatStore";

/** Turns voice mode on from anywhere, with Praxis or the bot picked in its settings. */
export function SidebarVoiceMode() {
  const gt = useGT();
  const on = useVoiceChat((state) => state.status !== "off");
  const { offered, name } = useVoiceChatBot();
  const toggles = useVoiceShortcutToggles();
  const shortcut = shortcutLabelForCommand(
    useAtomValue(primaryServerKeybindingsAtom),
    "voiceMode.talk",
  );
  if (!offered) return null;
  return (
    <SidebarMenuButton type="button" isActive={on} aria-pressed={on} onClick={toggleVoiceChat}>
      <AudioLinesIcon />
      <span className="min-w-0 truncate">
        {on ? gt`Turn off voice mode` : gt`Talk to ${{ name }}`}
      </span>
      {shortcut && toggles ? <Kbd className="ms-auto">{shortcut}</Kbd> : null}
    </SidebarMenuButton>
  );
}

/** In a bot's direct chat: goes on with this chat out loud. */
export function ChatVoiceMode({
  thread: { environmentId, threadId },
  profileId,
  name,
  draftIn,
}: {
  readonly thread: ScopedThreadRef;
  readonly profileId: AgentProfileId;
  readonly name: string;
  /** The project of a chat nobody has written in yet, which talking starts. */
  readonly draftIn: ProjectId | undefined;
}) {
  const gt = useGT();
  const on = useVoiceChat(
    ({ status, target }) => status !== "off" && target?.threadId === threadId,
  );
  if (!useVoiceChatOffered(environmentId)) return null;
  const label = on ? gt`Turn off voice mode` : gt`Talk out loud with ${{ name }}`;
  return (
    <SharedTooltipTrigger
      render={
        <button
          type="button"
          aria-label={label}
          aria-pressed={on}
          onClick={() =>
            on
              ? turnOffVoiceChat()
              : turnOnVoiceChat(
                  { environmentId, profileId },
                  draftIn === undefined
                    ? { threadId }
                    : { draft: { threadId, projectId: draftIn } },
                )
          }
          className={cn(
            "inline-flex shrink-0 cursor-pointer items-center rounded-sm p-1 transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:outline-hidden",
            on ? "text-foreground" : "text-muted-foreground",
          )}
        />
      }
      label={label}
    >
      <AudioLinesIcon aria-hidden="true" className="size-4" />
    </SharedTooltipTrigger>
  );
}
