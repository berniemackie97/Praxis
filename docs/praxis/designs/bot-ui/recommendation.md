# Recommendation: Regulars (A)

Build A first. Add B's `@` menu to it next. Keep C as something a person can assemble themselves, by
giving one of their bots the job of coordinating.

## Why A

1. **It is the only one where a bot is someone.** Different jobs, different personalities, and
   continuity were the request. B's bots forget you after each call. C puts one voice in front of all
   of them.
2. **It remembers without a memory system.** One long conversation is real continuity today, and
   Logos can deepen it later without changing the interface.
3. **It removes more than it adds.** The composer picker goes in the first slice and the settings
   form in the second. What replaces them is a row, a name and a popover.
4. **It needs no server work to be useful.** See [architecture.md](./architecture.md).
5. **The others build on it.** `@Iris` means more once Iris is someone you know.

What A gives up: you have to know who to ask. With a handful of bots that is fine. With thirty it is
not, and C becomes worth its cost.

## First slice: talk to a bot

A person can make a bot by naming it and saying what it does, find it in the sidebar, and come back to
the same conversation tomorrow.

### Behaviour

- The sidebar lists bots made by a person (`depth` 0, not archived) above the threads. With no bots,
  only **New bot** shows.
- Clicking a bot opens its **current conversation**: its newest listed thread in the project the
  sidebar is filtered to, or across all projects when there is no filter. With none, it opens a draft
  for that bot in the project a new thread would use.
- A bot's current conversation shows as its bot row and not again as a thread. Its older
  conversations stay in the thread list, marked with its avatar.
- **New bot** opens a draft with a name field. Sending creates the profile, with the message as its
  job, and starts the conversation with the same message. If the name is taken, the draft keeps
  everything and shows the server's error beside the name.
- The header shows the avatar and name in place of the thread title.
- The composer's profile picker is removed. Settings > Agents stays until the second slice replaces
  it, so bots can still be edited and archived.

### Files

| File                                                                  | Change                                                                                                              |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `apps/web/src/state/agentProfiles.ts`                                 | One shared list per environment (`createEnvironmentRpcQueryAtomFamily`), replacing the two component-local fetches. |
| `apps/web/src/agentProfiles/botConversations.ts` (new)                | Pure rules: which bots to list, which thread is current, what its row says, which threads to leave out of the list. |
| `apps/web/src/agentProfiles/BotAvatar.tsx` (new)                      | Initial, colour from `PROJECT_ICON_COLORS`, and the ring.                                                           |
| `apps/web/src/agentProfiles/SidebarBots.tsx` (new)                    | The rows and **New bot**.                                                                                           |
| `apps/web/src/components/Sidebar.tsx`                                 | Mount `SidebarBots`; apply the exclusion. Nothing else, to keep upstream merges easy.                               |
| `apps/web/src/components/chat/ChatHeader.tsx`                         | Bot identity in the current breadcrumb item.                                                                        |
| `apps/web/src/composerDraftStore.ts`, `hooks/useHandleNewThread.ts`   | Keep the bot on the draft, the way `group` drafts are kept apart now.                                               |
| `apps/web/src/components/chat/ChatComposer.tsx`, `useComposerSend.ts` | Read the bot from the draft. Remove `ComposerAgentProfilePicker`, whose choice lives only in component state.       |
| `apps/web/src/components/chat/DraftHeroHeadline.tsx`                  | The name field for a new bot.                                                                                       |
| `apps/web/src/components/CommandPalette*.tsx`                         | Bots and **New bot**.                                                                                               |
| `apps/web/src/i18n/translations`                                      | New copy.                                                                                                           |

Desktop gets this with web. Mobile is out of scope; bot conversations appear there as ordinary
threads.

### Two traps

- **Forgetting by accident.** Clients can leave out threads that settled long ago. A bot idle for
  weeks could look as if it had no conversation, and clicking it would start over. Bot conversations
  need auto-settle turned off when they start, and the open path must check older settled threads
  before it offers a draft.
- **The wrong model.** Launching a thread with a profile does not apply the profile's
  `modelPreference`; only delegation does. The draft has to copy it into its model selection.

### Tests

Following [15_testing.md](../../../internals/15_testing.md):

- `botConversations.test.ts`: helpers and archived bots are not listed; the newest thread wins; a
  project filter is respected; subagent, side-chat and workflow threads never count as a
  conversation; the current conversation is excluded from the thread list and older ones are not.
- `SidebarBots.browser.test.tsx`: opening a bot with a conversation goes to it; opening one without
  starts a draft for that bot and leaves the ordinary draft alone; a bot whose conversation is an older
  settled thread returns to it.
- Extend the existing composer send tests: a new bot creates the profile and then launches with its
  id; a name conflict launches nothing and keeps the draft; the bot's model reaches the launch.
- One scenario in `scripts/scenarios` with `Replay (dev)`: make a bot, leave, return, and see the same
  conversation.

### Done when

Someone new can make a bot and get a reply without opening Settings, and nothing on screen says
profile, depth or children.

## After that

2. **Edit in place.** The name popover: job, model, helpers, start fresh, archive. Remove
   Settings > Agents.
3. **Helpers with faces.** Show the bot's avatar and name on subagent rows. Today they show the
   provider's icon.
4. **`@` mentions** from direction B, with evals.
5. **Memory** once the Logos contract exists, asked for in conversation rather than through a panel.

## Questions for the owner

1. **One conversation per bot, or one per bot in each project?** The slice assumes one per project,
   with the newest shown when the sidebar is not filtered. A single conversation everywhere feels more
   like a person, but T3 threads belong to one project.
2. **Is memory within one conversation enough for a first release?** If not, the Logos slice has to
   come before this one.
3. **Should the first message be the job?** It is the fastest way to start. The catch is that a
   one-off request in it ("and start with v0.1.18") is then resent on every turn. The alternative is a
   separate job line under the name.
4. **Who lets helpers go?** They count against the bot's limit (4 by default) until archived, and only
   a person can archive them. A long-lived bot will fill up. Choose between asking people to tidy up
   and a server rule that retires idle helpers.
5. **May helpers use a different provider from their bot?** Today a pinned model is inherited and
   cannot be changed. The UI can leave bots unpinned unless someone picks a model, or the rule can
   change.
6. **Is "bot" the word?** The mockups use bot and helper. Settings says agent profile.
