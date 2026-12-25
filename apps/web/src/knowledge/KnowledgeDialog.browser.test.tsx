import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";

const state = vi.hoisted(() => ({
  allowed: true,
  status: "ready" as import("./knowledgeSurface").KnowledgeSurfaceStatus,
  snapshot: {
    status: "idle" as import("./knowledgeSurface").KnowledgeSurfaceStatus,
    generation: 0,
    requestSequence: 0,
    authorizationRevision: null as string | null,
    hits: [] as ReadonlyArray<{
      citation: import("./knowledgeSurface").KnowledgeSurfaceCitation;
      title: string;
      excerpt: string;
    }>,
    opened: null as { title: string; text: string } | null,
  },
  search: vi.fn(),
  open: vi.fn(),
  pair: vi.fn(),
  close: vi.fn(),
}));

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- Knowledge browser tests replace the session/presentation modules; there is no server to run.
vi.mock(import("../state/session"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentScope: () => state.allowed,
}));

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- Knowledge browser tests replace the session/presentation modules; there is no server to run.
vi.mock(import("./useKnowledgeSurface"), async (importOriginal) => ({
  ...(await importOriginal()),
  useKnowledgeSurface: () => ({
    surface: {
      snapshot: () => state.snapshot,
      search: state.search,
      open: state.open,
      close: state.close,
      handleWake: vi.fn(),
    },
    snapshot: state.snapshot,
    refreshStatus: () => Promise.resolve(state.status),
    pair: state.pair,
  }),
}));

import { KnowledgeDialog } from "./KnowledgeDialog";
import type { KnowledgeSurfaceCitation } from "./knowledgeSurface";

const environmentId = EnvironmentId.make("knowledge-env");
const citation: KnowledgeSurfaceCitation = {
  sourceId: "11111111-1111-4111-8111-111111111111",
  itemId: "22222222-2222-4222-8222-222222222222",
  revisionId: 1,
  sourceDigest: "a".repeat(64),
  processorKey: "source-text-v1",
  textDigest: "b".repeat(64),
  locator: { byteOffset: 0, byteLength: 10 },
};

function resetState() {
  state.allowed = true;
  state.status = "ready";
  state.snapshot = {
    status: "idle",
    generation: 0,
    requestSequence: 0,
    authorizationRevision: null,
    hits: [],
    opened: null,
  };
  state.search.mockReset().mockImplementation(() => {
    state.snapshot = {
      ...state.snapshot,
      status: "ready",
      authorizationRevision: "rev-1",
      hits: [{ citation, title: "Synthetic hit", excerpt: "Synthetic excerpt" }],
    };
    return Promise.resolve();
  });
  state.open.mockReset().mockImplementation(() => {
    state.snapshot = {
      ...state.snapshot,
      opened: { title: "Synthetic hit", text: "Synthetic body" },
    };
    return Promise.resolve();
  });
  state.pair.mockReset().mockResolvedValue("ready");
  state.close.mockReset().mockImplementation(() => {
    state.snapshot = { ...state.snapshot, status: "idle", hits: [], opened: null };
  });
}

it("searches and opens citations only when the session is permitted", async () => {
  resetState();
  await using screen = await render(
    <KnowledgeDialog environmentId={environmentId} onClose={() => undefined} />,
  );

  await userEvent.type(screen.getByLabelText("Search knowledge"), "synthetic query");
  await userEvent.click(screen.getByRole("button", { name: "Search" }));
  expect(state.search).toHaveBeenCalledWith("synthetic query");

  await screen.rerender(
    <KnowledgeDialog environmentId={environmentId} onClose={() => undefined} />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Open Synthetic hit" }));
  expect(state.open).toHaveBeenCalledWith(citation);
});

it("shows the local-session notice instead of a search box without permission", async () => {
  resetState();
  state.allowed = false;
  await using screen = await render(
    <KnowledgeDialog environmentId={environmentId} onClose={() => undefined} />,
  );

  expect(screen.getByText(/only available from the desktop app's local session/)).toBeTruthy();
  expect(document.querySelector('[aria-label="Search knowledge"]')).toBeNull();
});

it("pairs with Logos and clears the pairing code after submitting", async () => {
  resetState();
  state.status = "not-paired";
  await using screen = await render(
    <KnowledgeDialog environmentId={environmentId} onClose={() => undefined} />,
  );

  await userEvent.type(
    screen.getByLabelText("Logos certificate"),
    "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----",
  );
  const codeInput = screen.getByLabelText("Pairing code");
  await userEvent.type(codeInput, "SYNTHETIC-CODE");
  await userEvent.click(screen.getByRole("button", { name: "Pair with Logos" }));

  expect(state.pair).toHaveBeenCalledWith({
    certificate: "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----",
    code: "SYNTHETIC-CODE",
  });
  expect((codeInput.element() as HTMLInputElement).value).toBe("");
});

it("offers re-pairing after revocation even when the mount-time status was ready", async () => {
  resetState();
  // Mount-time status says ready, but the surface has since been revoked: the
  // recovery path must come from the surface status, not the stale mount status.
  state.status = "ready";
  state.snapshot = { ...state.snapshot, status: "access-revoked" };
  await using screen = await render(
    <KnowledgeDialog environmentId={environmentId} onClose={() => undefined} />,
  );

  await userEvent.type(
    screen.getByLabelText("Logos certificate"),
    "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----",
  );
  await userEvent.type(screen.getByLabelText("Pairing code"), "REPLACEMENT-CODE");
  await userEvent.click(screen.getByRole("button", { name: "Pair with Logos" }));

  expect(state.pair).toHaveBeenCalledWith(expect.objectContaining({ code: "REPLACEMENT-CODE" }));
  // A successful re-pair resets the revoked surface; rerender shows the search box.
  expect(state.close).toHaveBeenCalledTimes(1);
  await screen.rerender(
    <KnowledgeDialog environmentId={environmentId} onClose={() => undefined} />,
  );
  expect(screen.getByLabelText("Search knowledge")).toBeTruthy();
});

it("shows inspectable citation provenance on each hit", async () => {
  resetState();
  state.snapshot = {
    ...state.snapshot,
    status: "ready",
    hits: [{ citation, title: "Synthetic hit", excerpt: "Synthetic excerpt" }],
  };
  await using screen = await render(
    <KnowledgeDialog environmentId={environmentId} onClose={() => undefined} />,
  );

  expect(screen.getByText(/Revision 1/)).toBeTruthy();
  expect(screen.getByText(/source-text-v1/)).toBeTruthy();
  expect(document.body.innerText).toContain("11111111-1111-4111-8111-111111111111");
});
