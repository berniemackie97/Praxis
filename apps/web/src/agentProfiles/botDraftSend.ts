import type { AgentProfileId } from "@t3tools/contracts";

/** What a bot draft does when sent: nothing, launch a bot, create one first, or refuse. */
export type BotSendPlan =
  | { readonly kind: "none" }
  | { readonly kind: "launch"; readonly profileId: AgentProfileId }
  | { readonly kind: "create"; readonly name: string; readonly instructions: string }
  | { readonly kind: "invalid"; readonly reason: "name-required" };

/**
 * The bot part of a send. A draft for an existing bot launches it; a new-bot draft creates the
 * profile first, with the message as its job, unless a previous attempt already made it.
 */
export function planBotSend(input: {
  readonly draft:
    | { readonly agentProfileId?: AgentProfileId; readonly newBotName?: string }
    | null
    | undefined;
  readonly message: string;
}): BotSendPlan {
  const draft = input.draft;
  if (draft?.newBotName === undefined) {
    return draft?.agentProfileId === undefined
      ? { kind: "none" }
      : { kind: "launch", profileId: draft.agentProfileId };
  }
  if (draft.agentProfileId !== undefined) {
    return { kind: "launch", profileId: draft.agentProfileId };
  }
  const name = draft.newBotName.trim();
  return name.length === 0
    ? { kind: "invalid", reason: "name-required" }
    : { kind: "create", name, instructions: input.message };
}

/** The bot fields a draft keeps after its bot could not be created: its name and the refusal. */
function botDraftAfterCreateFailure(input: { readonly name: string; readonly error: string }): {
  readonly newBotName: string;
  readonly botError: string;
} {
  return { newBotName: input.name, botError: input.error };
}

export type BotCreateOutcome =
  | { readonly ok: true; readonly profileId: AgentProfileId }
  | { readonly ok: false; readonly error: string };

/**
 * What a new-bot draft does once its profile write answered: launch the bot it made, or keep the
 * draft (name and message untouched) with the server's refusal. A refusal launches nothing.
 */
export function botLaunchAfterCreate(input: {
  readonly name: string;
  readonly outcome: BotCreateOutcome;
}):
  | {
      readonly launchProfileId: AgentProfileId;
      readonly draft: { readonly agentProfileId: AgentProfileId; readonly newBotName: string };
    }
  | {
      readonly launchProfileId: null;
      readonly draft: { readonly newBotName: string; readonly botError: string };
    } {
  if (input.outcome.ok) {
    return {
      launchProfileId: input.outcome.profileId,
      draft: { agentProfileId: input.outcome.profileId, newBotName: input.name },
    };
  }
  return {
    launchProfileId: null,
    draft: botDraftAfterCreateFailure({ name: input.name, error: input.outcome.error }),
  };
}
