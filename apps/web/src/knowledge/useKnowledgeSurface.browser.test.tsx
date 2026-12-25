import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";

const state = vi.hoisted(() => ({ connected: true, permitted: true, searchCalls: 0 }));

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- Knowledge browser tests replace the session/presentation modules; there is no server to run.
vi.mock(import("../state/session"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentScope: () => state.permitted,
}));

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- Knowledge browser tests replace the session/presentation modules; there is no server to run.
vi.mock(import("../state/presentation"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentPresentation: () =>
    ({
      isReady: true,
      presentation: state.connected
        ? { connection: { phase: "connected" } }
        : { connection: { phase: "disconnected" } },
    }) as never,
}));

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- Knowledge browser tests replace the session/presentation modules; there is no server to run.
vi.mock(import("./knowledgeCommands"), () => {
  const citation = {
    sourceId: "11111111-1111-4111-8111-111111111111",
    itemId: "22222222-2222-4222-8222-222222222222",
    revisionId: 1,
    sourceDigest: "a".repeat(64),
    processorKey: "source-text-v1" as const,
    textDigest: "b".repeat(64),
    locator: { byteOffset: 0, byteLength: 10 },
  };
  const command = (value: unknown) =>
    ({
      label: "fake-knowledge-command",
      run: () => Effect.succeed(value as never),
    }) as never;
  return {
    knowledgeStatusCommand: command({ state: "ready" }),
    knowledgePairCommand: command({ state: "ready" }),
    knowledgeSearchCommand: {
      label: "fake-knowledge-search",
      run: () => {
        state.searchCalls++;
        return Effect.succeed({
          authorizationRevision: "rev-1",
          hits: [{ citation, title: "Synthetic hit", excerpt: "Synthetic excerpt" }],
        } as never);
      },
    } as never,
    knowledgeOpenCommand: command({
      authorizationRevision: "rev-1",
      title: "Synthetic hit",
      text: "Synthetic body",
      textByteOffset: 0,
    }),
    knowledgeAuthorizationCommand: command({
      authorizationRevision: "rev-1",
      grantExpiresAt: "2027-01-01T00:00:00Z",
    }),
  };
});

import { useKnowledgeSurface } from "./useKnowledgeSurface";

const environmentId = EnvironmentId.make("knowledge-env");

function Probe() {
  const { surface, snapshot } = useKnowledgeSurface(environmentId);
  return (
    <div>
      <span aria-label="hit count">{snapshot.hits.length}</span>
      <span aria-label="surface status">{snapshot.status}</span>
      <button type="button" onClick={() => void surface.search("query")}>
        Search
      </button>
    </div>
  );
}

it("starts no operation while disconnected or unauthorized", async () => {
  state.connected = false;
  state.permitted = true;
  state.searchCalls = 0;
  await using screen = await render(<Probe />);

  await userEvent.click(screen.getByRole("button", { name: "Search" }));
  expect(state.searchCalls).toBe(0);
  expect(screen.getByLabelText("hit count").element().textContent).toBe("0");

  state.connected = true;
  state.permitted = false;
  await screen.rerender(<Probe />);
  await userEvent.click(screen.getByRole("button", { name: "Search" }));
  expect(state.searchCalls).toBe(0);

  state.permitted = true;
  await screen.rerender(<Probe />);
  await userEvent.click(screen.getByRole("button", { name: "Search" }));
  expect(state.searchCalls).toBe(1);
  expect(screen.getByLabelText("hit count").element().textContent).toBe("1");
});

it("clears content on connection loss and never resurrects it on reconnection", async () => {
  state.connected = true;
  state.permitted = true;
  await using screen = await render(<Probe />);

  await userEvent.click(screen.getByRole("button", { name: "Search" }));
  expect(screen.getByLabelText("hit count").element().textContent).toBe("1");

  state.connected = false;
  await screen.rerender(<Probe />);
  expect(screen.getByLabelText("hit count").element().textContent).toBe("0");

  state.connected = true;
  await screen.rerender(<Probe />);
  expect(screen.getByLabelText("hit count").element().textContent).toBe("0");
});

it("clears content on permission loss and never resurrects it on restoration", async () => {
  state.connected = true;
  state.permitted = true;
  await using screen = await render(<Probe />);

  await userEvent.click(screen.getByRole("button", { name: "Search" }));
  expect(screen.getByLabelText("hit count").element().textContent).toBe("1");

  state.permitted = false;
  await screen.rerender(<Probe />);
  expect(screen.getByLabelText("hit count").element().textContent).toBe("0");

  state.permitted = true;
  await screen.rerender(<Probe />);
  expect(screen.getByLabelText("hit count").element().textContent).toBe("0");

  // A fresh search after restoration works again.
  await userEvent.click(screen.getByRole("button", { name: "Search" }));
  expect(screen.getByLabelText("hit count").element().textContent).toBe("1");
});
