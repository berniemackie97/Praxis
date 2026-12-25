import {
  type AgentProfile,
  AgentProfileNameConflictError,
  type AgentProfilesMeetInput,
  type AgentProfileSummary,
} from "@t3tools/contracts/agentProfile";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import * as Schema from "effect/Schema";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { msg, type M, type Msg } from "gt-i18n";

import { thrownErrorMessage } from "../errors/translatable.ts";
import { type BotLook, botLookInput, type BotStarter, sameBotLook } from "./botAppearance.ts";
import { sameBotModel } from "./botConversations.ts";
import { type AtomCommand, runAtomCommand, squashAtomCommandFailure } from "./runtime.ts";

export const BOT_BRIEF_EXAMPLES: ReadonlyArray<string | Msg> = [
  msg("A happy friend who listens to me"),
  msg("Plans cheap dinners for the week"),
  msg("A snarky nerd who fixes my computer"),
];

export const BOT_MEETING_SLOW_MS = 1000;

export interface BotMeetingDraft {
  readonly brief: string;
  /** Empty when the server picks it. */
  readonly name: string;
  /** Null when the server picks it. */
  readonly look: BotLook | null;
  readonly modelPreference: ModelSelection | null;
  /** Null for all projects. */
  readonly projectId: ProjectId | null;
  /** Null for outside any project. */
  readonly chatProjectId: ProjectId | null;
  readonly learnsFromChats: boolean;
  readonly starter: BotStarter | null;
}

export function newBotMeeting(
  starter: BotStarter | null,
  resolve: (message: string | Msg) => string,
  name = "",
): BotMeetingDraft {
  return {
    brief: starter === null ? "" : resolve(starter.about),
    name: starter?.name ?? name,
    look: starter?.look ?? null,
    modelPreference: null,
    projectId: null,
    chatProjectId: null,
    learnsFromChats: true,
    starter,
  };
}

export function isBotMeetingChanged(draft: BotMeetingDraft, initial: BotMeetingDraft): boolean {
  return (
    draft.brief.trim() !== initial.brief.trim() ||
    draft.name.trim() !== initial.name.trim() ||
    draft.projectId !== initial.projectId ||
    draft.chatProjectId !== initial.chatProjectId ||
    draft.learnsFromChats !== initial.learnsFromChats ||
    !sameBotModel(draft.modelPreference, initial.modelPreference) ||
    !(draft.look === null || initial.look === null
      ? draft.look === initial.look
      : sameBotLook(draft.look, initial.look))
  );
}

export function botMeeting(input: {
  readonly draft: BotMeetingDraft;
  readonly profiles: ReadonlyArray<AgentProfileSummary>;
  readonly projects: ReadonlyArray<{ readonly id: ProjectId }>;
  readonly resolve: (message: string | Msg) => string;
}): {
  readonly nameTaken: boolean;
  readonly valid: boolean;
  readonly chatProjectId: ProjectId | null;
  readonly profile: AgentProfilesMeetInput;
} {
  const { draft, profiles, projects, resolve } = input;
  const brief = draft.brief.trim();
  const name = draft.name.trim();
  const known = (id: ProjectId | null) => id === null || projects.some((item) => item.id === id);
  const nameTaken =
    name !== "" &&
    profiles.some(
      (profile) => profile.archivedAt == null && profile.name.toLowerCase() === name.toLowerCase(),
    );
  return {
    nameTaken,
    valid: brief !== "" && !nameTaken && known(draft.projectId),
    chatProjectId: draft.projectId ?? (known(draft.chatProjectId) ? draft.chatProjectId : null),
    profile: {
      brief,
      learnsFromChats: draft.learnsFromChats,
      ...(name === "" ? {} : { name }),
      ...(draft.look === null
        ? {}
        : { appearance: botLookInput(draft.look).appearance ?? undefined }),
      ...(draft.modelPreference === null ? {} : { modelPreference: draft.modelPreference }),
      ...(draft.projectId === null ? {} : { projectIds: [draft.projectId] }),
      ...(draft.starter === null
        ? {}
        : {
            description: resolve(draft.starter.role),
            spawnPolicy: { canCreateAgents: false, maxChildDepth: 0, maxChildren: 0 },
          }),
    },
  };
}

type Command<Input, Output> = AtomCommand<
  { readonly environmentId: EnvironmentId; readonly input: Input },
  Output,
  unknown
>;

/** `name` when another client took the name after the list loaded. */
export type BotMeetingProblem = "name" | { readonly message: string };

export async function meetBot(
  registry: AtomRegistry.AtomRegistry,
  commands: {
    readonly meet: Command<AgentProfilesMeetInput, AgentProfile>;
    readonly openScratch: Command<{}, { readonly id: ProjectId }>;
  },
  request: {
    readonly environmentId: EnvironmentId;
    readonly meeting: Pick<ReturnType<typeof botMeeting>, "chatProjectId" | "profile">;
    readonly opensChat: boolean;
    readonly resolve: M;
  },
): Promise<
  | { readonly bot: AgentProfile; readonly chatProjectId: ProjectId | null }
  | { readonly problem: BotMeetingProblem }
> {
  const { environmentId, meeting, resolve } = request;
  const quiet = { reportFailure: false };
  let chatProjectId = meeting.chatProjectId;
  // First, so a chat that cannot open never leaves a bot behind.
  if (request.opensChat && chatProjectId === null) {
    const place = await runAtomCommand(
      registry,
      commands.openScratch,
      { environmentId, input: {} },
      quiet,
    );
    if (place._tag !== "Success") {
      return { problem: { message: resolve(msg("Couldn’t open the chat. Try again.")) } };
    }
    chatProjectId = place.value.id;
  }
  const met = await runAtomCommand(
    registry,
    commands.meet,
    { environmentId, input: meeting.profile },
    quiet,
  );
  if (met._tag === "Success") return { bot: met.value, chatProjectId };
  const error = squashAtomCommandFailure(met);
  if (isNameTaken(error)) return { problem: "name" };
  const message = thrownErrorMessage(error, resolve) ?? resolve(msg("Couldn’t create the bot."));
  return { problem: { message } };
}

const isNameTaken = Schema.is(AgentProfileNameConflictError);
