// oxlint-disable t3code/no-mock-soup-in-tests -- Tests the inbox's review/search/forget calls without a live WebSocket server.
import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  MemoryId,
  MemoryProposalId,
  type MemoryHit,
  type MemoryProposal,
  type MemoryRecord,
} from "@t3tools/contracts/logosMemory";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { MemorySettings } from "./MemorySettings";

const environmentId = EnvironmentId.make("local");
const now = DateTime.makeUnsafe("2026-12-19T10:00:00.000Z");

const state = vi.hoisted(() => ({
  proposals: vi.fn(),
  review: vi.fn(),
  search: vi.fn(),
  correct: vi.fn(),
  forget: vi.fn(),
  history: vi.fn(),
}));

const proposal: MemoryProposal = {
  id: MemoryProposalId.make("proposal:1"),
  scope: { kind: "personal" },
  kind: "semantic.fact",
  text: "The staging database resets at midnight.",
  evidence: [{ kind: "message", ref: "thread:1/message:1" }],
  confidence: 0.6,
  importance: 0.5,
  status: "pending",
  source: "extraction",
  createdAt: now,
};

const record: MemoryRecord = {
  id: MemoryId.make("memory:1"),
  scope: { kind: "personal" },
  kind: "semantic.fact",
  text: "The staging database resets at midnight.",
  status: "active",
  sensitivity: "internal",
  confidence: 0.6,
  importance: 0.5,
  revision: 1,
  evidence: [{ kind: "message", ref: "thread:1/message:1" }],
  createdAt: now,
  updatedAt: now,
};

const hit: MemoryHit = { record, score: 3, matchedTerms: ["staging"] };

vi.mock(import("../state/environments"), async (original) => ({
  ...(await original()),
  usePrimaryEnvironmentId: () => environmentId,
}));

vi.mock(import("../state/logosMemory"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    memoryProposalsCommand: {
      ...actual.memoryProposalsCommand,
      run: (_registry, input) => state.proposals(input),
    },
    memoryReviewCommand: {
      ...actual.memoryReviewCommand,
      run: (_registry, input) => state.review(input),
    },
    memorySearchCommand: {
      ...actual.memorySearchCommand,
      run: (_registry, input) => state.search(input),
    },
    memoryCorrectCommand: {
      ...actual.memoryCorrectCommand,
      run: (_registry, input) => state.correct(input),
    },
    memoryForgetCommand: {
      ...actual.memoryForgetCommand,
      run: (_registry, input) => state.forget(input),
    },
    memoryHistoryCommand: {
      ...actual.memoryHistoryCommand,
      run: (_registry, input) => state.history(input),
    },
  };
});

it("reviews a proposal, searches a scope, and forgets a record through the server", async () => {
  state.proposals.mockReset().mockReturnValue(Effect.succeed({ proposals: [proposal] }));
  state.review
    .mockReset()
    .mockReturnValue(
      Effect.succeed({ proposal: { ...proposal, status: "accepted" }, memory: record }),
    );
  state.search.mockReset().mockReturnValue(Effect.succeed({ hits: [hit], truncated: false }));
  state.forget.mockReset().mockReturnValue(Effect.succeed({}));

  const registry = AtomRegistry.make();
  await using screen = await render(
    <RegistryContext.Provider value={registry}>
      <MemorySettings />
    </RegistryContext.Provider>,
  );

  await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
  expect(state.proposals).toHaveBeenCalledWith({
    environmentId,
    input: { status: "pending", limit: 50 },
  });
  await expect.element(screen.getByText(proposal.text)).toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: "Accept" }));
  expect(state.review).toHaveBeenCalledWith({
    environmentId,
    input: { proposalId: proposal.id, decision: "accept", actor: "owner" },
  });

  await userEvent.type(screen.getByLabelText("Search memory"), "staging");
  await userEvent.click(screen.getByRole("button", { name: "Search" }));
  expect(state.search).toHaveBeenCalledWith({
    environmentId,
    input: { query: "staging", limit: 20, scope: { kind: "personal" } },
  });
  await expect.element(screen.getByText("revision 1", { exact: false })).toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: "Forget" }));
  expect(state.forget).toHaveBeenCalledWith({
    environmentId,
    input: {
      memoryId: record.id,
      actor: "owner",
      reason: "Forgotten from the memory inbox.",
    },
  });
});
