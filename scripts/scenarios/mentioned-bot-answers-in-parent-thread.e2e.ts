import { expect } from "e2e";

import { test, WEB } from "./t3.ts";

test(
  "A bot mentioned with @ is called into the thread and its answer lands in the parent",
  WEB,
  async ({ t3, app, browser, screen }) => {
    await t3.project("bot-call-in");
    // The bot list in the sidebar is off until a person turns it on.
    await browser.addInitScript(() => localStorage.setItem("praxis.bots.sidebar", "true"));
    await t3.open();

    // Scenarios share one server, so each names its own bot.
    await screen.getByRole("button", { name: /New bot/ }).tap();
    await screen
      .getByRole("textbox", { name: "Who would you like to talk to?" })
      .fill("A reviewer who looks for missing tests");
    await screen.getByRole("button", { name: "More", exact: true }).tap();
    await screen.getByRole("textbox", { name: "Name" }).fill("Juno");
    await screen.getByRole("combobox", { name: "Chat in" }).tap();
    await screen.getByRole("option", /bot-call-in/).tap();
    await screen.getByRole("button", { name: "Start chatting" }).tap();
    // The previous page's composer stays up until the chat opens and would take the text.
    await screen.getByText("Message Juno…", { exact: true }).waitFor();
    const composer = screen.getByTestId("composer-editor");
    await screen.getByRole("button", "New thread in bot-call-in", { exact: true }).tap();
    await browser.locator("[data-chat-provider-model-picker]").tap();
    await screen.getByPlaceholder("Search models...").fill("Command output");
    await screen.getByRole("option", /^Command output/).tap();
    await browser.keyboard.press("Escape");
    await composer.fill("@");
    await screen.getByRole("option", /^Juno/).tap();
    await composer.press("h");
    await composer.press("i");
    await composer.press("Enter");
    await screen
      .getByRole("button", { name: "Ask again", exact: true })
      .waitFor({ timeout: 60_000 });
    await expect(
      screen.getByText("The command printed one JSON line.", { exact: false }),
    ).toHaveCount(1);
    await expect(screen.getByRole("navigation", "Thread breadcrumb")).toContainText("@Juno hi");
    await app.screenshot("bot-called-in");
  },
);
