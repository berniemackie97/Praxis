import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { agentProfileSummariesOf } from "@t3tools/client-runtime/state/agent-profiles";
import {
  type AtomCommand,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type {
  AgentProfile,
  AgentProfileSummary,
  AgentProfilesCreateInput,
  AgentProfilesUpdateInput,
  BotPartId,
  EnvironmentId,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { useContext, useState } from "react";

import {
  agentProfileAtoms,
  agentProfilesArchiveCommand,
  agentProfilesCreateCommand,
  agentProfilesGetCommand,
  agentProfilesUnarchiveCommand,
  agentProfilesUpdateCommand,
} from "../state/agentProfiles";

/**
 * Reads live Argos agent profile summaries and edits one environment's profiles. Full profiles
 * (including instructions) are fetched on demand via `get` when opening an editor. Server errors
 * are kept verbatim so the page never hides a refusal behind client-side gating.
 */
export function useAgentProfiles(environmentId: EnvironmentId | null) {
  const registry = useContext(RegistryContext);
  const live = useAtomValue(agentProfileAtoms.profiles(environmentId));
  const [error, setError] = useState<string | null>(null);

  const run = async <W, A, E>(command: AtomCommand<W, A, E>, input: W) => {
    const result = await runAtomCommand(registry, command, input, {
      reportFailure: false,
      reportDefect: false,
    });
    if (result._tag !== "Success") {
      setError(thrownErrorMessage(squashAtomCommandFailure(result)));
      return undefined;
    }
    setError(null);
    return result.value;
  };

  const get = async (profileId: AgentProfileSummary["id"]): Promise<AgentProfile | undefined> => {
    if (environmentId === null) return undefined;
    return run(agentProfilesGetCommand, { environmentId, input: { profileId } });
  };
  const create = async (input: AgentProfilesCreateInput) => {
    if (environmentId === null) return undefined;
    return run(agentProfilesCreateCommand, { environmentId, input });
  };
  const update = async (input: AgentProfilesUpdateInput) => {
    if (environmentId === null) return undefined;
    return run(agentProfilesUpdateCommand, { environmentId, input });
  };
  const setArchived = async (profileId: AgentProfileSummary["id"], archived: boolean) => {
    if (environmentId === null) return undefined;
    return run(archived ? agentProfilesArchiveCommand : agentProfilesUnarchiveCommand, {
      environmentId,
      input: { profileId },
    });
  };
  const setPartRemoved = async (partId: BotPartId, removed: boolean) => {
    if (environmentId === null) return undefined;
    return run(agentProfileAtoms.setPartRemoved, { environmentId, input: { partId, removed } });
  };

  const streamError = AsyncResult.isFailure(live)
    ? thrownErrorMessage(Cause.squash(live.cause))
    : null;
  return {
    profiles: environmentId === null ? [] : agentProfileSummariesOf(live),
    error: error ?? streamError,
    get,
    create,
    update,
    setArchived,
    setPartRemoved,
  };
}
