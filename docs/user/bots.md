# Bots and agent profiles

A bot is a saved agent profile: a name, job instructions and a small set of limits. Starting a
conversation with a bot opens an ordinary thread that runs as that profile, and the thread keeps a
copy of the profile from when it started, so editing the bot later never changes a live
conversation. Start a fresh conversation to pick up the edit.

Bots are optional. Ordinary threads work the same whether or not you use them.

## Ask a bot from a thread

On web and desktop, the bot button beside the attach button appears once a bot is available in the
current project. Pick a bot, then:

- **Ask here** adds its mention to your draft. Sending the message shares the thread with the bot
  for one turn, and the thread's own agent also runs.
- **New thread** opens a separate draft with that bot, without this thread's history.

On mobile, the **+** button beside the message box has **Ask a bot** and **Ask for a review**.

You can also type `@` and the bot's name on any device. To hide the web and desktop button and the `@` suggestions, turn off
**Bot picker in chat** in **Settings → Agent profiles**.

## Reviews and rechecks

Bots you asked in appear above the message box with what they are doing and the start of their
answer. A bot asked for a review ends up as **Clear** or **Changes needed**. From there:

- **Draft fix** writes a request for the thread's agent into your message. Nothing is sent until
  you send it.
- **Recheck** asks the same bot to look again. **Changes needed** stays until it does, or until you
  dismiss it. Other answers leave with your next message.
- **Remember** saves a rule for the project, written by you, that its agents can recall. The bot's
  answer is kept with the rule as its source. Remove rules in **Settings → Memory**.
- **Open** shows the bot's own thread.

## Bot companion

A bot can sit over the open conversation and show whether the thread is working, done or needs you.
Drag it anywhere, and click or tap it to play its reaction. It is off until you turn on **Bot
companion** in **Settings → Agent profiles**, or in **Settings → Agents → Bots** on mobile.

## Bots in the sidebar

Bot conversations are listed with the other threads in their project. To also show your bots above
the thread lists, turn on **Show bots in the sidebar** in **Settings → Agent profiles**. Each bot
there shows its latest conversation. Select one to open it, or select **New bot** to make another.
Bots are grouped by the projects they work in, with unassigned bots first; there is no single lead
bot.

Both settings apply to the browser or desktop app you change them in.

On mobile, **Settings → Agents → Bots** lists each bot of every connected environment, grouped the
same way. Expand a bot's projects to assign or unassign it, and tap its orchestration line to cycle
the hint.

Mention a bot in a message with `@` and its name to call it into the current turn as a delegated
helper. The helper runs with the same limits as the thread that called it.

## Appearance

Each bot has a character, color, accessory and reaction. Change them with the palette button in the
bot picker or in **Settings → Agent profiles**, or under the bot in the mobile **Bots** list. On web
and desktop, select a bot's portrait to play its reaction.

A bot can also change its own look: ask it to in a conversation with it. It cannot change another
bot's.

To let another model design a look, ask it for JSON that uses the names shown in the editor, then paste it
under **Preview a design from a model**. Nothing is saved until you select **Apply look**.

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
