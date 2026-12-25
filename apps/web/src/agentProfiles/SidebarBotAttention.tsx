import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  BOT_ATTENTION_LABEL,
  botAttention,
  botAttentionLabel,
  botForLead,
  clearBotAttention,
  nextBotAttention,
  type BotAttentionItem,
  type BotAttentionKind,
} from "@t3tools/client-runtime/state/bot-attention";
import { BOT_RETRY_REQUEST, botRequestDraft } from "@t3tools/client-runtime/state/bot-reviews";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { AgentProfileSummary } from "@t3tools/contracts/agentProfile";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { T, useGT, useMessages } from "gt-react";
import { ChevronRightIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../components/ui/button";
import { SidebarMenuButton } from "../components/ui/sidebar";
import { useComposerDraftStore } from "../composerDraftStore";
import { cn } from "../lib/utils";
import { useProjects } from "../state/entities";
import { BotAvatar } from "./BotAvatar";
import { useClearedBotAttention } from "./botPreferences";

const KIND_CLASS_NAME: Record<BotAttentionKind, string> = {
  needs: "text-warning",
  failed: "text-destructive",
  done: "text-success",
};

/** Adds to whatever is written there, so asking again never costs an unsent message. */
function appendToDraft(threadRef: ScopedThreadRef, text: string) {
  const store = useComposerDraftStore.getState();
  const current = store.getComposerDraft(threadRef)?.prompt ?? "";
  if (current.includes(text)) return;
  store.setPrompt(threadRef, current.trim() === "" ? text : `${current.trimEnd()}\n\n${text}`);
}

/**
 * Bot work that waits on the person, across projects. It is only there while something waits, so
 * clearing the last item leaves the sidebar as it was.
 */
export function SidebarBotAttention(props: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly profiles: ReadonlyArray<AgentProfileSummary>;
  readonly onOpenThread: (threadRef: ScopedThreadRef) => unknown;
}) {
  const gt = useGT();
  const m = useMessages();
  const projects = useProjects();
  const [cleared, setCleared] = useClearedBotAttention();
  const [open, setOpen] = useState(false);
  const [lastKey, setLastKey] = useState<string | null>(null);
  const items = botAttention({ threads: props.threads, cleared });
  if (items.length === 0) return null;

  const jump = (item: BotAttentionItem | null) => {
    if (item === null) return;
    setLastKey(item.key);
    props.onOpenThread(scopeThreadRef(item.thread.environmentId, item.thread.id));
  };
  const clear = (keys: ReadonlyArray<string>) =>
    setCleared((current) => clearBotAttention(current, keys));
  const retry = (item: BotAttentionItem) => {
    const request = m(BOT_RETRY_REQUEST);
    appendToDraft(
      scopeThreadRef(item.thread.environmentId, item.thread.id),
      item.calledIn ? botRequestDraft(item.profileId, request) : request,
    );
    jump(item);
  };
  const label = m(botAttentionLabel(items));

  return (
    <section aria-label={gt`Bots waiting for you`} className="mb-3" data-bot-attention>
      <div className="flex items-center gap-px">
        <SidebarMenuButton
          type="button"
          className="min-w-0 flex-1"
          title={gt`Go to the next one`}
          onClick={() => jump(nextBotAttention(items, lastKey))}
        >
          <span
            aria-hidden
            className={cn(
              "size-1.5 shrink-0 rounded-full bg-current",
              KIND_CLASS_NAME[items[0]!.kind],
            )}
          />
          <span className="min-w-0 truncate font-medium">{label}</span>
        </SidebarMenuButton>
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-expanded={open}
          aria-label={gt`Show each bot`}
          onClick={() => setOpen(!open)}
        >
          <ChevronRightIcon
            className={cn("motion-safe:transition-transform", open && "rotate-90")}
          />
        </Button>
      </div>
      {open ? (
        <ul className="flex flex-col gap-px">
          {items.map((item) => {
            const name =
              props.profiles.find((profile) => profile.id === item.profileId)?.name ?? item.botName;
            const project = projects.find(
              (candidate) =>
                candidate.id === item.thread.projectId &&
                candidate.environmentId === item.thread.environmentId,
            );
            return (
              <li key={item.key} className="flex items-center gap-px">
                <SidebarMenuButton
                  type="button"
                  className="h-auto min-w-0 flex-1 items-center"
                  onClick={() => jump(item)}
                >
                  <BotAvatar
                    profile={
                      props.profiles.find((profile) => profile.id === item.profileId) ?? {
                        id: item.profileId,
                        name,
                      }
                    }
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate font-medium">
                        {item.leadName === null ? name : m(botForLead(name, item.leadName))}
                      </span>
                      <span className={cn("shrink-0 text-2xs", KIND_CLASS_NAME[item.kind])}>
                        {m(BOT_ATTENTION_LABEL[item.kind])}
                      </span>
                    </span>
                    <span className="block truncate text-2xs text-sidebar-muted-foreground">
                      {[project?.title, item.thread.title].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                </SidebarMenuButton>
                {item.kind === "failed" ? (
                  <Button size="compact" variant="ghost" onClick={() => retry(item)}>
                    <T>Try again</T>
                  </Button>
                ) : null}
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={gt`Clear ${{ name }}`}
                  onClick={() => clear([item.key])}
                >
                  <XIcon />
                </Button>
              </li>
            );
          })}
          {items.length > 1 ? (
            <li className="flex justify-end">
              <Button
                size="compact"
                variant="ghost"
                onClick={() => clear(items.map((item) => item.key))}
              >
                <T>Clear all</T>
              </Button>
            </li>
          ) : null}
        </ul>
      ) : null}
    </section>
  );
}
