import { AgentProfileId, EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ComposerCommandMenu, type ComposerCommandItem } from "./ComposerCommandMenu";

const items: ComposerCommandItem[] = [
  {
    id: "bot:profile:iris",
    type: "bot",
    profileId: AgentProfileId.make("profile:iris"),
    label: "Iris",
    description: "Reviews merges and risky changes",
  },
  {
    id: "thread:upstream",
    type: "thread",
    thread: {
      environmentId: EnvironmentId.make("local"),
      threadId: ThreadId.make("thread:upstream"),
    },
    label: "Upstream merge",
    description: "Thread",
  },
];

describe("ComposerCommandMenu bot mentions", () => {
  it("lists bots beside threads and selects one by profile id", async () => {
    const onSelect = vi.fn();
    await using screen = await render(
      <ComposerCommandMenu
        listId="mention-list"
        items={items}
        resolvedTheme="dark"
        isLoading={false}
        triggerKind="path"
        activeItemId={items[0]!.id}
        onHighlightedItemChange={() => {}}
        onSelect={onSelect}
      />,
      { router: false },
    );

    expect(screen.getByText("Iris")).toBeTruthy();
    expect(screen.getByText("Upstream merge")).toBeTruthy();

    await userEvent.click(screen.getByText("Iris"));
    expect(onSelect).toHaveBeenCalledWith(items[0]);
  });
});
