# Optional bots in Praxis

The workspace keeps its existing projects, threads, composer, and panels. In web and desktop,
use Settings → Agent profiles to manage bots, their appearance, the chat picker, and the optional
sidebar shortcuts. A profile must be available in the current project to appear in the picker.
Choosing **Ask here** inserts an editable mention. Sending the message starts a call-in with
thread context alongside the thread’s agent. **New thread** opens a separate draft.

## Interactive design study

Download [the standalone study](./optional-bots.html) and open it locally. The sample workspace
resets on reload. It is independent of the clients and uses simulated responses. Try the picker,
a second opinion from **Review changes**, or **Try returning to work** in Settings.

The finding-to-recheck flow, project memory rule, project attention counts and draggable companion
also ship in the product, described in [Bots and agent profiles](../../../user/bots.md). The study cannot run models, modify files, or store memories.
The [original checkpoint](https://github.com/berniemackie97/Praxis/blob/321662eaa5835bcf41bca26bc80dd7959043764c/docs/praxis/designs/bot-ui/optional-bots.html)
remains available.

## Earlier design directions

The following proposals capture the earlier design discussion.

Status: design proposal. No production code changes. Grounded in `main` at `b68732bfe1` (A1 agent
profiles and A2 bot spawning merged).

The current bot UI is a settings form: name, description, instructions, depth and child limits, and
raw profile ids. It asks people to administer bots. These directions let them talk to bots instead.

|                               | Concept                                                            | Where bots live                     | Cost                                    |
| ----------------------------- | ------------------------------------------------------------------ | ----------------------------------- | --------------------------------------- |
| **A. Regulars** (recommended) | Each bot is someone you keep one ongoing conversation with.        | Sidebar rows above your threads     | Medium. Client only.                    |
| **B. Call-ins**               | Bots have no screen. Type `@` in any thread to bring one in.       | The composer's `@` menu             | Small. Client plus model-facing text.   |
| **C. Front desk**             | You talk to one lead bot. It picks, briefs and watches the others. | One sidebar row and the right panel | Large. Needs server changes to be good. |

**Recommendation: build A, then add B's `@` menu to it.** C waits until the server limits it runs
into are gone. The reasons are in [recommendation.md](./recommendation.md).

## Look at the mockups

Open the files in a browser at 1280x800. They are self-contained and use the default dark theme's
token values.

- [direction-a.html](./direction-a.html): a conversation with Iris. Click **Iris** in the header to
  edit the bot, or **New bot** in the sidebar to make one. `#profile` and `#new` open those states
  directly.
- [direction-b.html](./direction-b.html): an ordinary thread with the `@` menu open. Arrow keys move
  the selection.
- [direction-c.html](./direction-c.html): a lead bot with three others at work, one waiting on you.

The example names, jobs and numbers are invented.

## Documents

- [directions.md](./directions.md): each direction in full, with what it hides, costs and defers.
- [recommendation.md](./recommendation.md): why A, the first slice and its tests, and questions for
  the owner.
- [architecture.md](./architecture.md): how A maps onto the A1 and A2 services.

## Shared rules

1. **Projects are square, bots are round.** A bot's avatar is its initial in one of the existing
   project icon colours, chosen from its profile id. No new field, upload or palette.
2. **The ring is the status.** A turning ring means working. A still blue ring means it needs you. No
   ring means idle. Every ring also has a text equivalent for screen readers.
3. **Say "bot", "job" and "helper".** Profile, spawn policy, depth, lineage and ceiling stay out of
   the interface.
4. **Never claim memory we don't have.** Until Logos ships, a bot remembers what is in its
   conversation and nothing else.
