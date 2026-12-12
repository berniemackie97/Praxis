import { RegistryContext } from "@effect/atom-react";
import {
  runAtomCommand,
  squashAtomCommandFailure,
  type AtomCommand,
} from "@t3tools/client-runtime/state/runtime";
import { AuthKnowledgeReadScope, type EnvironmentId } from "@t3tools/contracts";
import { useContext, useEffect, useRef, useState } from "react";

import { useEnvironmentPresentation } from "../state/presentation";
import { useEnvironmentScope } from "../state/session";

import {
  createKnowledgeSurface,
  type KnowledgeSurface,
  type KnowledgeSurfaceSnapshot,
  type KnowledgeSurfaceStatus,
  type KnowledgeSurfaceTransport,
} from "./knowledgeSurface";
import {
  knowledgeAuthorizationCommand,
  knowledgeOpenCommand,
  knowledgePairCommand,
  knowledgeSearchCommand,
  knowledgeStatusCommand,
} from "./knowledgeCommands";

export interface KnowledgeSurfaceHandle {
  readonly surface: KnowledgeSurface;
  readonly snapshot: KnowledgeSurfaceSnapshot;
  readonly refreshStatus: () => Promise<KnowledgeSurfaceStatus>;
  readonly pair: (bundle: {
    readonly certificate: string;
    readonly code: string;
  }) => Promise<KnowledgeSurfaceStatus>;
}

interface KnowledgeSurfaceState {
  readonly environmentId: EnvironmentId;
  readonly surface: KnowledgeSurface;
  readonly refreshStatus: () => Promise<KnowledgeSurfaceStatus>;
  readonly pair: KnowledgeSurfaceHandle["pair"];
}

export function useKnowledgeSurface(environmentId: EnvironmentId): KnowledgeSurfaceHandle {
  const registry = useContext(RegistryContext);
  const [snapshot, setSnapshot] = useState<KnowledgeSurfaceSnapshot | null>(null);
  const [state, setState] = useState<KnowledgeSurfaceState>(() => ({
    environmentId,
    ...makeKnowledgeSurface(registry, environmentId, setSnapshot),
  }));

  if (state.environmentId !== environmentId) {
    state.surface.close();
    const created = makeKnowledgeSurface(registry, environmentId, setSnapshot);
    setState({ environmentId, ...created });
    setSnapshot(created.surface.snapshot());
  }

  const { surface } = state;
  const { presentation } = useEnvironmentPresentation(environmentId);
  const connected = presentation?.connection.phase === "connected";
  const permitted = useEnvironmentScope(environmentId, AuthKnowledgeReadScope);
  const wasConnectedRef = useRef(connected);
  const wasPermittedRef = useRef(permitted);

  // Connection loss and permission loss invalidate retained content immediately,
  // through the authoritative presentation/session atoms. Reconnection or scope
  // restoration never brings content back: the surface generation has advanced,
  // so only a fresh search can show anything again.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the surface when the authoritative connection or permission atoms change
  useEffect(() => {
    const wasConnected = wasConnectedRef.current;
    const wasPermitted = wasPermittedRef.current;
    wasConnectedRef.current = connected;
    wasPermittedRef.current = permitted;
    if ((wasConnected && !connected) || (wasPermitted && !permitted)) {
      surface.handleWake();
    }
  }, [connected, permitted, surface]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps window wake listeners and the surface lifetime in step while mounted
  useEffect(() => {
    const wake = () => {
      if (document.visibilityState === "visible") surface.handleWake();
    };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("focus", wake);
    return () => {
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("focus", wake);
      surface.close();
    };
  }, [surface]);

  return {
    surface,
    snapshot: snapshot ?? surface.snapshot(),
    refreshStatus: state.refreshStatus,
    pair: state.pair,
  };
}

function makeKnowledgeSurface(
  registry: Parameters<typeof runAtomCommand>[0],
  environmentId: EnvironmentId,
  onChange: (snapshot: KnowledgeSurfaceSnapshot) => void,
) {
  const execute = async <W, A, E>(command: AtomCommand<W, A, E>, input: W): Promise<A> => {
    const result = await runAtomCommand(registry, command, input, {
      reportFailure: false,
      reportDefect: false,
    });
    if (result._tag === "Success") return result.value;
    throw squashAtomCommandFailure(result);
  };
  const refreshStatus = async (): Promise<KnowledgeSurfaceStatus> =>
    (
      await execute(knowledgeStatusCommand, {
        environmentId,
        input: {},
      })
    ).state;
  const transport: KnowledgeSurfaceTransport = {
    search: (input) => execute(knowledgeSearchCommand, { environmentId, input }),
    open: (citation) => execute(knowledgeOpenCommand, { environmentId, input: { citation } }),
    authorization: () => execute(knowledgeAuthorizationCommand, { environmentId, input: {} }),
  };
  return {
    surface: createKnowledgeSurface({
      transport,
      status: refreshStatus,
      now: () => performance.now(),
      setTimer: (callback, delayMs) => setTimeout(callback, delayMs),
      clearTimer: (timerHandle) => clearTimeout(timerHandle as ReturnType<typeof setTimeout>),
      onChange,
    }),
    refreshStatus,
    pair: async (bundle: { readonly certificate: string; readonly code: string }) =>
      (
        await execute(knowledgePairCommand, {
          environmentId,
          input: { contract: "knowledge/1" as const, ...bundle },
        })
      ).state,
  };
}
