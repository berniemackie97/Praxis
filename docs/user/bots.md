# Bots and agent profiles

A bot is a saved agent profile: a name, job instructions and a small set of limits. Starting a
conversation with a bot opens an ordinary thread that runs as that profile, and the thread keeps a
copy of the profile from when it started, so editing the bot later never changes a live
conversation. Start a fresh conversation to pick up the edit.

## Bots in the sidebar

The bots above your thread lists each show their latest conversation. Select one to open it, or
select **New bot** to make another. Bots are grouped by the projects they work in, with unassigned
bots first; there is no single lead bot.

On mobile, **Settings → Agents → Bots** lists each bot of every connected environment, grouped the
same way. Expand a bot's projects to assign or unassign it, and tap its orchestration line to cycle
the hint.

Mention a bot in a message with `@` and its name to call it into the current turn as a delegated
helper. The helper runs with the same limits as the thread that called it.

## Projects

A bot can work in no project, one project, or several. Assign projects in **Settings → Agent
profiles** (or from the bot's project row on mobile).

- A bot with no project is unassigned: it is offered everywhere.
- A bot assigned to projects is offered only in those projects. A thread in another project
  refuses it, in the picker and on the server.
- Membership decides where a bot may be picked. It never widens what the bot may do: its limits
  below still apply.

## Orchestration

Any bot can orchestrate a task: the bot running the coordinating thread plans, starts helpers and
watches them within its limits. Being a lead is a property of the task, not of the bot.

The **Orchestration** setting on a profile is a hint only:

- **Preferred orchestrator** sorts first in bot lists and is marked with a star.
- **Can orchestrate** is the default.
- **Never orchestrates** is a note for people and pickers.

The hint never grants or refuses anything. What a bot can actually start comes from its limits.

## Limits

A bot's profile decides what it may start:

- **Permission ceiling.** The highest permission mode its new threads may use. A bot never raises
  the mode of the thread that runs it.
- **Helper depth.** How many levels of helpers may exist below it.
- **Helper count.** How many live helper bots it may create with `bot_create`. This counts created
  bot profiles only: delegating a task, calling a bot into a turn, or starting another thread
  does not use up a helper slot.

An archived bot keeps its existing conversations usable, but it cannot create more helpers. Its
place in a parent's helper count is freed, and restoring it takes the slot back.

## Where bots live

Agent profiles belong to one environment (one Praxis server), stored in its local database.
Another environment has its own bots, and a bot id from one is simply not found in the other. A
thread that runs as a bot therefore stays in its environment: moving it to a linked machine is
refused until it is no longer bound to the profile.
