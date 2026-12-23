import {
  type AgentProfile,
  type AgentProfileId,
  agentProfileSummaryOf,
  type AgentSpawnPolicy,
  type BotGroup,
  isAgentProfileEligibleInProject,
  isRuntimeModeAbove,
  narrowRuntimeMode,
  type OrchestrationV2ThreadProjection,
  type OrchestratorMcpBotCreateInput,
  type OrchestratorMcpBotGetInput,
  type OrchestratorMcpBotGetResult,
  type OrchestratorMcpBotListInput,
  type OrchestratorMcpBotListResult,
  type OrchestratorMcpBotOrganizeInput,
  type OrchestratorMcpBotOrganizeResult,
  type OrchestratorMcpBotResult,
  type OrchestratorMcpBotUpdateInput,
  OrchestratorMcpFailure,
  type RuntimeMode,
} from "@t3tools/contracts";
import { teamStanding, teamTree } from "@t3tools/shared/botTeams";
import * as Effect from "effect/Effect";

import type { AgentProfileService } from "../argos/agentProfiles/AgentProfileService.ts";
import {
  botTeamsRefusal,
  botUpdateRefusal,
  editTeams,
  managingBot,
  placesOf,
} from "../argos/agentProfiles/botManagement.ts";
import { assertNotLinked } from "./linkOrigin.ts";
import type { McpInvocationScope, McpThreadInvocationScope } from "./McpInvocationContext.ts";

type CallerThread = OrchestrationV2ThreadProjection["thread"];

/** What a bot made by an ordinary thread may start, the same as one made in the app. */
const NEW_BOT_SPAWN_POLICY: AgentSpawnPolicy = {
  canCreateAgents: true,
  maxChildDepth: 2,
  maxChildren: 4,
};

const TEAM_WRITE_RETRIES = 3;

const refuse = (code: OrchestratorMcpFailure["code"], message: string) =>
  new OrchestratorMcpFailure({ code, message });

const botFailure = (error: { readonly _tag: string; readonly message: string }) =>
  error._tag === "AgentProfileStoreError" || error._tag === "BotOrganizationConflictError"
    ? refuse("orchestration_error", error.message)
    : error._tag === "BotOrganizationInvalidError"
      ? refuse("invalid_request", error.message)
      : refuse("capability_denied", error.message);

const outlineOf = ({ id, name, parentId, tiers }: BotGroup) => ({
  id,
  name,
  parentId,
  tiers: tiers.map((tier) => ({ id: tier.id, name: tier.name })),
});

export const make = (dependencies: {
  readonly agentProfiles: AgentProfileService["Service"];
  readonly maxRuntimeMode: RuntimeMode | undefined;
  readonly loadThread: (
    scope: McpInvocationScope,
    operation: string,
  ) => Effect.Effect<
    { readonly scope: McpThreadInvocationScope; readonly thread: CallerThread },
    OrchestratorMcpFailure
  >;
  readonly requestKey: (
    scope: McpThreadInvocationScope,
    clientRequestId: string | undefined,
  ) => Effect.Effect<string, OrchestratorMcpFailure>;
}) => {
  const { agentProfiles, maxRuntimeMode, loadThread } = dependencies;

  /** A bot caller keeps its thread's binding, but only while it is still eligible in the project. */
  const assertEligible = (profile: AgentProfile, thread: CallerThread) =>
    isAgentProfileEligibleInProject(profile, thread.projectId)
      ? Effect.void
      : Effect.fail(
          refuse(
            "capability_denied",
            `Bot ${profile.id} is not assigned to this thread's project.`,
          ),
        );

  const readBot = (botId: AgentProfileId) =>
    agentProfiles.get(botId).pipe(Effect.mapError(botFailure));

  const loadWriter = Effect.fn("BotTools.loadWriter")(function* (
    callerScope: McpInvocationScope,
    operation: string,
  ) {
    const { scope, thread } = yield* loadThread(callerScope, operation);
    yield* assertNotLinked({ scope, caller: thread }, "change this environment's bots");
    if (thread.interactionMode === "plan") {
      return yield* refuse("capability_denied", "Plan mode may read bots, not change them.");
    }
    const binding = thread.agentProfile;
    if (binding !== undefined) {
      yield* assertEligible(yield* readBot(binding.profileId), thread);
      const archived = yield* agentProfiles
        .archivedInLineage(binding.profileId)
        .pipe(Effect.mapError(botFailure));
      if (archived !== null) {
        return yield* refuse(
          "capability_denied",
          `Bot ${archived.id} is archived, so this bot may not change bots.`,
        );
      }
    }
    return {
      scope,
      thread,
      binding,
      runtimeMode: narrowRuntimeMode(
        narrowRuntimeMode(thread.runtimeMode, binding?.runtimeModeCeiling),
        maxRuntimeMode,
      ),
    };
  });

  const readTeams = Effect.all({
    profiles: agentProfiles.list({ includeArchived: true }),
    organization: agentProfiles.organization,
  }).pipe(Effect.mapError(botFailure));

  /** The thread's bot as a manager. Nothing outside the thread's project answers to it. */
  const managerOf = (
    thread: CallerThread,
    { profiles, organization }: Effect.Success<typeof readTeams>,
  ) =>
    thread.agentProfile &&
    managingBot(
      thread.agentProfile,
      profiles.filter((profile) => isAgentProfileEligibleInProject(profile, thread.projectId)),
      organization.groups,
    );

  const botCreate = Effect.fn("BotTools.create")(function* (
    callerScope: McpInvocationScope,
    { clientRequestId, projectIds, ...request }: OrchestratorMcpBotCreateInput,
  ) {
    const { scope, thread, binding, runtimeMode } = yield* loadWriter(callerScope, "bot_create");
    if (binding === undefined) {
      const ceiling = request.runtimeModeCeiling ?? runtimeMode;
      if (isRuntimeModeAbove(ceiling, runtimeMode)) {
        return yield* refuse(
          "capability_denied",
          `The ceiling ${ceiling} is above this thread's ${runtimeMode}.`,
        );
      }
      const bot = yield* agentProfiles
        .create({
          ...request,
          ...(projectIds === undefined ? {} : { projectIds }),
          spawnPolicy: request.spawnPolicy ?? NEW_BOT_SPAWN_POLICY,
          runtimeModeCeiling: ceiling,
          createdBy: { kind: "owner" },
        })
        .pipe(Effect.mapError(botFailure));
      return { bot } satisfies OrchestratorMcpBotResult;
    }
    if (projectIds !== undefined) {
      return yield* refuse(
        "invalid_request",
        "A bot you create shares your projects. Omit `projectIds`.",
      );
    }
    const record = yield* agentProfiles
      .createChild(
        binding.profileId,
        scope.thread.threadId,
        request,
        yield* dependencies.requestKey(scope, clientRequestId),
        {
          runtimeMode,
          spawnPolicy: binding.spawnPolicy,
          ...(binding.modelPreference === undefined
            ? {}
            : { modelPreference: binding.modelPreference }),
          ...(binding.toolAccess === undefined ? {} : { toolAccess: binding.toolAccess }),
        },
        thread.projectId,
      )
      .pipe(Effect.mapError(botFailure));
    return { bot: record.child } satisfies OrchestratorMcpBotResult;
  });

  const botUpdate = Effect.fn("BotTools.update")(function* (
    callerScope: McpInvocationScope,
    input: OrchestratorMcpBotUpdateInput,
  ) {
    const { thread, binding, runtimeMode } = yield* loadWriter(callerScope, "bot_update");
    const { botId = binding?.profileId, archived, ...change } = input;
    if (botId === undefined) {
      return yield* refuse("invalid_request", "Pass `botId`: this thread does not run as a bot.");
    }
    const target = yield* readBot(botId);
    if (binding !== undefined) yield* assertEligible(target, thread);
    const bot = binding && managerOf(thread, yield* readTeams);
    const refusal = botUpdateRefusal({ runtimeMode, maxRuntimeMode, bot }, target, input);
    if (refusal !== null) return yield* refuse("capability_denied", refusal);

    const changesFields = Object.values(change).some((value) => value !== undefined);
    if (archived !== undefined && changesFields) {
      return yield* refuse(
        "invalid_request",
        "Pass `archived` on its own, not with other changes.",
      );
    }
    const updated = yield* (
      archived === undefined
        ? agentProfiles.update({ ...change, profileId: botId })
        : archived
          ? agentProfiles.archive(botId)
          : agentProfiles.unarchive(botId)
    ).pipe(Effect.mapError(botFailure));
    return { bot: updated } satisfies OrchestratorMcpBotResult;
  });

  const botOrganize = Effect.fn("BotTools.organize")(function* (
    callerScope: McpInvocationScope,
    input: OrchestratorMcpBotOrganizeInput,
  ) {
    const { thread } = yield* loadWriter(callerScope, "bot_organize");
    const attempt = Effect.gen(function* () {
      const teams = yield* readTeams;
      const { profiles, organization } = teams;
      const edited = editTeams(
        organization.groups,
        input,
        new Set(profiles.map((profile) => profile.id)),
      );
      if (!edited.ok) return yield* refuse("invalid_request", edited.detail);
      const bot = managerOf(thread, teams);
      const refusal =
        bot === undefined ? null : botTeamsRefusal(bot, organization.groups, edited.groups);
      if (refusal !== null) return yield* refuse("capability_denied", refusal);
      return yield* agentProfiles.organize({
        revision: organization.revision,
        groups: edited.groups,
      });
    });
    // Someone else saved the teams in between: redo the same request on what they saved.
    const { groups } = yield* attempt.pipe(
      Effect.retry({
        times: TEAM_WRITE_RETRIES,
        while: (error) => error._tag === "BotOrganizationConflictError",
      }),
      Effect.mapError((error) =>
        error._tag === "OrchestratorMcpFailure" ? error : botFailure(error),
      ),
    );
    return { groups: groups.map(outlineOf) } satisfies OrchestratorMcpBotOrganizeResult;
  });

  const botList = Effect.fn("BotTools.list")(function* (
    callerScope: McpInvocationScope,
    input: OrchestratorMcpBotListInput,
  ) {
    const { thread } = yield* loadThread(callerScope, "bot_list");
    const binding = thread.agentProfile;
    const { profiles, organization } = yield* readTeams;
    const standing =
      binding === undefined ? null : teamStanding(organization.groups, binding.profileId);
    const places = placesOf(organization.groups);
    const paths = new Map(
      teamTree(organization.groups).map(({ group, path }) => [group.id, path] as const),
    );
    const teamOf = (botId: AgentProfileId) => {
      const place = places.get(botId);
      if (place === undefined) return undefined;
      const { group, tierId } = place;
      const tier = group.tiers.find(({ id }) => id === tierId);
      const relation = standing?.relations.get(botId);
      return {
        groupId: group.id,
        tierId,
        path: [paths.get(group.id) ?? group.name, tier?.name].filter(Boolean).join(" / "),
        ...(relation === undefined ? {} : { relation }),
      };
    };
    const query = input.query?.toLowerCase();
    const bots = profiles.flatMap((profile) => {
      if (profile.archivedAt != null && input.includeArchived !== true) return [];
      // A bot assigned elsewhere is not this bot's to use; an ordinary thread manages them all.
      if (binding !== undefined && !isAgentProfileEligibleInProject(profile, thread.projectId)) {
        return [];
      }
      const team = teamOf(profile.id);
      const matches = [profile.name, profile.description, team?.path].some(
        (text) => query === undefined || text?.toLowerCase().includes(query) === true,
      );
      if (!matches) return [];
      return [{ ...agentProfileSummaryOf(profile), ...(team === undefined ? {} : { team }) }];
    });
    return {
      bots,
      groups: organization.groups.map(outlineOf),
    } satisfies OrchestratorMcpBotListResult;
  });

  const botGet = Effect.fn("BotTools.get")(function* (
    callerScope: McpInvocationScope,
    input: OrchestratorMcpBotGetInput,
  ) {
    const { thread } = yield* loadThread(callerScope, "bot_get");
    const binding = thread.agentProfile;
    const botId = input.botId ?? binding?.profileId;
    if (botId === undefined) {
      return yield* refuse("invalid_request", "Pass `botId`: this thread does not run as a bot.");
    }
    const lineage = yield* agentProfiles.lineage(botId).pipe(Effect.mapError(botFailure));
    // A bot sees only its project's bots, itself included if the owner reassigned it since.
    if (binding !== undefined) yield* assertEligible(lineage.profile, thread);
    const isVisible = (profile: AgentProfile) =>
      binding === undefined || isAgentProfileEligibleInProject(profile, thread.projectId);

    // One bot does not read another's job text unless they share a lineage or it leads that bot.
    let readsInstructions = binding === undefined;
    if (binding !== undefined) {
      readsInstructions = yield* agentProfiles
        .sharesLineageWith({ profileId: botId, callerProfileId: binding.profileId })
        .pipe(Effect.mapError(botFailure));
      if (!readsInstructions) {
        readsInstructions = managerOf(thread, yield* readTeams)?.led.has(botId) === true;
      }
    }
    return {
      bot: agentProfileSummaryOf(lineage.profile),
      ...(readsInstructions ? { instructions: lineage.profile.instructions } : {}),
      parent:
        lineage.parent !== null && isVisible(lineage.parent)
          ? agentProfileSummaryOf(lineage.parent)
          : null,
      children: lineage.children.filter(isVisible).map(agentProfileSummaryOf),
      auditEvents: lineage.auditEvents,
    } satisfies OrchestratorMcpBotGetResult;
  });

  return { botCreate, botUpdate, botOrganize, botList, botGet };
};

export type BotTools = ReturnType<typeof make>;
