import { expect } from "e2e";

import { test, WEB } from "./t3.ts";

test(
  "A bot keeps the same conversation when you come back to it",
  WEB,
  async ({ t3, app, browser, screen }) => {
    await t3.project("bot-conversation");
    await t3.open();

    // Make a bot from the sidebar, with its first message as its job.
    await screen.getByRole("button", { name: /New bot/ }).tap();
    await screen.getByRole("textbox", { name: "Bot name" }).fill("Iris");
    const composer = screen.getByTestId("composer-editor");
    await composer.fill("Keep this conversation.");
    await composer.press("Enter");

    await screen.getByText("tests pass.", { exact: false }).waitFor();
    const threadPath = new URL(await browser.url()).pathname;
    expect(threadPath).not.toContain("/draft/");

    // A fresh load forgets the client's list; the bot row still finds the same thread.
    await t3.open();
    await screen.getByRole("button", { name: /^Iris/ }).tap();
    await expect(browser).toHaveURL(new RegExp(`${threadPath.replaceAll("/", "\\/")}$`));
    await app.screenshot("same-conversation");
  },
);
