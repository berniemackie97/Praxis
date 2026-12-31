# Bots

A bot is a saved agent with a name, job instructions, its own memory and a small set of limits.
Starting a conversation with a bot opens an ordinary thread that runs as that bot. The thread keeps
a copy of the bot's settings from when it started, so editing the bot later never changes a live
conversation. Start a fresh conversation to pick up the edit.

A bot stays the same bot on any model. Switch the model or provider mid-conversation and it keeps
its name, instructions and memory.

Bots are optional. Ordinary threads work the same whether or not you use them. To hide every bot,
review, mention and companion, turn off **Use bots** in **Settings → Bots**, or in
**Settings → Agents → Bots** on mobile. Your threads, drafts and bots are kept and come back when you
turn it on. The setting applies to the browser, app or phone you change it on.

## Create a bot

Choose **New bot** in the sidebar or **Create bot** in the bots picker. Say who you'd like to talk
to in one sentence, such as "a happy friend who listens to me" or "a snarky nerd who fixes my
computer", and choose **Start chatting**. Praxis picks a name, a job title and a look, and your bot
says hello first. Nothing runs until you answer.

Your sentence is what the bot goes by. Change it any time under **Who they are** in the bot's
**Role**.

Open **More** before you start to choose the name or look yourself, or to set a model or project.
Longer instructions go in the bot's **Role**.

The chat isn't part of any project, so there are no branches, diffs or files in the way. New bots
created without a project start in **Supervised** mode, while project-scoped bots start with that
project's default permissions. Select the bot's name at the top to see who it is and to change its
**Permissions** for that chat, or edit **Permissions in new chats** in the bot's **Role** (under
**More**) to change its default for future chats. The terminal, files and other tools are there too,
under **More**.

## Correct a bot

Tell the bot in the chat, the way you'd tell a person: "keep replies short", or "stop calling me
boss". It holds from the next reply on, in every chat with that bot. A line under the reply shows
the rule it saved, with **Fix** to reword it and **Undo** to take it back.

If a bot didn't pick up on something, choose **Remember this** under your own message.

A bot that leads others can pass a rule on. Say "tell Vera to keep reviews short", or "nobody on the
team should use emojis", and it holds for them too. A rule from you always beats one from another bot.

Agreeing to something once isn't a rule. If you tell a bot it may do something without asking you, a
**Yes** or **No** question appears first, and only **Yes** allows it.

## What a bot learns from your chats

A bot also learns as you talk: what matters to you, what you're working on, what's coming up. It
picks up where you left off in your next chat, and may ask how something turned out. You don't have
to do anything.

When you create a bot, one switch says what it learns, where that is kept, and which AI service reads
it. Turn it off and the bot learns nothing by itself. Rules you give it still hold.

**From memory** beside the bot's name on a reply means it used something it remembered. Select it to
see what, and to fix or forget it.

### See, fix or forget it

Select the bot's name at the top of the chat, or open its **Role**, and choose **What … knows**.
Everything is there in plain sentences, with the words of yours it came from.

- **Fix** changes the wording. **Forget** deletes it for good, and the bot won't pick it up again from
  the same message. A rule for a whole team goes for everyone in it. **Forget everything** clears the
  bot's memory. The chat itself keeps your words until you delete the chat, and what the AI service
  has already read can't be called back.
- **Always careful about** holds what must never be missed, such as an allergy.
- Under **More**, set a bot to learn **Only how to work** when it has no need to know about you.

Each bot keeps its own memory. Other bots don't see it, with one exception. When a bot hands work to
another bot, the limits that matter for that work go along, such as "no peanuts". The other bot hears
only what to do or avoid, not whose limit it is or why. Select **Change** beside a limit to reword
what other bots hear, or leave it empty to tell them nothing. The first time something private would
be passed on, the bot asks you.

### Let a bot write to you first

Ask for it in the chat: "write to me every morning at 8 with a plan for the day". A bot may also offer
once, when you mention something that matters to you, such as an interview on Friday. Either way a
**Yes** or **No** question appears, and the bot writes first only after **Yes**. If you choose **No**
to something it suggested, it won't suggest another for a week.

Choose **Stop** beside one of its messages, or under **Writes to you first** in **What … knows**. You
can also just tell the bot to stop.

Praxis has to be running at that time. If your computer was off, the message comes when it is back,
but not between 22:00 and 8:00. Several that were missed arrive as one message.

### Teach a bot a job once

When you ask for the same kind of job more than once, such as going through your payments, the bot
writes down how you want it done, with the corrections you made. Then it asks. **See** shows the
steps and your words that taught them. **Keep** there makes the bot follow them from now on, and
**No** drops the idea for good. After that, a correction in the chat improves the steps by itself, and **Undo last change** takes that back.
**Used** beside the bot's name on a reply says which steps it followed.

The jobs a bot can do are in **What … knows**, under **Knows how to do**. There you can:

- change the steps, or turn on **Only I change this** so the bot never does
- **Put away** a job you don't need now, and use it again later. One that goes unused for three
  months is put away by itself unless only you change it
- **Add a skill** of your own. If you have a `SKILL.md` from another agent, paste all of it under
  **Steps**. **Copy as SKILL.md** gives you one to use elsewhere

The bot looks for repeated jobs about once a day, and only while it learns from your chats.

## Choose a bot model

Open **More** when you create a bot, or edit a bot's **Role**. Under **Bot model**, choose a provider and model
for new direct chats, tasks, mentions and reviews. With **Automatic**, a mention or review
uses the current thread's model. New chats and tasks use your usual new-thread defaults.

Once you've sent a message, the model picker in the conversation changes only that chat.
Editing the bot leaves existing chats and running tasks alone. On desktop and web, select
the bot's name in the chat header to compare **This chat** with **Bot model**.

## Message a bot or ask for help

Open the bots picker beside the attach button, or choose **+** → **Bots** on mobile.

- **Message** opens your direct chat with the bot in this project. You can also select the bot
  in the sidebar. Return here to continue the conversation while other tasks keep running.
  Each project has its own chat, even for a bot available in all projects. Archive the chat
  to start a new one next time.
- **Ask here** adds a mention to your draft. Sending shares the thread with the bot for one
  turn, and the thread's own agent also runs.
- **New task** opens a separate draft with that bot and no history from this thread.

You can also type `@` and the bot's name on any device. To hide only the web and desktop button and the `@` suggestions, turn off **Bot picker in
chat** in **Settings → Bots**.

## Reviews and rechecks

After an agent changes files, open **Review changes**. Review all changes or pick a file to focus on.
Choose a reviewer, or turn on **Second opinion** to have two bots answer separately. Edit the
request before sending. Check the permissions beside each reviewer's name. A reviewer with write
access can edit files, including files outside the selected focus.

Each reviewer replies beneath your request. Expand **Evidence and activity** for details.
You can act on a finding in the conversation.

- **Draft fix** writes a request for the thread's agent into your message. Nothing is sent until you
  send it. Whatever you had written is kept: **Restore my earlier draft** brings it back and puts the
  fix aside, and **Resume fix** returns to it.
- **Recheck** asks the same bot to look again. **Changes needed** stays until it does, or until you
  dismiss it. If you disagree with a recheck that passed, **Reopen** asks it once more.
  Earlier replies stay with the messages that invited the bot.
- **Stop** ends a review that is still running, and **Try again** repeats one that failed or was
  stopped.
- **Remember rule** saves a rule for the project, written by you, that its agents can recall. The
  bot's answer is kept with the rule as its source. Remove rules in **Settings → Memory**.
  Project memory can only be changed in the desktop app on the computer that runs it, so other
  browsers and phones don't show this action.
- **Open thread** shows the bot's own thread.

## Bots waiting for you

When a bot you asked needs an answer, didn't finish, or finished while you were away, a line above
your thread list says so. Select it to go to the next one, or expand it to see each bot, try a failed
one again, or clear it. Clearing the last one removes the line.

If Vera is working for Nova and needs you, you see "Vera, for Nova".

## Ask a bot about its team

A bot that leads others can tell you how their work is going: what is done and checked, what is
stuck, and what needs you. It looks at finished pages, files and code and sends them back when
something is wrong. After it has sent the same work back three times, it stops and asks you.

You can open any bot's chat and tell it something yourself. What you say there counts more than what
the other bot asked for, and that bot is told to read it.

## Bot companion

A bot can sit over the open conversation and show whether the thread is working, done or needs you.
Drag it anywhere, and click or tap it to play its reaction. It is off until you turn on **Bot
companion** in **Settings → Bots**, or in **Settings → Agents → Bots** on mobile.

## Teams and sidebar shortcuts

Open **Teams** from the command palette or **Settings → Bots**. Turn on **Show bots in the sidebar** for
a shortcut above your threads. Small rosters also show direct chats. Search by bot name,
role, group or tier. Select a bot to open its chat and choose a project if prompted.

Choose **New group**, name it and choose its parent. Pick **Top level** to start a new branch.
Leave tiers empty to keep everyone equal, or add named tiers from highest to lowest.
Use **Edit group** to rename or reparent the group and reorder its tiers.

Choose **Add bots** in a group or beside a tier to move several bots together. You can also
drag a bot onto a group or tier, or use the arrows on its card to choose a destination.
Choose **Ungrouped** to take a bot out of a group. **Undo** reverses the last change
while the panel is open, until another edit is saved.

Groups can be empty. Removing a tier keeps its bots in the group. Deleting a group sends
its bots to **Ungrouped** and moves its subgroups up one level. These changes sync across
devices connected to the same environment. They leave chats, projects, helpers and permissions
alone, but they do decide which bots a bot may manage.

On mobile, open **Settings → Agents → Bots** to manage teams.

Mention a bot in a message with `@` and its name to call it into the current turn as a delegated
helper. The helper runs with the same limits as the thread that called it.

## Let agents manage your bots

Ask any agent to create, change, retire or organize bots, such as "make a reviewer for each app and
put them under Quality". It works within the permission mode of its thread, so a supervised thread
can't rewrite a bot that may run with full access.

A bot can do this too, within its place in your teams. A group leads its subgroups, and a higher tier
leads the lower ones.

- It can change itself and the bots below it, and arrange the groups under its own. It also manages
  the helpers it created until you give them a place in a team.
- It can't change the bots beside or above it, move itself, or take in ungrouped bots it didn't create.
- It can only tighten limits, never loosen them, and it can't change which projects a bot works in.
  It can't rewrite a bot that has tools it lacks.
- It can change or remove a custom look only when it may change every bot that wears it.

When a bot gives work to a bot below it, that bot runs on its own model. Permissions, tools and
helper limits still come from the bot that asked.

## Appearance and role

Open **Edit bot** from the picker, **Settings → Bots**, or the mobile **Bots** list. Nothing is
saved until you apply it, and you can switch between **Current** and **Preview** to compare.

- **Customize** changes the character, color, accessory and reaction. Custom looks appear here beside
  the built-in ones.
- **Design** lets you say what the bot should look like in your own words, such as "a grandma with a
  red scarf". The bot draws it in a new thread. It also offers ready-made looks. To use a design from another model, open **Use a design from any model**, copy the brief, and paste the
  JSON it answers with.
- **Role** changes the bot's name, role, description and instructions.

Select a bot on its stage to play its reaction. A bot can also change its own look in a conversation
with it.

### Custom looks

Ask a bot, or any agent, to draw a new character, face, accessory or reaction. It is saved for the
whole environment, so any bot there can wear it. A reaction can play when you tap the bot, while it
works, when it needs you, when it finishes or when something fails.

A character can also be a picture, laid out like a Codex pet. To bring in a pet, ask an agent in a
full access thread to use its image file. A picture keeps its own colors and reactions, so accessories
and faces don't go on it.

To remove a custom look, open **Customize** and select the **×** on it. It comes off every
bot that wore it. **Undo** brings it back.

## Projects

A bot can work in no project, one project, or several. Assign projects in **Settings → Bots** (or from the bot's project row on mobile).

- A bot with no project is unassigned: it is offered everywhere.
- A bot assigned to projects is offered only in those projects. A thread in another project
  refuses it, in the picker and on the server.
- Membership decides where a bot may be picked. It never widens what the bot may do: its limits
  below still apply.

## Orchestration

Any bot can orchestrate a task: the bot running the coordinating thread plans, starts helpers and
watches them within its limits. Being a lead is a property of the task, not of the bot.

The **Orchestration** setting on a bot is a hint only:

- **Preferred orchestrator** sorts first in bot lists and is marked with a star.
- **Can orchestrate** is the default.
- **Never orchestrates** is a note for people and pickers.

The hint never grants or refuses anything. What a bot can actually start comes from its limits.

## Set how much a bot may spend a day

Edit a bot's **Role**, open **More** and fill in **Most it may spend a day, in dollars**. Leave it
empty for no limit.

Everything the bot does today counts, your chats with it and the work it hands to other bots
included. Praxis counts at list prices, even if you pay your provider a flat fee. When it has no
price for a model, it uses a typical one and calls the amount a rough guess. The bot's own learning
isn't counted.

When the next job would go over the limit, the bot stops handing out work and running its scheduled
tasks until tomorrow, and says so in its chat. Choose **Allow … more today** there to let it go on, or
**Not today**. You find the same choice when you edit the bot, also after **Not today**. Your own messages, **Run now** and the messages you let the bot write first always go
through, so a reminder still arrives. Work that already started is finished, so a day can end a
little over the limit.

## Limits

A bot's limits decide what it may start:

- **Permission ceiling.** The highest permission mode its new threads may use. A bot never raises
  the mode of the thread that runs it.
- **Helper depth.** How many levels of helpers may exist below it.
- **Helper count.** How many live helper bots it may create. This counts created
  bots only: delegating a task, calling a bot into a turn, or starting another thread
  does not use up a helper slot.

An archived bot keeps its existing conversations usable, but it cannot create more helpers. Its
place in a parent's helper count is freed, and restoring it takes the slot back.

## Where bots live

Bots belong to one environment (one Praxis server), stored in its local database.
Another environment has its own bots, and a bot id from one is simply not found in the other. A
thread that runs as a bot therefore stays in its environment: moving it to a linked machine is
refused while it is bound to the bot.
