# Bots and agent profiles

A bot is a saved agent profile: a name, job instructions and a small set of limits. Starting a
conversation with a bot opens an ordinary thread that runs as that profile, and the thread keeps a
copy of the profile from when it started, so editing the bot later never changes a live
conversation. Start a fresh conversation to pick up the edit.

## Bots in the sidebar

The bots above your thread lists each show their latest conversation. Select one to open it, or
select **New bot** to make another. One root bot can be pinned as the **Front desk**: its row moves
to the top and stays the one the Front desk entry opens.

On mobile, **Settings → Agents → Bots** lists each bot of every connected environment with the same
identity and opens its latest conversation. Starting a new bot conversation from mobile is not
built yet: start it on web or desktop, then open it here.

Mention a bot in a message with `@` and its name to call it into the current turn as a delegated
helper. The helper runs with the same limits as the thread that called it.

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
