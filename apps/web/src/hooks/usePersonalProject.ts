import { RegistryContext } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts";
import type { AtomRegistry } from "effect/reactivity";
import { msg, useMessages, type M } from "gt-react";
import { useContext } from "react";

import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import {
  type EnvironmentPresentation,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "~/state/environments";
import { projectEnvironment } from "~/state/projects";
import { type NewThreadHandler, useNewThreadHandler } from "./useHandleNewThread";

function reportPersonalFailure(m: M, title: string, error: unknown) {
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title,
      description: thrownErrorMessage(error, m) ?? m(msg("An error occurred.")),
    }),
  );
}

type PersonalEnvironment = Pick<EnvironmentPresentation, "connection"> & {
  readonly environmentId: EnvironmentId;
};

function createPersonalProjectActions(input: {
  readonly environments: () => Iterable<PersonalEnvironment>;
  readonly primaryEnvironmentId: () => EnvironmentId | null;
  readonly registry: AtomRegistry.AtomRegistry;
  readonly handleNewThread: NewThreadHandler;
  readonly m: M;
}) {
  const isConnected = (environmentId: EnvironmentId | null): boolean => {
    if (environmentId === null) return false;
    for (const entry of input.environments()) {
      if (entry.environmentId === environmentId) {
        return entry.connection.phase === "connected";
      }
    }
    return false;
  };

  const personalEnvironmentId = (fallback: EnvironmentId | null): EnvironmentId | null => {
    const primary = input.primaryEnvironmentId();
    if (primary !== null && isConnected(primary)) return primary;
    if (fallback !== null && isConnected(fallback)) return fallback;
    const connected = [...input.environments()].filter(
      (entry) => entry.connection.phase === "connected",
    );
    return connected.length === 1 ? (connected[0]?.environmentId ?? null) : null;
  };

  const openPersonalProject = async (
    environmentId: EnvironmentId,
    failureTitle = input.m(msg("Could not start a personal conversation")),
  ): Promise<EnvironmentProject | null> => {
    const command = projectEnvironment.openPersonal;
    const result = await runAtomCommand(
      input.registry,
      command,
      { environmentId, input: {} },
      { label: command.label, reportFailure: false, reportDefect: true },
    );
    if (result._tag === "Success") return result.value;
    if (!isAtomCommandInterrupted(result)) {
      reportPersonalFailure(input.m, failureTitle, squashAtomCommandFailure(result));
    }
    return null;
  };

  const startPersonalThread = async (environmentId: EnvironmentId) => {
    const project = await openPersonalProject(environmentId);
    if (project) {
      await input
        .handleNewThread(scopeProjectRef(project.environmentId, project.id))
        .catch((error: unknown) =>
          reportPersonalFailure(
            input.m,
            input.m(msg("Could not start a personal conversation")),
            error,
          ),
        );
    }
  };

  return { personalEnvironmentId, openPersonalProject, startPersonalThread };
}

export function usePersonalProject() {
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const registry = useContext(RegistryContext);
  const handleNewThread = useNewThreadHandler();
  const m = useMessages();
  return createPersonalProjectActions({
    environments: () => environments,
    primaryEnvironmentId: () => primaryEnvironmentId,
    registry,
    handleNewThread,
    m,
  });
}
