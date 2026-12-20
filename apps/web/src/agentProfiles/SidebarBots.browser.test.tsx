// oxlint-disable t3code/no-mock-soup-in-tests -- This browser test's subject is the bot list's live rendering and clicks; a real environment would need a live websocket server and shell.
import { RegistryContext } from "@effect/atom-react";
import {
  AgentProfileId,
  EnvironmentId,
  ProjectId,
  ThreadId,
  type AgentProfileSummary,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

type ProfilesSnapshot = { readonly profiles: ReadonlyArray<AgentProfileSummary> };

const state = vi.hoisted(() => ({
  threads: [] as ReadonlyArray<unknown>,
  profilesAtom: undefined as Atom.Writable<AsyncResult.AsyncResult<ProfilesSnapshot>> | undefined,
}));

vi.mock("../state/entities", () => ({
  useQuietThreadShells: () => state.threads,
}));
vi.mock("../state/threads", async () => {
  const { Atom: ReactivityAtom } = await import("effect/reactivity");
  const empty = ReactivityAtom.make({ reads: [], frontier: null, status: "ready" as const });
  return {
    olderSettledThreads: {
      pagesAtom: () => empty,
      pageRowsAtom: () => empty,
      rowsKey: () => "rows",
    },
    threadFamilies: { mountRows: () => () => {} },
  };
});
vi.mock(import("../state/agentProfiles"), async (original) => ({
  ...(await original()),
  agentProfileAtoms: {
    profiles: () => state.profilesAtom!,
  },
}));

import { presentThreadShell } from "@t3tools/client-runtime/state/shell";
import { makeThreadFixture } from "../test-fixtures";
import { act, render } from "../../test/render";
import { SidebarProvider } from "../components/ui/sidebar";
import { SidebarBots } from "./SidebarBots";
import { useAgentProfilesList } from "./useAgentProfilesList";

const environmentId = EnvironmentId.make("local");
const iris = AgentProfileId.make("profile:iris");
const moss = AgentProfileId.make("profile:moss");
const helper = AgentProfileId.make("profile:helper");

const profile = (
  id: AgentProfileId,
  name: string,
  overrides: Partial<AgentProfileSummary> = {},
): AgentProfileSummary => ({
  id,
  name,
  spawnPolicy: { canCreateAgents: true, maxChildDepth: 2, maxChildren: 4 },
  depth: 0,
  runtimeModeCeiling: "full-access",
  createdAt: DateTime.makeUnsafe("2026-01-01T00:00:00.000Z"),
  updatedAt: DateTime.makeUnsafe("2026-01-01T00:00:00.000Z"),
  archivedAt: null,
  ...overrides,
});

const botThread = (id: string) =>
  presentThreadShell(environmentId, {
    ...makeThreadFixture({ projectId: ProjectId.make("project:a") }).source,
    id: ThreadId.make(id),
    projectId: ProjectId.make("project:a"),
    agentProfile: {
      profileId: iris,
      name: "Iris",
      spawnPolicy: { canCreateAgents: true, maxChildDepth: 2, maxChildren: 4 },
      depth: 0,
      runtimeModeCeiling: "full-access",
    },
  });

function LiveSidebarBots() {
  const profiles = useAgentProfilesList(environmentId);
  return (
    <SidebarProvider>
      <SidebarBots
        environmentId={environmentId}
        profiles={profiles}
        projectIds={undefined}
        activeThreadKey={null}
        onOpenBot={() => {}}
        onNewBot={() => {}}
      />
    </SidebarProvider>
  );
}

it("opens a bot's conversation, or starts its draft, and never hijacks a plain draft", async () => {
  state.threads = [botThread("thread:iris")];
  const onOpenBot = vi.fn();
  const onNewBot = vi.fn();
  await using screen = await render(
    <SidebarProvider>
      <SidebarBots
        environmentId={environmentId}
        profiles={[profile(iris, "Iris"), profile(helper, "Helper", { depth: 1 })]}
        projectIds={undefined}
        activeThreadKey={null}
        onOpenBot={onOpenBot}
        onNewBot={onNewBot}
      />
    </SidebarProvider>,
  );

  // Helpers are not regulars: only root bots get a row.
  await expect.element(screen.getByRole("button", { name: /^Iris/ })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: /^Helper/ })).not.toBeInTheDocument();

  await screen.getByRole("button", { name: /^Iris/ }).click();
  expect(onOpenBot).toHaveBeenCalledTimes(1);
  expect(onOpenBot.mock.calls[0]![0]).toMatchObject({ id: iris });
  expect(onOpenBot.mock.calls[0]![1]).toMatchObject({ id: "thread:iris" });

  await screen.getByRole("button", { name: /New bot/ }).click();
  expect(onNewBot).toHaveBeenCalledTimes(1);
});

it("offers a draft for a bot whose conversation this client does not list", async () => {
  state.threads = [];
  const onOpenBot = vi.fn();
  await using screen = await render(
    <SidebarProvider>
      <SidebarBots
        environmentId={environmentId}
        profiles={[profile(iris, "Iris")]}
        projectIds={undefined}
        activeThreadKey={null}
        onOpenBot={onOpenBot}
        onNewBot={() => {}}
      />
    </SidebarProvider>,
  );

  await userEvent.click(screen.getByRole("button", { name: /^Iris/ }));
  expect(onOpenBot).toHaveBeenCalledWith(expect.objectContaining({ id: iris }), null);
});

it("opens the front desk once, and still opens the other bots directly", async () => {
  state.threads = [botThread("thread:iris")];
  const onOpenBot = vi.fn();
  await using screen = await render(
    <SidebarProvider>
      <SidebarBots
        environmentId={environmentId}
        profiles={[profile(iris, "Iris", { frontDesk: true }), profile(helper, "Moss")]}
        projectIds={undefined}
        activeThreadKey={null}
        onOpenBot={onOpenBot}
        onNewBot={() => {}}
      />
    </SidebarProvider>,
  );

  // One entry for the lead: not a second ordinary row beside it.
  screen.getByRole("button", { name: /^Iris/ });
  await expect.element(screen.getByText("Front desk")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: /^Iris/ }));
  expect(onOpenBot.mock.calls[0]![0]).toMatchObject({ id: iris });

  // A direct bot is unchanged.
  await userEvent.click(screen.getByRole("button", { name: /^Moss/ }));
  expect(onOpenBot.mock.calls[1]![0]).toMatchObject({ id: helper });
});

it("shows no front desk for an archived lead, and only New bot when there are no bots", async () => {
  state.threads = [];
  await using screen = await render(
    <SidebarProvider>
      <SidebarBots
        environmentId={environmentId}
        profiles={[
          profile(iris, "Iris", {
            frontDesk: true,
            archivedAt: DateTime.makeUnsafe("2026-02-01T00:00:00Z"),
          }),
          profile(helper, "Moss"),
        ]}
        projectIds={undefined}
        activeThreadKey={null}
        onOpenBot={() => {}}
        onNewBot={() => {}}
      />
    </SidebarProvider>,
  );
  await expect.element(screen.getByText("Front desk")).not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: /^Moss/ })).toBeVisible();

  await screen.rerender(
    <SidebarProvider>
      <SidebarBots
        environmentId={environmentId}
        profiles={[]}
        projectIds={undefined}
        activeThreadKey={null}
        onOpenBot={() => {}}
        onNewBot={() => {}}
      />
    </SidebarProvider>,
  );
  await expect.element(screen.getByRole("button", { name: /New bot/ })).toBeVisible();
  await expect.element(screen.getByText("Front desk")).not.toBeInTheDocument();
});

it("updates the sidebar bot list live when the profile stream adds, renames, pins, or archives bots", async () => {
  state.threads = [];
  const profilesAtom = Atom.make<AsyncResult.AsyncResult<ProfilesSnapshot>>(
    AsyncResult.success({ profiles: [profile(iris, "Iris")] }),
  );
  state.profilesAtom = profilesAtom;
  const registry = AtomRegistry.make();
  await using screen = await render(
    <RegistryContext.Provider value={registry}>
      <LiveSidebarBots />
    </RegistryContext.Provider>,
  );

  await expect.element(screen.getByRole("button", { name: /^Iris/ })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: /^Moss/ })).not.toBeInTheDocument();

  // Another client or agent renames Iris, pins Moss as Front desk, and spawns a helper under Moss.
  act(() => {
    registry.set(
      profilesAtom,
      AsyncResult.success({
        profiles: [
          profile(iris, "Iris Prime"),
          profile(moss, "Moss", { frontDesk: true }),
          profile(helper, "Helper", { depth: 1, parentProfileId: moss }),
        ],
      }),
    );
  });
  await expect.element(screen.getByRole("button", { name: /^Moss/ })).toBeVisible();
  await expect.element(screen.getByText("Front desk")).toBeVisible();
  await expect.element(screen.getByText("1 helper")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: /^Iris Prime/ })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: /^Helper/ })).not.toBeInTheDocument();

  // Archiving Iris drops its sidebar row immediately.
  act(() => {
    registry.set(
      profilesAtom,
      AsyncResult.success({
        profiles: [
          profile(iris, "Iris Prime", { archivedAt: DateTime.makeUnsafe("2026-02-02T00:00:00Z") }),
          profile(moss, "Moss", { frontDesk: true }),
          profile(helper, "Helper", { depth: 1, parentProfileId: moss }),
        ],
      }),
    );
  });
  await expect.element(screen.getByRole("button", { name: /^Iris Prime/ })).not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: /^Moss/ })).toBeVisible();
});
