import { useAtomValue } from "@effect/atom-react";
import type { ThreadStructure } from "@t3tools/client-runtime/state/models";
import { botCompanion, botReviews } from "@t3tools/client-runtime/state/bot-reviews";
import {
  isAgentProfileEligibleInProject,
  type AgentProfileId,
  type EnvironmentId,
  type ProjectId,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";

import { childThreadApprovalsAtom } from "../state/threads";
import { BotCompanion } from "./BotCompanion";
import { BotReviewStrip } from "./BotReviewStrip";
import { useBotCompanionEnabled } from "./botPreferences";
import { useAgentProfilesList } from "./useAgentProfilesList";

type Projection = Pick<ThreadStructure, "runs" | "subagents"> | null;

export function ThreadBotReviews(props: {
  readonly projection: Projection;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly projectId: ProjectId | null;
  readonly projectTitle: string | null;
  readonly canSend: boolean;
  readonly insert: (text: string) => boolean;
  readonly openThread: (threadId: ThreadId) => void;
}) {
  const { projection, ...strip } = props;
  const reviews = botReviews(projection);
  const profiles = useAgentProfilesList(reviews.length === 0 ? null : props.environmentId);
  return reviews.length === 0 ? null : (
    <BotReviewStrip {...strip} reviews={reviews} profiles={profiles} />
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
  const [enabled] = useBotCompanionEnabled();
  return enabled ? <Companion {...props} /> : null;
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
