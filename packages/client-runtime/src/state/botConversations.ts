import {
  isListedThreadLineage,
  type AgentProfileId,
  type AgentProfileSummary,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";

import type { EnvironmentProject, EnvironmentThreadShell } from "./models.ts";
import { isScratchProject } from "./projects.ts";
import { resolveThreadListStatus } from "./threadStatus.ts";

/**
 * The sidebar's bot rows. A bot's conversation is derived, never stored: the newest listed thread
 * a person started whose profile binding names the bot. Threads the bot starts inherit that
 * binding, so without the creator check its workers would take over its row.
 */

/** Bots a person made and can still talk to: roots only, never helpers or archived ones. */
export function sidebarBots(
  profiles: ReadonlyArray<AgentProfileSummary>,
): ReadonlyArray<AgentProfileSummary> {
  return profiles
    .filter((profile) => profile.depth === 0 && profile.archivedAt == null)
    .sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id));
}

/**
 * The optional Front desk lead: the live root bot the owner pinned, in the same stable order as
 * the bot rows. A pin on a helper or an archived bot is ignored, and no other bot is promoted in
 * its place: unpinning or archiving the lead simply removes the entry.
 */
export function frontDeskBot(
  profiles: ReadonlyArray<AgentProfileSummary>,
): AgentProfileSummary | null {
  return sidebarBots(profiles).find((profile) => profile.frontDesk === true) ?? null;
}

export interface BotProjectScope {
  /** Environment the bot belongs to; absent matches any environment. */
  readonly environmentId?: EnvironmentId | undefined;
  /** Projects the sidebar is filtered to; absent means every project. */
  readonly projectIds?: ReadonlySet<ProjectId> | undefined;
}

function isConversationThread(thread: EnvironmentThreadShell, scope: BotProjectScope): boolean {
  return (
    thread.archivedAt === null &&
    thread.deletedAt === null &&
    thread.source.createdBy === "user" &&
    isListedThreadLineage(thread.lineage) &&
    (scope.environmentId === undefined || thread.environmentId === scope.environmentId) &&
    (scope.projectIds === undefined || scope.projectIds.has(thread.projectId))
  );
}

/** Newest first: last activity, then creation, then id so equal rows are stable. */
function conversationOrder(thread: EnvironmentThreadShell): string {
  return `${thread.updatedAt}\u0000${thread.createdAt}\u0000${thread.id}`;
}

/**
 * The older-settled scope that finds one bot's conversation when the loaded shell list has left
 * it out: the bot's own threads, in one environment, across every project unless scoped.
 */
export function botConversationScope(input: {
  readonly environmentId: EnvironmentId;
  readonly profileId: AgentProfileId;
  readonly projectIds?: ReadonlySet<ProjectId> | undefined;
}): {
  readonly environmentId: EnvironmentId;
  readonly projectIds: ReadonlyArray<ProjectId> | null;
  readonly agentProfileId: AgentProfileId;
} {
  return {
    environmentId: input.environmentId,
    projectIds: input.projectIds === undefined ? null : [...input.projectIds].sort(),
    agentProfileId: input.profileId,
  };
}

/** The bot's current conversation in scope, or null when it has none there. */
export function botConversationThread(
  input: {
    readonly profileId: AgentProfileId;
    readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  } & BotProjectScope,
): EnvironmentThreadShell | null {
  let newest: EnvironmentThreadShell | null = null;
  for (const thread of input.threads) {
    if (thread.source.agentProfile?.profileId !== input.profileId) continue;
    if (!isConversationThread(thread, input)) continue;
    if (newest === null || conversationOrder(thread) > conversationOrder(newest)) {
      newest = thread;
    }
  }
  return newest;
}

/**
 * Each sidebar bot's current conversation. The thread list leaves these out, since the bot row
 * already shows them; a bot's older conversations stay listed, and so does every thread of a
 * helper, which has no row.
 */
export function currentBotConversationIds(
  input: {
    readonly bots: ReadonlyArray<AgentProfileSummary>;
    readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  } & BotProjectScope,
): ReadonlySet<ThreadId> {
  const ids = new Set<ThreadId>();
  for (const bot of sidebarBots(input.bots)) {
    const thread = botConversationThread({
      profileId: bot.id,
      threads: input.threads,
      projectIds: input.projectIds,
    });
    if (thread !== null) ids.add(thread.id);
  }
  return ids;
}

/** What a bot's dot says: at work, needs you, or nothing to say. */
export type BotActivity = "working" | "needs" | "idle";

export function botActivity(thread: EnvironmentThreadShell | null | undefined): BotActivity {
  if (thread == null) return "idle";
  const status = resolveThreadListStatus(thread);
  switch (status) {
    case "approval":
    case "input":
    case "action":
    case "request":
    case "failed":
    case "limited":
      return "needs";
    case "preparing":
    case "working":
      return "working";
    default:
      return "idle";
  }
}

/** One letter for the avatar; the first character of the name, upper-cased when it has a case. */
export function botMonogram(name: string): string {
  const first = Array.from(name.trim())[0];
  return first === undefined ? "?" : first.toUpperCase();
}

/**
 * A stable index into a palette for a profile id: FNV-1a, so every client gives the same bot the
 * same colour and a new bot needs no stored field.
 */
export function botColorIndex(profileId: string, paletteSize: number): number {
  if (paletteSize <= 0) return 0;
  let hash = 0x811c9dc5;
  for (const character of profileId) {
    hash ^= character.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) % paletteSize;
}

export interface BotRowMeta {
  /** Live helpers under this bot, from the same profile list. */
  readonly helperCount: number;
  readonly updatedAt: string | null;
  /** The conversation's title, for a row with no visible message yet. */
  readonly title: string | null;
  /** The newest visible message, untranslated so the row can say "You:" in its own language. */
  readonly lastMessage: { readonly role: string; readonly text: string } | null;
}

export function botRowMeta(input: {
  readonly profile: AgentProfileSummary;
  readonly profiles: ReadonlyArray<AgentProfileSummary>;
  readonly thread: EnvironmentThreadShell | null;
}): BotRowMeta {
  const last = input.thread?.source.latestVisibleMessage ?? null;
  return {
    helperCount: input.profiles.filter(
      (candidate) => candidate.parentProfileId === input.profile.id && candidate.archivedAt == null,
    ).length,
    updatedAt: input.thread?.updatedAt ?? null,
    title: input.thread?.title ?? null,
    lastMessage: last === null ? null : { role: last.role, text: last.text },
  };
}

/**
 * Live root bots ordered for a list: the pinned Front desk lead first when one exists, then the
 * remaining root bots alphabetically.
 */
export function orderedBots(profiles: ReadonlyArray<AgentProfileSummary>): {
  readonly lead: AgentProfileSummary | null;
  readonly bots: ReadonlyArray<AgentProfileSummary>;
} {
  const roots = sidebarBots(profiles);
  const lead = frontDeskBot(roots);
  return {
    lead,
    bots: lead === null ? roots : [lead, ...roots.filter((bot) => bot.id !== lead.id)],
  };
}

/**
 * Project to start a new bot conversation in: the preferred project when it belongs to this
 * environment, else the project of this environment's most recently active thread, else its
 * first regular project, else its scratch project.
 */
export function botLaunchProjectId(input: {
  readonly environmentId: EnvironmentId;
  readonly projects: ReadonlyArray<
    Pick<EnvironmentProject, "environmentId" | "id" | "workspaceRoot">
  >;
  readonly threads: ReadonlyArray<
    Pick<EnvironmentThreadShell, "environmentId" | "projectId" | "archivedAt" | "updatedAt">
  >;
  readonly preferredProjectId?: ProjectId | null | undefined;
  readonly scratchWorkspaceRoot?: string | null | undefined;
}): ProjectId | null {
  const envProjects = input.projects.filter(
    (project) => project.environmentId === input.environmentId,
  );
  if (envProjects.length === 0) return null;
  const projectIds = new Set(envProjects.map((project) => project.id));
  if (input.preferredProjectId != null && projectIds.has(input.preferredProjectId)) {
    return input.preferredProjectId;
  }
  const regularProjects = envProjects.filter(
    (project) => !isScratchProject(project, input.scratchWorkspaceRoot),
  );
  const regularIds = new Set(regularProjects.map((project) => project.id));
  let latestThread: Pick<EnvironmentThreadShell, "projectId" | "updatedAt"> | null = null;
  for (const thread of input.threads) {
    if (
      thread.environmentId !== input.environmentId ||
      thread.archivedAt !== null ||
      !regularIds.has(thread.projectId)
    ) {
      continue;
    }
    if (latestThread === null || thread.updatedAt > latestThread.updatedAt) {
      latestThread = thread;
    }
  }
  return latestThread?.projectId ?? regularProjects[0]?.id ?? envProjects[0]?.id ?? null;
}
