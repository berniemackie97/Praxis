import { expect } from "e2e";

import { test, WEB } from "./t3.ts";

test(
  "A bot keeps the same conversation when you come back to it",
  WEB,
  async ({ t3, app, browser, screen }) => {
    await t3.project("bot-conversation");
    // The bot list in the sidebar is off until a person turns it on.
    await browser.addInitScript(() => localStorage.setItem("praxis.bots.sidebar", "true"));
    await t3.open();

    await screen.getByRole("button", { name: /New bot/ }).tap();
    await screen
      .getByRole("textbox", { name: "Who would you like to talk to?" })
      .fill("A reviewer who looks for missing tests");
    await screen.getByRole("button", { name: "More", exact: true }).tap();
    await screen.getByRole("textbox", { name: "Name" }).fill("Iris");
    await screen.getByRole("combobox", { name: "Chat in" }).tap();
    await screen.getByRole("option", /bot-conversation/).tap();
    await screen.getByRole("button", { name: "Start chatting" }).tap();
    // The previous page's composer stays up until the chat opens and would take the text.
    await screen.getByText("Message Iris…", { exact: true }).waitFor();
    const composer = screen.getByTestId("composer-editor");
    await composer.fill("Keep this conversation.");
    await composer.press("Enter");

    await screen.getByRole("button", { name: "Approve", exact: true }).tap();
    await screen.getByText("tests pass.", { exact: false }).waitFor();
    for (const name of [
      "Toggle thread details panel",
      "Toggle right panel",
      "Toggle terminal drawer",
    ]) {
      const toggle = screen.getByRole("button", { name, exact: true });
      await toggle.tap();
      await toggle.tap();
    }
    const threadPath = new URL(await browser.url()).pathname;
    expect(threadPath).not.toContain("/draft/");

    // A fresh load forgets the client's list; the bot row still finds the same thread.
    await t3.open();
    await screen.getByRole("button", { name: /^Iris/ }).tap();
    await expect(browser).toHaveURL(new RegExp(`${threadPath.replaceAll("/", "\\/")}$`));
    await app.screenshot("same-conversation");
  },
);
