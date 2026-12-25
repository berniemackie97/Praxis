import type {
  AgentOrchestrationHint,
  AgentProfile,
  AgentProfilesUpdateInput,
  AgentSpawnPolicy,
} from "@t3tools/contracts/agentProfile";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";

/** What the settings form holds while editing one bot. */
export interface AgentProfileDraft {
  readonly profileId: AgentProfile["id"];
  modelPreference?: ModelSelection | null;
  name: string;
  description: string;
  brief: string;
  instructions: string;
  spawnPolicy: AgentSpawnPolicy;
  runtimeModeCeiling: RuntimeMode;
  /** Empty: unassigned, eligible in every project. */
  projectIds: ReadonlyArray<ProjectId>;
  orchestration: AgentOrchestrationHint;
}

export const agentProfileDraftOf = (profile: AgentProfile): AgentProfileDraft => ({
  profileId: profile.id,
  ...(profile.modelPreference && { modelPreference: profile.modelPreference }),
  name: profile.name,
  description: profile.description ?? "",
  brief: profile.brief ?? "",
  instructions: profile.instructions,
  spawnPolicy: profile.spawnPolicy,
  runtimeModeCeiling: profile.runtimeModeCeiling,
  projectIds: profile.projectIds,
  orchestration: profile.orchestration,
});

/**
 * An empty description or brief is an explicit null, because omitting it would keep the old one.
 * The project set is always sent, so unchecking the last project really unassigns the bot.
 */
export const agentProfileDraftSave = (draft: AgentProfileDraft): AgentProfilesUpdateInput => ({
  profileId: draft.profileId,
  ...(draft.modelPreference !== undefined && { modelPreference: draft.modelPreference }),
  name: draft.name.trim(),
  description: draft.description.trim() || null,
  brief: draft.brief.trim() || null,
  instructions: draft.instructions,
  spawnPolicy: draft.spawnPolicy,
  runtimeModeCeiling: draft.runtimeModeCeiling,
  projectIds: [...draft.projectIds],
  orchestration: draft.orchestration,
});
