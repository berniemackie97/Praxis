// oxlint-disable t3code/no-mock-soup-in-tests -- Tests the settings page's live summary subscription and on-demand get without a live WebSocket server.
import { RegistryContext } from "@effect/atom-react";
import {
  AgentProfileId,
  EnvironmentId,
  ProjectId,
  type AgentProfile,
  type AgentProfileSummary,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { act, render } from "../../test/render";
import { AgentProfilesSettings } from "./AgentProfilesSettings";

const environmentId = EnvironmentId.make("local");
const now = DateTime.makeUnsafe("2026-12-19T10:00:00.000Z");

type ProfilesSnapshot = { readonly profiles: ReadonlyArray<AgentProfileSummary> };

const state = vi.hoisted(() => ({
  profilesAtom: undefined as Atom.Writable<AsyncResult.AsyncResult<ProfilesSnapshot>> | undefined,
  get: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  archive: vi.fn(),
  unarchive: vi.fn(),
}));

const summary = (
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
  createdAt: now,
  updatedAt: now,
  archivedAt: null,
  ...overrides,
});

function setup(initial: ReadonlyArray<AgentProfileSummary> = []) {
  const profilesAtom = Atom.make<AsyncResult.AsyncResult<ProfilesSnapshot>>(
    AsyncResult.success({ profiles: initial }),
  );
  state.profilesAtom = profilesAtom;
  state.get.mockReset();
  state.create.mockReset();
  state.update.mockReset();
  state.archive.mockReset();
  state.unarchive.mockReset();
  return profilesAtom;
}

const project = ProjectId.make("project:a");

vi.mock(import("../state/entities"), async (original) => ({
  ...(await original()),
  useProjects: () => [{ environmentId, id: project, title: "Alpha" } as never],
}));

vi.mock(import("../state/environments"), async (original) => ({
  ...(await original()),
  usePrimaryEnvironmentId: () => environmentId,
}));

vi.mock(import("../state/agentProfiles"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    agentProfileAtoms: {
      ...actual.agentProfileAtoms,
      profiles: () => state.profilesAtom!,
    },
    agentProfilesGetCommand: {
      ...actual.agentProfilesGetCommand,
      run: (_registry, input) => state.get(input),
    },
    agentProfilesCreateCommand: {
      ...actual.agentProfilesCreateCommand,
      run: (_registry, input) => state.create(input),
    },
    agentProfilesUpdateCommand: {
      ...actual.agentProfilesUpdateCommand,
      run: (_registry, input) => state.update(input),
    },
    agentProfilesArchiveCommand: {
      ...actual.agentProfilesArchiveCommand,
      run: (_registry, input) => state.archive(input),
    },
    agentProfilesUnarchiveCommand: {
      ...actual.agentProfilesUnarchiveCommand,
      run: (_registry, input) => state.unarchive(input),
    },
  };
});

it("updates rows live from the summary stream and loads full instructions on Edit", async () => {
  const iris = AgentProfileId.make("profile:iris");
  const moss = AgentProfileId.make("profile:moss");
  const irisSummary = summary(iris, "Iris", { description: "Code reviewer" });
  const irisFull: AgentProfile = {
    ...irisSummary,
    instructions: "Review pull requests carefully and cite every finding.",
    createdBy: { kind: "owner" },
  };
  const profilesAtom = setup([irisSummary]);
  state.get.mockReturnValue(Effect.succeed(irisFull));

  const registry = AtomRegistry.make();
  await using screen = await render(
    <RegistryContext.Provider value={registry}>
      <AgentProfilesSettings />
    </RegistryContext.Provider>,
  );

  await expect.element(screen.getByText("Iris")).toBeVisible();
  await expect.element(screen.getByText("Moss")).not.toBeInTheDocument();

  // A profile created or renamed elsewhere arrives on the summary stream without a refetch.
  act(() => {
    registry.set(
      profilesAtom,
      AsyncResult.success({
        profiles: [
          summary(iris, "Iris Prime", { description: "Code reviewer" }),
          summary(moss, "Moss"),
        ],
      }),
    );
  });
  await expect.element(screen.getByText("Iris Prime")).toBeVisible();
  await expect.element(screen.getByText("Moss")).toBeVisible();

  // Opening Edit fetches the full profile via get, bringing in instructions omitted from summaries.
  await userEvent.click(screen.getByRole("button", { name: "Edit" }).first());
  expect(state.get).toHaveBeenCalledWith({ environmentId, input: { profileId: iris } });
  await expect
    .element(screen.getByLabelText("Instructions"))
    .toHaveValue("Review pull requests carefully and cite every finding.");

  // Assigning a project saves the whole set; an empty set would unassign it again.
  state.update.mockReturnValue(
    Effect.succeed({ ...irisFull, projectIds: [project], orchestration: "preferred" }),
  );
  // The checkbox is an unstyled zero-width span in the test browser, so click it directly.
  (screen.getByRole("checkbox", { name: "Alpha" }).element() as HTMLElement).click();
  await userEvent.click(screen.getByRole("button", { name: "Save profile" }));
  expect(state.update).toHaveBeenCalledWith(
    expect.objectContaining({
      input: expect.objectContaining({
        profileId: iris,
        projectIds: [project],
        orchestration: "capable",
      }),
    }),
  );

  // A bot assigned to a removed/unknown project still shows a checkbox so it can be unassigned.
  const removedProject = ProjectId.make("project:removed");
  state.get.mockReturnValue(Effect.succeed({ ...irisFull, projectIds: [removedProject] }));
  state.update.mockClear();
  state.update.mockReturnValue(Effect.succeed({ ...irisFull, projectIds: [] }));
  await userEvent.click(screen.getByRole("button", { name: "Edit" }).first());
  const removedCheckbox = screen.getByRole("checkbox", { name: `${removedProject} (removed)` });
  await expect.element(removedCheckbox).toBeVisible();
  (removedCheckbox.element() as HTMLElement).click();
  await userEvent.click(screen.getByRole("button", { name: "Save profile" }));
  expect(state.update).toHaveBeenCalledWith(
    expect.objectContaining({
      input: expect.objectContaining({
        profileId: iris,
        projectIds: [],
      }),
    }),
  );
});
