import { RegistryContext } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  type AtomCommand,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  MemoryCorrectInput,
  MemoryId,
  MemoryHistoryResult,
  MemoryHit,
  MemoryProposal,
  MemoryRememberInput,
  MemoryScope,
  MemorySearchInput,
} from "@t3tools/contracts/logosMemory";
import { useContext, useState } from "react";

import {
  memoryCorrectCommand,
  memoryForgetCommand,
  memoryHistoryCommand,
  memoryProposalsCommand,
  memoryRememberCommand,
  memoryReviewCommand,
  memorySearchCommand,
} from "../state/logosMemory";

/**
 * The memory inbox and scoped view for one environment. Reads are pulled on demand and after each
 * write, so a reviewed proposal leaves the pending list at once; the server stays the authority
 * and its refusal is shown verbatim.
 */
export function useLogosMemory(environmentId: EnvironmentId | null) {
  const registry = useContext(RegistryContext);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [proposals, setProposals] = useState<ReadonlyArray<MemoryProposal>>([]);
  const [hits, setHits] = useState<ReadonlyArray<MemoryHit>>([]);
  const [truncated, setTruncated] = useState(false);
  const [history, setHistory] = useState<MemoryHistoryResult | null>(null);

  const run = async <W, A, E>(command: AtomCommand<W, A, E>, input: W) => {
    setBusy(true);
    const result = await runAtomCommand(registry, command, input, {
      reportFailure: false,
      reportDefect: false,
    });
    setBusy(false);
    if (result._tag !== "Success") {
      setError(thrownErrorMessage(squashAtomCommandFailure(result)));
      return undefined;
    }
    setError(null);
    return result.value;
  };

  const refreshProposals = async () => {
    if (environmentId === null) return;
    const result = await run(memoryProposalsCommand, {
      environmentId,
      input: { status: "pending", limit: 50 },
    });
    if (result !== undefined) setProposals(result.proposals);
  };

  const review = async (
    proposalId: MemoryProposal["id"],
    decision: "accept" | "reject",
    reason?: string,
  ) => {
    if (environmentId === null) return;
    const result = await run(memoryReviewCommand, {
      environmentId,
      input: {
        proposalId,
        decision,
        actor: "owner",
        ...(reason === undefined || reason.trim() === "" ? {} : { reason }),
      },
    });
    if (result !== undefined) await refreshProposals();
  };

  const search = async (input: Omit<MemorySearchInput, "limit"> & { readonly limit?: number }) => {
    if (environmentId === null) return;
    const result = await run(memorySearchCommand, {
      environmentId,
      input: { ...input, limit: input.limit ?? 20 },
    });
    if (result !== undefined) {
      setHits(result.hits);
      setTruncated(result.truncated);
      setHistory(null);
    }
  };

  const correct = async (input: Omit<MemoryCorrectInput, "actor">) => {
    if (environmentId === null) return;
    const result = await run(memoryCorrectCommand, {
      environmentId,
      input: { ...input, actor: "owner" },
    });
    if (result !== undefined)
      setHits((current) =>
        current.map((hit) => (hit.record.id === result.id ? { ...hit, record: result } : hit)),
      );
  };

  const forget = async (memoryId: MemoryId) => {
    if (environmentId === null) return false;
    const result = await run(memoryForgetCommand, {
      environmentId,
      // Older servers require a reason.
      input: { memoryId, actor: "owner", reason: "Forgotten from the memory inbox." },
    });
    if (result !== undefined) {
      setHits((current) => current.filter((hit) => hit.record.id !== memoryId));
      setHistory(null);
    }
    return result !== undefined;
  };

  const remember = async (input: MemoryRememberInput) =>
    environmentId === null ? undefined : run(memoryRememberCommand, { environmentId, input });

  const readHistory = async (memoryId: MemoryHistoryResult["memoryId"]) => {
    if (environmentId === null) return;
    const result = await run(memoryHistoryCommand, { environmentId, input: { memoryId } });
    if (result !== undefined) setHistory(result);
  };

  return {
    error,
    busy,
    proposals,
    hits,
    truncated,
    history,
    refreshProposals,
    review,
    search,
    correct,
    forget,
    remember,
    readHistory,
  };
}

export type LogosMemoryHandle = ReturnType<typeof useLogosMemory>;
export type LogosMemoryScope = MemoryScope;
