import type {
  AgentOrchestrationHint,
  AgentProfile,
  AgentProfilesCreateInput,
  AgentProfilesUpdateInput,
  AgentSpawnPolicy,
  ProjectId,
  ModelSelection,
  RuntimeMode,
} from "@t3tools/contracts";

/** What the settings form holds while creating or editing one profile. */
export interface AgentProfileDraft {
  readonly profileId?: AgentProfile["id"];
  modelPreference?: ModelSelection | null;
  name: string;
  description: string;
  instructions: string;
  spawnPolicy: AgentSpawnPolicy;
  runtimeModeCeiling: RuntimeMode;
  /** Empty: unassigned, eligible in every project. */
  projectIds: ReadonlyArray<ProjectId>;
  orchestration: AgentOrchestrationHint;
}

export const emptyAgentProfileDraft = (): AgentProfileDraft => ({
  name: "",
  description: "",
  instructions: "",
  spawnPolicy: { canCreateAgents: true, maxChildDepth: 2, maxChildren: 4 },
  runtimeModeCeiling: "full-access",
  projectIds: [],
  orchestration: "capable",
});

export const agentProfileDraftOf = (profile: AgentProfile): AgentProfileDraft => ({
  profileId: profile.id,
  ...(profile.modelPreference && { modelPreference: profile.modelPreference }),
  name: profile.name,
  description: profile.description ?? "",
  instructions: profile.instructions,
  spawnPolicy: profile.spawnPolicy,
  runtimeModeCeiling: profile.runtimeModeCeiling,
  projectIds: profile.projectIds,
  orchestration: profile.orchestration,
});

export type AgentProfileSave =
  | { readonly kind: "create"; readonly input: AgentProfilesCreateInput }
  | { readonly kind: "update"; readonly input: AgentProfilesUpdateInput }
  | { readonly kind: "invalid"; readonly reason: "name-required" };

/**
 * The RPC the form would send. An empty description on create is omitted; on update it is an
 * explicit null, because omitting it would keep the old one. The project set is always sent on
 * update, so unchecking the last project really unassigns the bot.
 */
export function agentProfileDraftSave(draft: AgentProfileDraft): AgentProfileSave {
  const name = draft.name.trim();
  if (name === "") return { kind: "invalid", reason: "name-required" };
  const description = draft.description.trim();
  if (draft.profileId === undefined) {
    return {
      kind: "create",
      input: {
        name,
        ...(draft.modelPreference && { modelPreference: draft.modelPreference }),
        instructions: draft.instructions,
        spawnPolicy: draft.spawnPolicy,
        runtimeModeCeiling: draft.runtimeModeCeiling,
        projectIds: [...draft.projectIds],
        orchestration: draft.orchestration,
        ...(description === "" ? {} : { description }),
      },
    };
  }
  return {
    kind: "update",
    input: {
      profileId: draft.profileId,
      ...(draft.modelPreference !== undefined && { modelPreference: draft.modelPreference }),
      name,
      description: description === "" ? null : description,
      instructions: draft.instructions,
      spawnPolicy: draft.spawnPolicy,
      runtimeModeCeiling: draft.runtimeModeCeiling,
      projectIds: [...draft.projectIds],
      orchestration: draft.orchestration,
    },
  };
}
