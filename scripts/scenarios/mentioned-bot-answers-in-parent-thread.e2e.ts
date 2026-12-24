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
    await screen.getByRole("button", { name: "Start chatting" }).tap();
    // The previous page's composer stays up until the chat opens and would take the text.
    await screen.getByText("Message Juno…", { exact: true }).waitFor();
    const composer = screen.getByTestId("composer-editor");
    await composer.fill("Keep this conversation.");
    await composer.press("Enter");
    await screen.getByText("tests pass.", { exact: false }).waitFor();

    // Type @ in an ordinary thread: bots lead the existing mention menu.
    await composer.fill("Please check this @");
    await screen.getByRole("option", /^Juno/).tap();
    await composer.press("Enter");

    // The call-in is a delegated subagent row of this thread, named for the bot. It shows
    // once in the run that spawned it and once more when its result wakes the thread.
    const subagent = screen.getByRole("button", { name: "Open Juno", exact: true }).first();
    await subagent.waitFor({ timeout: 60_000 });
    // The child's answer is projected onto the parent's subagent row once it settles.
    await expect
      .poll(() => subagent.textContent(), { timeout: 120_000 })
      .toContain("I added clamp next to sum");
    await app.screenshot("bot-called-in");
  },
);
