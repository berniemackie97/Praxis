import { useAtomValue } from "@effect/atom-react";
import type { ThreadStructure } from "@t3tools/client-runtime/state/models";
import {
  botCompanion,
  botReviewOffer,
  botReviews,
  lastSentAt,
} from "@t3tools/client-runtime/state/bot-reviews";
import {
  isAgentProfileEligibleInProject,
  type AgentProfileId,
  type ProjectId,
  type ScopedThreadRef,
} from "@t3tools/contracts";

import { childThreadApprovalsAtom } from "../state/threads";
import { BotCompanion } from "./BotCompanion";
import { BotReviewStrip, type BotReviewStripProps } from "./BotReviewStrip";
import { useBotCompanionEnabled, useBotFixDrafts, useBotsEnabled } from "./botPreferences";
import { useAgentProfilesList } from "./useAgentProfilesList";

type Projection = Pick<
  ThreadStructure,
  "runs" | "messages" | "subagents" | "turnItems" | "checkpoints"
> | null;

export function ThreadBotReviews(
  props: Omit<BotReviewStripProps, "reviews" | "offer" | "sentAt" | "profiles"> & {
    readonly projection: Projection;
    readonly working: boolean;
  },
) {
  const [enabled] = useBotsEnabled();
  return enabled ? <Reviews {...props} /> : null;
}

function Reviews(props: Parameters<typeof ThreadBotReviews>[0]) {
  const { projection, working, ...strip } = props;
  const reviews = botReviews(projection);
  const offer = working || reviews.length > 0 ? null : botReviewOffer(projection);
  const [fixes] = useBotFixDrafts();
  const fix = fixes[props.threadKey];
  const idle = reviews.length === 0 && offer === null && fix === undefined;
  const profiles = useAgentProfilesList(idle ? null : props.environmentId);
  return idle ? null : (
    <BotReviewStrip
      {...strip}
      reviews={reviews}
      offer={offer}
      sentAt={lastSentAt(projection)}
      profiles={profiles}
    />
  );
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
    needsYou: props.needsYou || childApprovals.length > 0,
    working: props.working,
  });
  return companion === null ? null : (
    <BotCompanion key={companion.profile.id} {...companion} bottomInset={props.bottomInset} />
  );
}
