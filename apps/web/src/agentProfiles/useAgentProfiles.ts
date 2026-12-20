import { RegistryContext } from "@effect/atom-react";
import {
  type AtomCommand,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type {
  AgentProfile,
  AgentProfilesCreateInput,
  AgentProfilesUpdateInput,
  EnvironmentId,
} from "@t3tools/contracts";
import { useContext, useEffect, useState, useSyncExternalStore } from "react";

import {
  agentProfilesArchiveCommand,
  agentProfilesCreateCommand,
  agentProfilesListCommand,
  agentProfilesListVersion,
  agentProfilesUnarchiveCommand,
  agentProfilesUpdateCommand,
  refreshAgentProfiles,
  subscribeToAgentProfiles,
} from "../state/agentProfiles";

/**
 * Lists and edits one environment's Argos agent profiles. Server errors are kept verbatim so
 * the page never hides a refusal behind client-side gating.
 */
export function useAgentProfiles(environmentId: EnvironmentId | null) {
  const registry = useContext(RegistryContext);
  const [profiles, setProfiles] = useState<ReadonlyArray<AgentProfile>>([]);
  const [error, setError] = useState<string | null>(null);
  const version = useSyncExternalStore(subscribeToAgentProfiles, () =>
    agentProfilesListVersion(environmentId),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads server state; there is no render-time source for it
  useEffect(() => {
    if (environmentId === null) return;
    let cancelled = false;
    void runAtomCommand(
      registry,
      agentProfilesListCommand,
      { environmentId, input: { includeArchived: true } },
      { reportFailure: false, reportDefect: false },
    )
      .then((result) => {
        if (cancelled) return;
        if (result._tag === "Success") {
          setProfiles(result.value.profiles);
          setError(null);
        } else {
          setError(thrownErrorMessage(squashAtomCommandFailure(result)));
        }
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(thrownErrorMessage(cause));
      });
    return () => {
      cancelled = true;
    };
  }, [environmentId, registry, version]); // oxlint-disable-line react/exhaustive-effect-dependencies -- version is the refetch trigger after a profile write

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

  const upsert = (profile: AgentProfile) =>
    setProfiles((current) => {
      const index = current.findIndex((candidate) => candidate.id === profile.id);
      return index === -1
        ? [...current, profile]
        : current.map((candidate) => (candidate.id === profile.id ? profile : candidate));
    });

  const create = async (input: AgentProfilesCreateInput) => {
    if (environmentId === null) return undefined;
    const created = await run(agentProfilesCreateCommand, { environmentId, input });
    if (created !== undefined) {
      upsert(created);
      refreshAgentProfiles(environmentId);
    }
    return created;
  };
  const update = async (input: AgentProfilesUpdateInput) => {
    if (environmentId === null) return undefined;
    const updated = await run(agentProfilesUpdateCommand, { environmentId, input });
    if (updated !== undefined) {
      upsert(updated);
      refreshAgentProfiles(environmentId);
    }
    return updated;
  };
  const setArchived = async (profileId: AgentProfile["id"], archived: boolean) => {
    if (environmentId === null) return undefined;
    const changed = await run(
      archived ? agentProfilesArchiveCommand : agentProfilesUnarchiveCommand,
      { environmentId, input: { profileId } },
    );
    if (changed !== undefined) {
      upsert(changed);
      refreshAgentProfiles(environmentId);
    }
    return changed;
  };

  // A disconnected page shows nothing without writing state from the effect.
  return { profiles: environmentId === null ? [] : profiles, error, create, update, setArchived };
}
