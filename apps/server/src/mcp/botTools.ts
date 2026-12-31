import {
  agentModelPin,
  type AgentProfile,
  type AgentProfileId,
  agentProfileSummaryOf,
  type BotGroup,
  isAgentProfileEligibleInProject,
  NEW_BOT_SPAWN_POLICY,
} from "@t3tools/contracts/agentProfile";
import type { BotPart, BotPartId } from "@t3tools/contracts/botLooks";
import {
  isRuntimeModeAbove,
  narrowRuntimeMode,
  type RuntimeMode,
} from "@t3tools/contracts/providerPolicy";
import type { ServerSettings } from "@t3tools/contracts/settings";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import {
  type OrchestratorMcpBotGetInput,
  type OrchestratorMcpBotGetResult,
  type OrchestratorMcpBotListInput,
  type OrchestratorMcpBotListResult,
  type OrchestratorMcpBotOrganizeInput,
  type OrchestratorMcpBotOrganizeResult,
  type OrchestratorMcpBotResult,
  type OrchestratorMcpBotSaveInput,
  OrchestratorMcpFailure,
} from "@t3tools/contracts/orchestratorMcp";
import { botDrawingSource } from "@t3tools/shared/botArt";
import { teamStanding, teamTree } from "@t3tools/shared/botTeams";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import type {
  AgentProfileService,
  BotPartDraft,
} from "../argos/agentProfiles/AgentProfileService.ts";
import { readBotArt, readBotPicture } from "../argos/agentProfiles/botArt.ts";
import { BOT_DRAWING_GUIDE } from "../argos/agentProfiles/botDrawingGuide.ts";
import { type IntroducedBot, makeIntroduceBot } from "../argos/agentProfiles/BotMeeting.ts";
import {
  botPartRefusal,
  botTeamsRefusal,
  botUpdateRefusal,
  editTeams,
  isLearningAbove,
  managingBot,
  newBotRuntimeModeCeiling,
  placesOf,
} from "../argos/agentProfiles/botManagement.ts";
import { assertNotLinked } from "./linkOrigin.ts";
import type { McpInvocationScope, McpThreadInvocationScope } from "./McpInvocationContext.ts";

type CallerThread = OrchestrationV2ThreadProjection["thread"];

const TEAM_WRITE_RETRIES = 3;

const refuse = (code: OrchestratorMcpFailure["code"], message: string) =>
  new OrchestratorMcpFailure({ code, message });

const INVALID_REQUESTS = new Set([
  "BotOrganizationInvalidError",
  "BotPartInvalidError",
  "BotPartNotFoundError",
]);

const botFailure = (error: { readonly _tag: string; readonly message: string }) =>
  error._tag === "AgentProfileStoreError" || error._tag === "BotOrganizationConflictError"
    ? refuse("orchestration_error", error.message)
    : INVALID_REQUESTS.has(error._tag)
      ? refuse("invalid_request", error.message)
      : refuse("capability_denied", error.message);

const learningFields = (learning: OrchestratorMcpBotSaveInput["learning"]) =>
  learning === undefined
    ? {}
    : learning === "off"
      ? { learnsFromChats: false }
      : { learnsFromChats: true, learns: learning };

/** A part as an agent would write it, so it can be changed and saved again. */
const artSourceOf = ({ art }: BotPart) => {
  if (art.type === "drawing") return botDrawingSource(art);
  if (art.type === "picture") return "A picture sheet. Its file is not kept.";
  const { type: _type, ...move } = art;
  return JSON.stringify(move);
};

const outlineOf = ({ id, name, parentId, tiers }: BotGroup) => ({
  id,
  name,
  parentId,
  tiers: tiers.map((tier) => ({ id: tier.id, name: tier.name })),
});

export const make = Effect.fn("BotTools.make")(function* (dependencies: {
  readonly agentProfiles: AgentProfileService["Service"];
  readonly getSettings: Effect.Effect<ServerSettings | null>;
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
}) {
  const { agentProfiles, getSettings, maxRuntimeMode, loadThread } = dependencies;
  const fileSystem = yield* FileSystem.FileSystem;
  const introduceBot = yield* makeIntroduceBot;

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

  const createBot = Effect.fn("BotTools.create")(function* (
    { scope, thread, binding, runtimeMode }: Effect.Success<ReturnType<typeof loadWriter>>,
    input: OrchestratorMcpBotSaveInput,
  ) {
    const {
      brief,
      name,
      instructions,
      projectIds,
      orchestration,
      spawnPolicy,
      runtimeModeCeiling,
    } = input;
    const isDescribed = brief != null;
    if (
      input.archived !== undefined ||
      (!isDescribed && (name === undefined || instructions === undefined))
    ) {
      return yield* refuse(
        "invalid_request",
        "A new bot needs `brief`, or `name` and `instructions`, and no `archived`. To change a bot, pass its `botId`.",
      );
    }
    if (
      binding !== undefined &&
      input.learning !== undefined &&
      isLearningAbove(input.learning, yield* readBot(binding.profileId))
    ) {
      return yield* refuse("capability_denied", "A bot you create may not learn more than you do.");
    }
    const chosen = {
      // A child starts with its creator's setting.
      ...(binding === undefined ? { learnsFromChats: true } : {}),
      ...learningFields(input.learning),
      customLook: input.wear,
      modelPreference: input.modelPreference ?? undefined,
      toolAccess: input.toolAccess ?? undefined,
    };
    const ceiling =
      runtimeModeCeiling ??
      narrowRuntimeMode(newBotRuntimeModeCeiling(yield* getSettings, projectIds), runtimeMode);
    if (binding === undefined && isRuntimeModeAbove(ceiling, runtimeMode)) {
      return yield* refuse(
        "capability_denied",
        `The ceiling ${ceiling} is above this thread's ${runtimeMode}.`,
      );
    }
    if (binding !== undefined && (projectIds !== undefined || orchestration !== undefined)) {
      return yield* refuse(
        "invalid_request",
        "A bot you create shares your projects. Omit `projectIds` and `orchestration`.",
      );
    }
    const requestKey =
      binding === undefined
        ? undefined
        : yield* dependencies.requestKey(scope, input.clientRequestId);
    const create = (bot: IntroducedBot) =>
      binding === undefined || requestKey === undefined
        ? agentProfiles.create({
            ...bot,
            ...chosen,
            projectIds,
            orchestration,
            spawnPolicy: spawnPolicy ?? NEW_BOT_SPAWN_POLICY,
            runtimeModeCeiling: ceiling,
            createdBy: { kind: "owner" },
          })
        : agentProfiles
            .createChild(
              binding.profileId,
              scope.thread.threadId,
              { ...bot, ...chosen, spawnPolicy, runtimeModeCeiling },
              requestKey,
              {
                runtimeMode,
                spawnPolicy: binding.spawnPolicy,
                ...agentModelPin(binding),
                ...(binding.toolAccess === undefined ? {} : { toolAccess: binding.toolAccess }),
              },
              thread.projectId,
            )
            .pipe(Effect.map(({ child }) => child));
    const described = {
      instructions: instructions ?? "",
      description: input.description ?? undefined,
      appearance: input.appearance ?? undefined,
    };
    return yield* (
      isDescribed
        ? introduceBot(
            {
              ...described,
              brief,
              name,
              modelPreference: input.modelPreference ?? thread.modelSelection,
            },
            create,
          )
        : create({ ...described, name: name ?? "" })
    ).pipe(Effect.mapError(botFailure));
  });

  const changeBot = Effect.fn("BotTools.change")(function* (
    { thread, binding, runtimeMode }: Effect.Success<ReturnType<typeof loadWriter>>,
    botId: AgentProfileId,
    {
      archived,
      wear,
      draw: _draw,
      removeParts,
      learning,
      ...change
    }: Omit<OrchestratorMcpBotSaveInput, "botId" | "clientRequestId">,
    drafts: ReadonlyArray<BotPartDraft>,
  ) {
    const target = yield* readBot(botId);
    if (binding !== undefined) yield* assertEligible(target, thread);
    const bot = binding && managerOf(thread, yield* readTeams);
    const refusal = botUpdateRefusal({ runtimeMode, maxRuntimeMode, bot }, target, {
      ...change,
      archived,
      learning,
    });
    if (refusal !== null) return yield* refuse("capability_denied", refusal);

    const changesFields =
      drafts.length > 0 ||
      Object.values({ ...change, wear, removeParts, learning }).some(
        (value) => value !== undefined,
      );
    if (archived !== undefined && changesFields) {
      return yield* refuse(
        "invalid_request",
        "Pass `archived` on its own, not with other changes.",
      );
    }
    return yield* (
      archived === undefined
        ? agentProfiles.update(
            { ...change, ...learningFields(learning), customLook: wear, profileId: botId },
            drafts,
          )
        : archived
          ? agentProfiles.archive(botId)
          : agentProfiles.unarchive(botId)
    ).pipe(Effect.mapError(botFailure));
  });

  /** The parts a request draws, once every part it names is one the caller may use that way. */
  const readDrafts = Effect.fn("BotTools.readDrafts")(function* (
    { thread, runtimeMode }: Effect.Success<ReturnType<typeof loadWriter>>,
    { wear = [], draw = [], removeParts = [] }: OrchestratorMcpBotSaveInput,
  ) {
    const changed = [...draw.flatMap(({ id }) => id ?? []), ...removeParts];
    if (wear.length > 0 || changed.length > 0) {
      const { parts } = yield* agentProfiles.partIndex.pipe(Effect.mapError(botFailure));
      const unknown = [...wear, ...changed].find((id) => !parts.has(id));
      if (unknown !== undefined) {
        return yield* refuse("invalid_request", `Look part ${unknown} is not in the library.`);
      }
      const retyped = draw.find(({ id, kind }) => id !== undefined && parts.get(id)?.kind !== kind);
      if (retyped !== undefined) {
        return yield* refuse("invalid_request", `Part ${retyped.id} is of another kind.`);
      }
    }
    if (changed.length > 0) {
      const teams = yield* readTeams;
      const bot = managerOf(thread, teams);
      for (const id of changed) {
        const refusal = botPartRefusal(bot, id, teams.profiles);
        if (refusal !== null) return yield* refuse("capability_denied", refusal);
      }
    }
    return yield* Effect.forEach(
      draw,
      Effect.fnUntraced(function* ({ id, kind, name, art }) {
        if (kind !== "character" || art.trimStart().startsWith("<")) {
          const drawn = yield* readBotArt(kind, art).pipe(Effect.mapError(botFailure));
          return { id, kind, name, art: drawn } satisfies BotPartDraft;
        }
        // The server reads this file for the caller, who may not be allowed to read it itself.
        if (runtimeMode !== "full-access") {
          return yield* refuse(
            "capability_denied",
            "Only full-access threads may pass a picture's path. Draw the character as SVG.",
          );
        }
        const read = yield* readBotPicture(art.trim()).pipe(
          Effect.provideService(FileSystem.FileSystem, fileSystem),
          Effect.mapError(botFailure),
        );
        return { id, kind, name, ...read } satisfies BotPartDraft;
      }),
    );
  });

  const savedBot = Effect.fn("BotTools.savedBot")(function* (
    bot: AgentProfile,
    removeParts: ReadonlyArray<BotPartId> = [],
  ) {
    yield* Effect.forEach(
      removeParts,
      (partId) => agentProfiles.setPartRemoved({ partId, removed: true }),
      { discard: true },
    );
    if (bot.customLook === undefined) return { bot } satisfies OrchestratorMcpBotResult;
    const parts = yield* agentProfiles.parts(bot.customLook);
    return {
      bot,
      wears: parts.map(({ id, kind, name }) => ({ id, kind, name })),
    } satisfies OrchestratorMcpBotResult;
  }, Effect.mapError(botFailure));

  const botSave = Effect.fn("BotTools.save")(function* (
    callerScope: McpInvocationScope,
    input: OrchestratorMcpBotSaveInput,
  ) {
    const writer = yield* loadWriter(callerScope, "bot_save");
    const drafts = yield* readDrafts(writer, input);
    if (input.botId === undefined) {
      const bot = yield* createBot(writer, input);
      // A repeated request gets the bot it made before, which may have changed since.
      const isNew = DateTime.Equivalence(bot.createdAt, bot.updatedAt);
      return yield* savedBot(
        isNew && drafts.length > 0
          ? yield* agentProfiles
              .update({ profileId: bot.id }, drafts)
              .pipe(Effect.mapError(botFailure))
          : bot,
        input.removeParts,
      );
    }
    const { botId: named, clientRequestId: _requestId, ...change } = input;
    const botId = named === "self" ? writer.binding?.profileId : named;
    if (botId === undefined) {
      return yield* refuse("invalid_request", "This thread does not run as a bot. Name one.");
    }
    return yield* savedBot(yield* changeBot(writer, botId, change, drafts), input.removeParts);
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
    const { parts } = yield* agentProfiles.partIndex.pipe(Effect.mapError(botFailure));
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
      return [
        { ...agentProfileSummaryOf(profile, parts), ...(team === undefined ? {} : { team }) },
      ];
    });
    return {
      bots,
      groups: organization.groups.map(outlineOf),
    } satisfies OrchestratorMcpBotListResult;
  });

  const drawingHelp = Effect.fn("BotTools.drawingHelp")(function* (
    thread: CallerThread,
    { customLook = [] }: AgentProfile,
  ) {
    const parts = yield* agentProfiles.parts().pipe(Effect.mapError(botFailure));
    const teams = yield* readTeams;
    const bot = managerOf(thread, teams);
    return {
      guide: BOT_DRAWING_GUIDE,
      wears: customLook
        .flatMap((id) => parts.find((part) => part.id === id) ?? [])
        .map((part) => ({
          id: part.id,
          kind: part.kind,
          name: part.name,
          art: artSourceOf(part),
        })),
      library: parts.map(({ id, kind, name }) => ({
        id,
        kind,
        name,
        editable: botPartRefusal(bot, id, teams.profiles) === null,
      })),
    } satisfies OrchestratorMcpBotGetResult["drawing"];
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
    const { parts } = yield* agentProfiles.partIndex.pipe(Effect.mapError(botFailure));
    const summaryOf = (profile: AgentProfile) => agentProfileSummaryOf(profile, parts);
    return {
      bot: summaryOf(lineage.profile),
      ...(readsInstructions ? { instructions: lineage.profile.instructions } : {}),
      parent:
        lineage.parent !== null && isVisible(lineage.parent) ? summaryOf(lineage.parent) : null,
      children: lineage.children.filter(isVisible).map(summaryOf),
      auditEvents: lineage.auditEvents,
      ...(input.drawing === true ? { drawing: yield* drawingHelp(thread, lineage.profile) } : {}),
    } satisfies OrchestratorMcpBotGetResult;
  });

  return { botSave, botOrganize, botList, botGet };
});

export type BotTools = Effect.Success<ReturnType<typeof make>>;
