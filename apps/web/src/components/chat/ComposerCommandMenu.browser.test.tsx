import { AgentProfileId } from "@t3tools/contracts/agentProfile";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { createRef, useRef, useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ComposerCommandMenu, type ComposerCommandItem } from "./ComposerCommandMenu";

const UNAVAILABLE = "Pull requests are not available for this project.";

function Composer() {
  const composerFormRef = useRef<HTMLFormElement>(null);
  const [open, setOpen] = useState(true);
  return (
    <div>
      <button type="button">Conversation</button>
      <form ref={composerFormRef}>
        <textarea aria-label="Message" defaultValue="#" />
      </form>
      {open && (
        <ComposerCommandMenu
          listId="composer-suggestions"
          composerFormRef={composerFormRef}
          items={[]}
          resolvedTheme="light"
          isLoading={false}
          triggerKind="pull-request"
          emptyStateText={UNAVAILABLE}
          activeItemId={null}
          onHighlightedItemChange={() => {}}
          onSelect={() => {}}
          onDismiss={() => setOpen(false)}
        />
      )}
    </div>
  );
}

it("closes on a click outside the drawer and the composer, and stays open on clicks inside them", async () => {
  await using _ = await render(<Composer />);
  const notice = page.getByText(UNAVAILABLE);

  await notice.click();
  await page.getByRole("textbox", { name: "Message" }).click();
  await expect.element(notice).toBeVisible();

  await page.getByRole("button", { name: "Conversation" }).click();
  await expect.element(notice).not.toBeInTheDocument();
});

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
        composerFormRef={createRef()}
        items={items}
        resolvedTheme="dark"
        isLoading={false}
        triggerKind="path"
        activeItemId={items[0]!.id}
        onHighlightedItemChange={() => {}}
        onSelect={onSelect}
        onDismiss={() => {}}
      />,
      { router: false },
    );

    expect(screen.getByText("Iris")).toBeTruthy();
    expect(screen.getByText("Upstream merge")).toBeTruthy();

    await userEvent.click(screen.getByText("Iris"));
    expect(onSelect).toHaveBeenCalledWith(items[0]);
  });
});
