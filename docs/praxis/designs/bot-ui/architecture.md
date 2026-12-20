# How Regulars maps onto A1 and A2

Direction A adds no table, event, service, RPC or MCP tool. A bot is an `AgentProfile`. Its
conversation is an ordinary thread whose `agentProfile` binding names that profile. The relationship
between them is derived, not stored.

## Mapping

| In the interface            | Comes from                                                                                                                             |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| List of bots                | `agentProfiles.list`, keeping `depth === 0` and no `archivedAt`                                                                        |
| Name, job                   | `AgentProfile.name`, `instructions`. `description` is not asked for.                                                                   |
| Avatar colour               | A hash of `AgentProfile.id` into `PROJECT_ICON_COLORS`                                                                                 |
| Current conversation        | Newest `OrchestrationV2ThreadShell` with `agentProfile.profileId` equal to the bot's id and a listed lineage (`isListedThreadLineage`) |
| Last message, time          | `latestVisibleMessage` on that shell                                                                                                   |
| Ring                        | `status`, `activeRunId` and `pendingRuntimeRequest` on that shell, through the status rules thread rows use                            |
| New bot                     | `agentProfiles.create`, then a thread launch with `agentProfileId`                                                                     |
| Can bring in helpers        | `spawnPolicy.canCreateAgents`. Depth and child limits keep the form's current defaults (2 and 4).                                      |
| A helper appearing          | The bot's `bot_create` and `delegate_task` calls, already in the timeline                                                              |
| A helper's name             | The child shell's `agentProfile.name`, through the subagent's `childThreadId`                                                          |
| A helper's progress, result | `OrchestrationV2Subagent.progress`, `status` and `result`                                                                              |
| Helpers of a bot            | Listed profiles whose `parentProfileId` is the bot's id (`agentProfileLineage`)                                                        |
| Let go, archive             | `agentProfiles.archive`                                                                                                                |
| Start fresh                 | Another launch with the same `agentProfileId`                                                                                          |

## What the server already guarantees

The interface explains limits; it never enforces them.

- **Narrowing.** `resolveChildAgentProfile` and `AgentProfileService.createChild` decide what a helper
  may do. A helper never exceeds its bot in mode, model, tools, skills or helper budget.
- **Refusals.** `AgentProfileSpawnDeniedError` reaches the bot as a tool failure, and the bot says so in
  the conversation. No extra error surface is needed.
- **Retries.** Bot creation is idempotent per request key, so a retried call does not make two helpers.
- **Stable jobs.** A thread keeps a copy of the profile from when it started. Editing a bot therefore
  does nothing to its current conversation, and the popover says so next to **Start fresh**.

## Audit

A2 writes one audit row when a bot makes a helper and one when a profile is archived. A person never
needs to see these in normal use, so A does not show them. They stay available to bots through
`bot_get`. They are **not** available to the web client: there is no audit or lineage RPC. If the owner
wants a "why does this helper exist" view later, that is one read-only RPC over the existing
`AgentProfileService.lineage`, opened from the helper's own name.

## Limits to design around

| Limit today                                                                                  | What A does                                                                                              |
| -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Profiles have no subscription. The client learns about changes only by asking.               | Refresh the shared list on connect, after its own writes, and when a `bot_create` call completes.        |
| `bot_create` works only in a thread started with a profile.                                  | Only bots can make helpers. The first bot is always made by a person.                                    |
| Launching with a profile ignores `modelPreference`; only delegation applies it.              | The client copies it into the draft's model selection.                                                   |
| A bot with a pinned model pins its helpers to it.                                            | Save `modelPreference` only when a person picks a model for the bot.                                     |
| Helpers hold a place in the bot's budget until archived, and no tool archives them.          | **Let go** in the popover. See the owner questions.                                                      |
| `agentProfiles.update` cannot change the runtime-mode ceiling or tool access.                | Neither is shown. The thread's own permission control still applies.                                     |
| `toolAccess` is stored and narrowed, but no check was found where a tool is actually called. | Never present a tool list as a safety boundary. Confirm this on the server before anything relies on it. |
| Names are unique per environment, counting helpers and archived bots.                        | Show the server's conflict error beside the name field.                                                  |
| Profiles belong to one environment.                                                          | List the primary environment's bots. Others are deferred.                                                |
| A thread in the Personal project has no file or terminal access.                             | A bot's conversation opens in the current project, not in Personal.                                      |

## Ownership

Argos keeps the rules and the records. Techne derives rows from them and holds no bot state of its own
beyond the draft. Memory stays with Logos: when its contract exists, a bot's memory belongs behind the
same conversation, and this design has no place where Techne would store one.
