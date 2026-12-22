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
  projects: [] as ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly id: string;
    readonly title: string;
  }>,
}));

vi.mock("../state/entities", () => ({
  useQuietThreadShells: () => state.threads,
  useProjects: () => state.projects,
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
const projectA = ProjectId.make("project:a");
const projectB = ProjectId.make("project:b");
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
  projectIds: [],
  orchestration: "capable",
  createdAt: DateTime.makeUnsafe("2026-01-01T00:00:00.000Z"),
  updatedAt: DateTime.makeUnsafe("2026-01-01T00:00:00.000Z"),
  archivedAt: null,
  ...overrides,
});

const botThread = (id: string) =>
  presentThreadShell(environmentId, {
    ...makeThreadFixture({ projectId: projectA }).source,
    id: ThreadId.make(id),
    projectId: projectA,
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
        defaultProjectId={projectA}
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

it("opens the bot's direct chat in the active project even when it already has a task", async () => {
  state.threads = [botThread("thread:iris")];
  state.projects = [];
  const onOpenBot = vi.fn();
  const onNewBot = vi.fn();
  await using screen = await render(
    <SidebarProvider>
      <SidebarBots
        defaultProjectId={projectA}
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
  expect(onOpenBot.mock.calls[0]![1]).toBe(projectA);

  await screen.getByRole("button", { name: /New bot/ }).click();
  expect(onNewBot).toHaveBeenCalledTimes(1);
});

it("offers a draft for a bot whose conversation this client does not list", async () => {
  state.threads = [];
  state.projects = [];
  const onOpenBot = vi.fn();
  await using screen = await render(
    <SidebarProvider>
      <SidebarBots
        defaultProjectId={projectA}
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
  expect(onOpenBot).toHaveBeenCalledWith(expect.objectContaining({ id: iris }), projectA);
});

it("groups bots by project with unassigned first, scopes by environment/filter, and passes group project on click", async () => {
  state.threads = [];
  state.projects = [
    { environmentId, id: projectB, title: "Beta" },
    { environmentId, id: projectA, title: "Alpha" },
    { environmentId: EnvironmentId.make("other"), id: projectB, title: "Wrong Env Beta" },
  ];
  const onOpenBot = vi.fn();
  await using screen = await render(
    <SidebarProvider>
      <SidebarBots
        defaultProjectId={projectA}
        environmentId={environmentId}
        profiles={[
          profile(iris, "Iris", { projectIds: [projectB], orchestration: "preferred" }),
          profile(moss, "Moss", { projectIds: [projectA, projectB] }),
          profile(helper, "Global"),
        ]}
        projectIds={undefined}
        activeThreadKey={null}
        onOpenBot={onOpenBot}
        onNewBot={() => {}}
      />
    </SidebarProvider>,
  );

  await expect.element(screen.getByText("Unassigned")).toBeVisible();
  await expect.element(screen.getByText("Alpha")).toBeVisible();
  // Two groups name Beta because Moss belongs there too; Iris is the preferred orchestrator.
  await expect.element(screen.getByText("Beta")).toBeVisible();
  await expect.element(screen.getByText("Wrong Env Beta")).not.toBeInTheDocument();
  await expect.element(screen.getByLabelText("Prefers orchestration")).toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: /^Iris/ }));
  expect(onOpenBot).toHaveBeenCalledWith(expect.objectContaining({ id: iris }), projectB);

  // Filtering the sidebar to Project A hides Project B and Iris (who only belongs to Project B).
  await screen.rerender(
    <SidebarProvider>
      <SidebarBots
        defaultProjectId={projectA}
        environmentId={environmentId}
        profiles={[
          profile(iris, "Iris", { projectIds: [projectB], orchestration: "preferred" }),
          profile(moss, "Moss", { projectIds: [projectA, projectB] }),
          profile(helper, "Global"),
        ]}
        projectIds={new Set([projectA])}
        activeThreadKey={null}
        onOpenBot={onOpenBot}
        onNewBot={() => {}}
      />
    </SidebarProvider>,
  );
  await expect.element(screen.getByText("Unassigned")).toBeVisible();
  await expect.element(screen.getByText("Alpha")).toBeVisible();
  await expect.element(screen.getByText("Beta")).not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: /^Iris/ })).not.toBeInTheDocument();
});

it("updates the sidebar bot list live when the profile stream adds, renames, assigns or archives bots", async () => {
  state.threads = [];
  state.projects = [{ environmentId, id: projectA, title: "Alpha" }];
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

  // Another client or agent renames Iris, assigns Moss to a project, and spawns a helper.
  act(() => {
    registry.set(
      profilesAtom,
      AsyncResult.success({
        profiles: [
          profile(iris, "Iris Prime"),
          profile(moss, "Moss", { projectIds: [projectA] }),
          profile(helper, "Helper", { depth: 1, parentProfileId: moss }),
        ],
      }),
    );
  });
  await expect.element(screen.getByRole("button", { name: /^Moss/ })).toBeVisible();
  await expect.element(screen.getByText("Alpha")).toBeVisible();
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
          profile(moss, "Moss", { projectIds: [projectA] }),
          profile(helper, "Helper", { depth: 1, parentProfileId: moss }),
        ],
      }),
    );
  });
  await expect.element(screen.getByRole("button", { name: /^Iris Prime/ })).not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: /^Moss/ })).toBeVisible();
});
