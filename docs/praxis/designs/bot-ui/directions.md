# The three directions

They differ in where a bot lives. In A it is a conversation, in B it is a mention, and in C it is a
single front door.

Reference products were read on 2026-12-19. Sources are at the end, including what could not be
checked.

## A. Regulars

**Each bot is someone you keep one ongoing conversation with.**

Mockup: [direction-a.html](./direction-a.html)

### Borrowed pattern

Grok Bot. Its sidebar is a list of bots with an avatar and a name, the avatar shows whether the bot
is working or waiting, and a bot's message to another bot appears inline in the conversation. Its
designers say they removed "agent metadata", and its personal bots no longer have a settings page.
The first message sets the job.

It fits Praxis because a T3 thread is already a durable conversation with a provider behind it. A bot
row is a different way into something that exists, not a second kind of object.

### Where bots appear

| Surface         | What shows                                                                                                                                                                 |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sidebar         | One row per bot above the threads: avatar, name, last message. **New bot** sits below them.                                                                                |
| Chat            | The header shows the bot's name where the thread title goes. A helper is one row in the conversation; click it to open its thread in the right panel, as subagents do now. |
| Composer        | "Message Iris". The profile picker goes away, because choosing a bot is choosing who to talk to.                                                                           |
| Right panel     | Nothing new.                                                                                                                                                               |
| Command palette | Bot names match like threads, plus **New bot**.                                                                                                                            |

Clicking the name opens the whole editor: name, job, model, **Can bring in helpers**, and any current
helpers with **Let go**. Making a bot is a name and a first message.

### Deliberately not shown

- Depth, child counts, spawn budgets, runtime-mode ceilings, tool lists and profile ids.
- Helpers in the sidebar. They belong to the bot that made them.
- A bot directory, activity dashboard, org chart or audit table.
- A "memory" panel or badge.

### Cost and deferrals

Medium, and client only: a sidebar section, a header identity, a small popover and a draft variant.

It defers `@` mentions, group conversations, Logos memory, schedules, bots on linked machines, mobile,
and custom avatars.

**Weakness:** a conversation belongs to one project, so "one conversation per bot" needs a rule for
people who work in several. See [recommendation.md](./recommendation.md#questions-for-the-owner).

## B. Call-ins

**Bots have no screen. Type `@` in any thread to bring one in.**

Mockup: [direction-b.html](./direction-b.html)

### Borrowed pattern

Cursor's subagents: named, defined specialists that the main agent hands part of a task to, with the
result returned to the main conversation. T3 has half of this already. Typing `@` and a model name
tells the agent which model to delegate to.

It fits Praxis because the work stays where the context is. You are already in the thread that needs a
review.

### Where bots appear

| Surface         | What shows                                                                          |
| --------------- | ----------------------------------------------------------------------------------- |
| Sidebar         | Nothing. It stays exactly as it is today.                                           |
| Chat            | The bot's answer, with its avatar and name. **Open conversation** appears on hover. |
| Composer        | Bots come first in the existing `@` menu, above threads, models and files.          |
| Right panel     | The bot's thread, if you open it.                                                   |
| Command palette | Nothing.                                                                            |

### Deliberately not shown

- Any list of bots outside the `@` menu.
- Idle bots, or a status for a bot you did not call.
- The delegation step. You see the question and the answer.

### Cost and deferrals

Small: a new `@` item type, a mention chip, and an attributed answer drawn from the existing subagent
result. The mention has to tell the lead agent which `agentProfileId` to pass to `delegate_task`.
That is model-facing text, so it needs a case in `evals/mcp-tool-use`.

It defers bot editing (Settings stays), ongoing conversations, and everything A's sidebar does.

**Weakness:** each call starts a new child thread, so the bot arrives knowing only its job and its
brief. It does not remember you, and that was half of the request.

## C. Front desk

**You talk to one lead bot. It picks, briefs and watches the others.**

Mockup: [direction-c.html](./direction-c.html)

### Borrowed pattern

The single personal agent of OpenAI's Dots and Meta's Muse: you give it a goal, it works between
conversations and comes back with progress and decisions. Grok Bot describes the same shape as a
"Chief of Staff" bot that coordinates specialists.

It fits Praxis because A2 already lets a bot create narrower bots, and T3 can already show a child's
approval in its parent's thread.

### Where bots appear

| Surface         | What shows                                                                                 |
| --------------- | ------------------------------------------------------------------------------------------ |
| Sidebar         | One row: the lead. The others are never listed.                                            |
| Chat            | The lead's account of the work, with one row for each bot it brought in.                   |
| Composer        | A question from any bot sits on top of the composer, with that bot's name and the choices. |
| Right panel     | The thread of whichever bot you click, live, with its own composer.                        |
| Command palette | Nothing beyond opening the lead.                                                           |

### Deliberately not shown

- A choice of bot, anywhere.
- Finished work in detail. The lead summarises it.
- Who created whom.

### Cost and deferrals

Large. The interface is mostly existing parts, but today's server works against it:

- `bot_list` returns only the bots a bot created, so a lead cannot discover the ones you made.
- `delegate_task` runs a local task in the lead's own project. Work elsewhere needs
  `create_threads`, which does not report back in the same way.
- A parent's pinned model wins over its child's. Pin the lead to one model and every bot under it runs
  on that model, which conflicts with using any provider.
- Child questions, as opposed to approvals, would need to reach the parent's composer.

It defers direct conversations with specialists, and depends on the lead choosing well.

**Weakness:** one bad routing decision makes the product feel broken, and people lose the different
personalities they asked for behind a single voice.

## Sources

- [Designing Grok Bot](https://x.ai/news/designing-grok-bot) and
  [Grok Bot: working with bots](https://docs.x.ai/grok-bot/bots): sidebar list, avatar status, inline
  bot-to-bot messages, removed metadata, first message sets the job. Both pages were read through an
  automated page reader.
- [Introducing Dots](https://openai.com/index/introducing-dots/): naming a dot, work between chats,
  progress and decisions sent as messages. Read the same way. It does not describe the sidebar.
- [Cursor subagents](https://cursor.com/docs/subagents): search summary only. The page redirected and
  was not read.
- Muse: search summaries only, and they say little about its interface. Treat the Muse comparison as
  **UNVERIFIED**.

No assets or text from these products are used in the mockups.
