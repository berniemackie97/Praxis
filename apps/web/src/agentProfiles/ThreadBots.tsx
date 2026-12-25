import { useMessages } from "gt-react";
import { useAtomValue } from "@effect/atom-react";
import type { ThreadStructure } from "@t3tools/client-runtime/state/models";
import {
  botCompanion,
  botReviewOffer,
  botReviews,
  lastSentAt,
} from "@t3tools/client-runtime/state/bot-reviews";
import { botMindInChat, botMindOf } from "@t3tools/client-runtime/state/bot-mind";
import {
  isAgentProfileEligibleInProject,
  type AgentProfileId,
} from "@t3tools/contracts/agentProfile";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { botMindAtoms } from "../state/botMind";
import { childThreadApprovalsAtom } from "../state/threads";
import { BotCompanion } from "./BotCompanion";
import { BotConversation, type BotReplyProps } from "./BotReplies";
import { BotFixBar } from "./BotFixBar";
import type { ReactNode } from "react";
import { useBotCompanionEnabled, useBotFixDrafts, useBotsEnabled } from "./botPreferences";
import { useAgentProfilesList } from "./useAgentProfilesList";

type Projection = Pick<
  ThreadStructure,
  "runs" | "messages" | "subagents" | "turnItems" | "checkpoints"
> | null;

type ThreadBotProps = Omit<BotReplyProps, "reviews" | "offer" | "sentAt" | "profiles"> & {
  readonly projection: Projection;
  readonly working: boolean;
  readonly owner: { readonly name: string; readonly profileId: AgentProfileId } | null;
};
export function ThreadBotTimeline({
  children,
  ...props
}: ThreadBotProps & { readonly children: ReactNode }) {
  const [enabled] = useBotsEnabled();
  const m = useMessages();
  const reviews = enabled ? botReviews(props.projection, m) : [];
  const offer = enabled && !props.working ? botReviewOffer(props.projection) : null;
  const active = enabled && (reviews.length > 0 || props.owner !== null || offer !== null);
  const profiles = useAgentProfilesList(active ? props.environmentId : null);
  const info = active
    ? { ...props, profiles, reviews, offer, sentAt: lastSentAt(props.projection) }
    : null;
  const mindOf = active && props.canOperate ? (props.owner?.profileId ?? null) : null;
  const known = botMindOf(
    useAtomValue(botMindAtoms.mind({ environmentId: props.environmentId, profileId: mindOf })),
  );
  const mind =
    mindOf === null ? null : botMindInChat(known, props.threadId, props.projection?.messages ?? []);
  return (
    <BotConversation owner={props.owner} info={info} mind={mind}>
      {children}
    </BotConversation>
  );
}
export function ThreadBotDraft(
  props: Pick<
    ThreadBotProps,
    "projection" | "environmentId" | "threadKey" | "canSend" | "composer"
  >,
) {
  const [enabled] = useBotsEnabled();
  const [fixes] = useBotFixDrafts();
  const visible = enabled && props.canSend && fixes[props.threadKey] !== undefined;
  const profiles = useAgentProfilesList(visible ? props.environmentId : null);
  return visible ? (
    <BotFixBar {...props} profiles={profiles} sentAt={lastSentAt(props.projection)} />
  ) : null;
}
interface CompanionProps {
  readonly projection: Projection;
  readonly threadRef: ScopedThreadRef;
  readonly projectId: ProjectId | null;
  readonly threadProfileId: AgentProfileId | null;
  readonly needsYou: boolean;
  readonly working: boolean;
  readonly bottomInset: number;
}

export function ThreadBotCompanion(props: CompanionProps) {
  const [bots] = useBotsEnabled();
  const [enabled] = useBotCompanionEnabled();
  return bots && enabled ? <Companion {...props} /> : null;
}

function Companion(props: CompanionProps) {
  const profiles = useAgentProfilesList(props.threadRef.environmentId).filter((profile) =>
    isAgentProfileEligibleInProject(profile, props.projectId),
  );
  const childApprovals = useAtomValue(childThreadApprovalsAtom(props.threadRef));
  const companion = botCompanion({
    profiles,
    threadProfileId: props.threadProfileId,
    reviews: botReviews(props.projection),
    sentAt: lastSentAt(props.projection),
    needsYou: props.needsYou || childApprovals.length > 0,
    working: props.working,
  });
  return companion === null ? null : (
    <BotCompanion key={companion.profile.id} {...companion} bottomInset={props.bottomInset} />
  );
}
