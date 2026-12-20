// oxlint-disable t3code/no-mock-soup-in-tests -- This browser test's subject is the bot row's rendering and clicks; a real environment would need a live websocket server and shell.
import {
  AgentProfileId,
  EnvironmentId,
  ProjectId,
  ThreadId,
  type AgentProfile,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

const threads = vi.hoisted(() => ({ rows: [] as ReadonlyArray<unknown> }));

vi.mock("../state/entities", () => ({
  useQuietThreadShells: () => threads.rows,
}));
vi.mock("../state/threads", async () => {
  const { Atom } = await import("effect/reactivity");
  const empty = Atom.make({ reads: [], frontier: null, status: "ready" as const });
  return {
    olderSettledThreads: {
      pagesAtom: () => empty,
      pageRowsAtom: () => empty,
      rowsKey: () => "rows",
    },
    threadFamilies: { mountRows: () => () => {} },
  };
});

import { presentThreadShell } from "@t3tools/client-runtime/state/shell";
import { makeThreadFixture } from "../test-fixtures";
import { render } from "../../test/render";
import { SidebarProvider } from "../components/ui/sidebar";
import { SidebarBots } from "./SidebarBots";

const environmentId = EnvironmentId.make("local");
const iris = AgentProfileId.make("profile:iris");
const helper = AgentProfileId.make("profile:helper");

const profile = (
  id: AgentProfileId,
  name: string,
  overrides: Partial<AgentProfile> = {},
): AgentProfile => ({
  id,
  name,
  instructions: "",
  spawnPolicy: { canCreateAgents: true, maxChildDepth: 2, maxChildren: 4 },
  depth: 0,
  runtimeModeCeiling: "full-access",
  createdBy: { kind: "owner" },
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
      instructions: "",
      spawnPolicy: { canCreateAgents: true, maxChildDepth: 2, maxChildren: 4 },
      depth: 0,
      runtimeModeCeiling: "full-access",
    },
  });

it("opens a bot's conversation, or starts its draft, and never hijacks a plain draft", async () => {
  threads.rows = [botThread("thread:iris")];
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
  threads.rows = [];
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
  threads.rows = [botThread("thread:iris")];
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
  threads.rows = [];
  const first = await render(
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
  await expect.element(first.getByText("Front desk")).not.toBeInTheDocument();
  await expect.element(first.getByRole("button", { name: /^Moss/ })).toBeVisible();
  await first.unmount();

  const second = await render(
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
  await expect.element(second.getByRole("button", { name: /New bot/ })).toBeVisible();
  await expect.element(second.getByText("Front desk")).not.toBeInTheDocument();
});
