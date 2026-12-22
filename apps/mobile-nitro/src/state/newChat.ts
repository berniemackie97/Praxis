import { isBotChatThreadId, newBotChatThreadId } from "@t3tools/client-runtime/state/bot-chats";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { managedRuntimeModeDenial } from "@t3tools/client-runtime/contract-labels";
import { deriveThreadTitleSeed } from "@t3tools/client-runtime/operations";
import {
  type AgentProfileId,
  CommandId,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  MessageId,
  type ModelSelection,
  type OrchestrationMessageContext,
  ProjectId,
  type RuntimeMode,
  type ScopedThreadRef,
  type ServerConfig,
  ThreadId,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";
import { AsyncResult, Atom } from "effect/reactivity";
import { msg } from "gt-i18n";

import { buildModelOptions, findModelOption } from "../features/modelPicker/modelOptions.ts";
import { armLiveActivityForLocalWork } from "../features/notifications/pushRegistration.ts";
import { m as mNow } from "../i18n/messages.ts";
import { randomUUID } from "../platform/native.ts";
import {
  type DraftAttachment,
  draftAttachmentsAtom,
  moveDraftAttachments,
  readDraftAttachments,
  restoreDraftAttachments,
} from "./composerAttachments.ts";
import {
  clearComposerDraft,
  type ComposerDraft,
  composerDraftsAtom,
  demoteBotChatDraftTarget,
  forgetNewChatTarget,
  isEmptyComposerDraft,
  moveDraftTextAndRecords,
  readComposerDraft,
  waitForComposerDraftsLoaded,
} from "./composerDrafts.ts";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import { agentProfileAtoms, readAgentProfiles } from "./agentProfiles.ts";
import { readPreferences, savePreferences } from "./preferences.ts";
import { appAtomRegistry } from "./registry.ts";
import { serverEnvironment } from "./server.ts";
import { takeReviewComments, waitForReviewCommentsLoaded } from "./reviewComments.ts";
import {
  enqueueNewChat,
  pendingTasksAtom as queuedTasksAtom,
  startThreadOutbox,
  threadPendingMessageAtom,
} from "./threadOutbox.ts";
import { composerSettingsAtom, environmentProjects, environmentThreadShells } from "./threads.ts";

/**
 * The new-thread draft, like apps/mobile's new-task flow: where it runs and on which branch. The
 * model and permissions sit in the composer settings of `threadId`, the id the thread is created
 * with, so the composer's model picker edits them as it does for a thread.
 */
export type NewChatDraft = {
  readonly threadId: ThreadId;
  readonly environmentId: EnvironmentId | null;
  readonly projectId: ProjectId | null;
  /** null follows the project's default (`defaultThreadEnvMode`). */
  readonly workspaceMode: "local" | "worktree" | null;
  /** The new worktree's base branch; null takes the checkout's current branch. */
  readonly baseBranch: string | null;
  /** null follows the project's `newWorktreesStartFromOrigin`. */
  readonly startFromOrigin: boolean | null;
  /** Tracked repositories the new worktree takes, by path; null leaves the choice to the server. */
  readonly repositories: ReadonlyArray<string> | null;
  /** A pull request the thread starts from, in its own worktree at the PR's head. */
  readonly pullRequestReference?: string;
  /** An Argos agent profile the thread launches as; local to `environmentId`. */
  readonly agentProfileId?: AgentProfileId;
  /** True when this draft opens a bot's one stable direct chat in `projectId`. */
  readonly botChat?: boolean;
};

const freshDraft = (previous?: NewChatDraft): NewChatDraft => ({
  threadId: ThreadId.make(randomUUID()),
  environmentId: previous?.environmentId ?? null,
  projectId: previous?.projectId ?? null,
  workspaceMode: null,
  baseBranch: null,
  startFromOrigin: null,
  repositories: null,
});

/** Points the draft at another project; its branch and repository picks belonged to the old one. */
export function selectNewChatProject(environmentId: EnvironmentId, projectId: ProjectId): void {
  if (appAtomRegistry.get(newChatDraftAtom) === null) beginNewChat();
  updateNewChat({ environmentId, projectId, baseBranch: null, repositories: null });
}

export const newChatDraftAtom = Atom.make<NewChatDraft | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("nitro:new-chat-draft"),
);

function newChatTitle(text: string, attachments: ReadonlyArray<DraftAttachment>) {
  return deriveThreadTitleSeed(
    {
      text,
      attachments: attachments.map((attachment) => ({
        type: attachment.kind === "image" ? "image" : "file",
        name: attachment.name,
        mimeType: attachment.mimeType,
        sizeBytes: attachment.sizeBytes,
      })),
    },
    mNow,
  );
}

const creationStartedAtom = Atom.family(({ environmentId, threadId }: ScopedThreadRef) =>
  Atom.make(
    (get) =>
      get(threadPendingMessageAtom(`${environmentId}:${threadId}`)) !== null ||
      get(environmentThreadShells.threadShellAtom({ environmentId, threadId })) !== null,
  ),
);

const unsentNewChatsReadyAtom = Atom.make(false).pipe(Atom.keepAlive);
export const newChatReadyAtom = Atom.family((key: string) =>
  Atom.make(
    (get) => get(unsentNewChatsReadyAtom) || !get(composerDraftsAtom)[key]?.newChatFromCache,
  ),
);

/** `activeDraftKey` is the composer key of the draft open beside the list, which it leaves out. */
export const pendingTasksAtom = Atom.family((activeDraftKey: string | undefined) => {
  const saved = Atom.map(composerDraftsAtom, (drafts) =>
    Object.values(drafts).filter(
      ({ newChat }) => newChat && `${newChat.environmentId}:${newChat.threadId}` !== activeDraftKey,
    ),
  ).pipe(
    Atom.withEquality<ReadonlyArray<ComposerDraft>>(
      (a, b) => a.length === b.length && a.every((draft, i) => draft === b[i]),
    ),
  );
  return Atom.make((get) => {
    const drafts = get(saved).flatMap(({ text, newChat }) => {
      if (!newChat) return [];
      const draftKey = `${newChat.environmentId}:${newChat.threadId}`;
      if (!get(newChatReadyAtom(draftKey)) || get(creationStartedAtom(newChat))) return [];
      const attachments = get(draftAttachmentsAtom(draftKey));
      if (text.trim() === "" && attachments.length === 0) return [];
      return [
        {
          key: `draft-task:${draftKey}`,
          draftKey,
          draft: newChat,
          environmentId: newChat.environmentId,
          projectId: newChat.projectId,
          branch: newChat.workspaceMode === "local" ? null : newChat.baseBranch,
          title: newChatTitle(text, attachments),
        },
      ];
    });
    return [...drafts.reverse(), ...get(queuedTasksAtom)];
  });
});

export type PendingTask = Atom.Type<ReturnType<typeof pendingTasksAtom>>[number];

/** Gives each unsent new chat back the model, permissions and files it was saved with. */
export async function restoreUnsentNewChats(): Promise<void> {
  const [outboxReady] = await Promise.all([
    startThreadOutbox(),
    waitForComposerDraftsLoaded(),
    waitForReviewCommentsLoaded(),
  ]);
  if (!outboxReady || appAtomRegistry.get(unsentNewChatsReadyAtom)) return;
  const drafts = appAtomRegistry.get(composerDraftsAtom);
  for (const [key, { newChat, newChatPicks, newChatFromCache }] of Object.entries(drafts)) {
    if (!newChatFromCache || !newChat) continue;
    if (appAtomRegistry.get(creationStartedAtom(newChat))) {
      forgetNewChatTarget(key);
      continue;
    }
    if (!newChatPicks) continue;
    const { attachments, ...picks } = newChatPicks;
    // A composer opened before the file was read keeps what was picked in it since.
    const settings = composerSettingsAtom(newChat);
    if (Object.keys(appAtomRegistry.get(settings)).length === 0) {
      appAtomRegistry.set(settings, picks);
    }
    if (readDraftAttachments(key).length === 0) {
      restoreDraftAttachments(key, newChat.environmentId, attachments);
    }
  }
  appAtomRegistry.set(unsentNewChatsReadyAtom, true);
}

const sending = new Map<ThreadId, Promise<unknown>>();

/** Marks the draft as sending until `run` (handoff, navigation and reset) settles. */
export function sendNewChat<T>(threadId: ThreadId, run: () => Promise<T>): Promise<T> {
  const pending: Promise<T> = run().finally(() => {
    if (sending.get(threadId) === pending) sending.delete(threadId);
  });
  sending.set(threadId, pending);
  return pending;
}

/** Settles once the draft's send has handed off and reset, or failed. */
export function newChatSent(threadId: ThreadId): Promise<void> {
  return (sending.get(threadId) ?? Promise.resolve()).then(
    () => undefined,
    () => undefined,
  );
}

/** Opens a draft: reuses the last project when `useLastProjectForNewThreads` is enabled. */
export function beginNewChat(): void {
  const preferences = readPreferences();
  if (!preferences.useLastProjectForNewThreads) {
    appAtomRegistry.set(newChatDraftAtom, freshDraft());
    return;
  }
  const previous = appAtomRegistry.get(newChatDraftAtom);
  const remembered = preferences.lastThreadProject;
  const seed =
    remembered !== null
      ? {
          environmentId: EnvironmentId.make(remembered.environmentId),
          projectId: ProjectId.make(remembered.projectId),
        }
      : previous !== null
        ? { environmentId: previous.environmentId, projectId: previous.projectId }
        : undefined;
  appAtomRegistry.set(newChatDraftAtom, {
    ...freshDraft(),
    ...(seed === undefined ? {} : seed),
  });
}

/** Opens a draft on the pull request's project, to run in the PR's worktree. */
export function beginNewChatFromPullRequest(input: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly pullRequestReference: string;
}): NewChatDraft {
  const draft: NewChatDraft = {
    ...freshDraft(),
    environmentId: input.environmentId,
    projectId: input.projectId,
    workspaceMode: "worktree",
    pullRequestReference: input.pullRequestReference,
  };
  appAtomRegistry.set(newChatDraftAtom, draft);
  return draft;
}

interface MatchedBotChatDraft {
  readonly draftKey: string;
  readonly draft: NewChatDraft;
  readonly hasContent: boolean;
}

function findMatchingBotChatDrafts(identity: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly profileId: AgentProfileId;
}): ReadonlyArray<MatchedBotChatDraft> {
  const seen = new Set<string>();
  const matches: MatchedBotChatDraft[] = [];
  const consider = (candidate: NewChatDraft | null | undefined) => {
    if (
      candidate === null ||
      candidate === undefined ||
      candidate.botChat !== true ||
      !isBotChatThreadId(candidate.threadId) ||
      candidate.environmentId !== identity.environmentId ||
      candidate.projectId !== identity.projectId ||
      candidate.agentProfileId !== identity.profileId
    ) {
      return;
    }
    const draftKey = `${candidate.environmentId}:${candidate.threadId}`;
    if (seen.has(draftKey)) return;
    if (
      appAtomRegistry.get(
        creationStartedAtom({
          environmentId: candidate.environmentId,
          threadId: candidate.threadId,
        }),
      )
    ) {
      return;
    }
    seen.add(draftKey);
    const hasContent =
      !isEmptyComposerDraft(readComposerDraft(draftKey)) ||
      readDraftAttachments(draftKey).length > 0;
    matches.push({ draftKey, draft: candidate, hasContent });
  };
  consider(appAtomRegistry.get(newChatDraftAtom));
  for (const saved of Object.values(appAtomRegistry.get(composerDraftsAtom))) {
    consider(saved.newChat);
  }
  matches.sort((left, right) => Number(right.hasContent) - Number(left.hasContent));
  return matches;
}

/** Finds an existing unsent local bot-chat draft (active or persisted) for offline/reopen resumption. */
export function findBotChatDraft(identity: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly profileId: AgentProfileId;
}): NewChatDraft | null {
  return findMatchingBotChatDrafts(identity)[0]?.draft ?? null;
}

/**
 * Reconciles any unsent local `botChat` drafts once a direct-chat thread already exists:
 * - empty local drafts are cleared,
 * - typed content + attachments move to the destination thread's composer when it is empty,
 * - otherwise the local draft is demoted to an ordinary task so nothing is overwritten or duplicated.
 */
export function reconcileBotChatDraftsWithThread(
  identity: {
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId;
    readonly profileId: AgentProfileId;
  },
  threadId: ThreadId,
): void {
  const matches = findMatchingBotChatDrafts(identity);
  if (matches.length === 0) return;
  const destinationKey = `${identity.environmentId}:${threadId}`;
  for (const { draftKey, draft, hasContent } of matches) {
    if (!hasContent) {
      forgetNewChatTarget(draftKey);
      clearComposerDraft(draftKey);
      resetNewChat(draft);
      continue;
    }
    const destinationEmpty =
      isEmptyComposerDraft(readComposerDraft(destinationKey)) &&
      readDraftAttachments(destinationKey).length === 0;
    if (destinationEmpty) {
      moveDraftTextAndRecords(draftKey, destinationKey);
      moveDraftAttachments(draftKey, destinationKey, identity.environmentId);
      resetNewChat(draft);
    } else {
      demoteBotChatDraftTarget(draftKey);
      const active = appAtomRegistry.get(newChatDraftAtom);
      if (active?.threadId === draft.threadId) {
        const { botChat: _botChat, ...ordinary } = active;
        appAtomRegistry.set(newChatDraftAtom, ordinary);
      }
    }
  }
}

/** Opens a new conversation draft bound to one bot in its environment. */
export function beginNewChatWithBot(input: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly agentProfileId: AgentProfileId;
  readonly botChat?: boolean | undefined;
}): NewChatDraft {
  if (input.botChat === true && input.projectId !== null) {
    const existing = findBotChatDraft({
      environmentId: input.environmentId,
      projectId: input.projectId,
      profileId: input.agentProfileId,
    });
    if (existing !== null) {
      appAtomRegistry.set(newChatDraftAtom, existing);
      return existing;
    }
  }
  const draft: NewChatDraft = {
    ...freshDraft(),
    ...(input.botChat === true
      ? { threadId: newBotChatThreadId(randomUUID()), botChat: true }
      : {}),
    environmentId: input.environmentId,
    projectId: input.projectId,
    agentProfileId: input.agentProfileId,
  };
  appAtomRegistry.set(newChatDraftAtom, draft);
  return draft;
}

export function updateNewChat(patch: Partial<Omit<NewChatDraft, "threadId">>): void {
  const current = appAtomRegistry.get(newChatDraftAtom);
  if (current === null) return;
  const { pullRequestReference, agentProfileId, botChat, ...rest } = current;
  const sameEnvironment =
    patch.environmentId === undefined || patch.environmentId === current.environmentId;
  // A pull request or direct bot chat belongs to the project it opened on; a bot belongs to its environment.
  const sameProject =
    sameEnvironment && (patch.projectId === undefined || patch.projectId === current.projectId);
  // Settings can open a direct chat before it has a project; the first pick completes it.
  const keepsBotChat = sameProject || (sameEnvironment && current.projectId === null);
  appAtomRegistry.set(newChatDraftAtom, {
    ...rest,
    ...(sameProject && pullRequestReference !== undefined ? { pullRequestReference } : {}),
    ...(sameEnvironment && agentProfileId !== undefined ? { agentProfileId } : {}),
    ...(keepsBotChat && botChat !== undefined ? { botChat } : {}),
    ...patch,
  });
}

export function projectSettingsOf(config: ServerConfig | null, project: EnvironmentProject | null) {
  return resolveProjectSettings(
    config?.settings ?? DEFAULT_SERVER_SETTINGS,
    project?.id ?? null,
    project,
  ).settings;
}

/**
 * The model a new thread starts on when the composer has no pick, as apps/mobile resolves it:
 * the project's default, else the provider default, swapped for the fallback while its limit is
 * spent. The t3.json project file's overrides are not read.
 */
export function defaultNewThreadModel(
  config: ServerConfig | null,
  project: EnvironmentProject | null,
): ModelSelection | null {
  const settings = projectSettingsOf(config, project);
  const options = buildModelOptions(config, null, project?.id ?? null);
  const projectDefault = settings.defaultModelSelection ?? null;
  const usableDefault =
    projectDefault !== null && findModelOption(config, options, projectDefault) !== null
      ? projectDefault
      : null;
  const defaultSelection =
    usableDefault ??
    options.find((option) => option.isDefault)?.selection ??
    options[0]?.selection ??
    null;
  return resolveNewThreadModelSelection({
    defaultSelection,
    fallbackSelection: config?.settings.fallbackModelSelection ?? null,
    providers: config?.providers ?? [],
    now: Date.now(),
    ...(config ? { settings: config.settings } : {}),
    projectId: project?.id ?? null,
  }).selection;
}

export function defaultNewThreadRuntimeMode(
  config: ServerConfig | null,
  project: EnvironmentProject | null,
): RuntimeMode {
  return projectSettingsOf(config, project).defaultRuntimeMode;
}

export function defaultWorkspaceMode(
  config: ServerConfig | null,
  project: EnvironmentProject | null,
): "local" | "worktree" {
  return projectSettingsOf(config, project).defaultThreadEnvMode === "worktree"
    ? "worktree"
    : "local";
}

/**
 * Saves the thread with its first message to the outbox, which creates it as apps/mobile's outbox
 * delivers a new task. Resolves once it is saved: why it could not be, else whether it waits for
 * its environment (`queued`) rather than starting now.
 */
export async function startNewChat(input: {
  readonly draft: NewChatDraft;
  readonly text: string;
  readonly attachments: ReadonlyArray<DraftAttachment>;
  /** The records the text's mention chips name. */
  readonly mentions?: OrchestrationMessageContext | undefined;
  readonly currentBranch: string | null;
  /** null while the project's refs are unread, as when its environment is offline. */
  readonly isGitRepo: boolean | null;
  /** A non-Git project folder whose tracked Git repositories can still get a worktree. */
  readonly tracksGitRepositories: boolean;
}): Promise<
  | { readonly failure: string; readonly discardDraft?: boolean }
  | { readonly failure: null; readonly queued: boolean; readonly threadId: ThreadId }
> {
  const { draft, text } = input;
  if (draft.environmentId === null || draft.projectId === null) {
    return { failure: mNow(msg("Choose a project first.")) };
  }
  const environmentId = draft.environmentId;
  const project = appAtomRegistry.get(
    environmentProjects.projectAtom({ environmentId, projectId: draft.projectId }),
  );
  if (project === null) return { failure: mNow(msg("This project is not loaded yet.")) };
  const config = appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId));
  const settings = appAtomRegistry.get(
    composerSettingsAtom({ environmentId, threadId: draft.threadId }),
  );
  // A bot profile with a pinned model enforces that model at first send.
  const liveProfiles =
    draft.agentProfileId === undefined
      ? null
      : appAtomRegistry.get(agentProfileAtoms.profiles(environmentId));
  const draftBot =
    draft.agentProfileId === undefined
      ? undefined
      : readAgentProfiles(environmentId).find(
          (profile) => profile.id === draft.agentProfileId && profile.archivedAt == null,
        );
  if (
    draft.agentProfileId !== undefined &&
    liveProfiles !== null &&
    AsyncResult.isSuccess(liveProfiles) &&
    draftBot === undefined
  ) {
    return { failure: mNow(msg("Bot unavailable")) };
  }
  const pinnedBotModel = draftBot?.modelPreference;
  const modelSelection =
    pinnedBotModel ?? settings.modelSelection ?? defaultNewThreadModel(config, project);
  if (modelSelection === null) {
    return { failure: mNow(msg("No model is available on this environment.")) };
  }
  const runtimeMode =
    settings.runtimeMode !== undefined &&
    managedRuntimeModeDenial(config?.managedPolicy, settings.runtimeMode) === undefined
      ? settings.runtimeMode
      : defaultNewThreadRuntimeMode(config, project);
  const canWorktree = input.isGitRepo !== false || input.tracksGitRepositories;
  const workspaceMode = canWorktree
    ? (draft.workspaceMode ?? defaultWorkspaceMode(config, project))
    : "local";
  const branch =
    workspaceMode === "worktree" ? (draft.baseBranch ?? input.currentBranch) : input.currentBranch;
  const startFromOrigin =
    input.isGitRepo !== false &&
    (draft.startFromOrigin ?? projectSettingsOf(config, project).newWorktreesStartFromOrigin);
  // Context chips added to the draft, such as the pull request it starts from.
  const chips = takeReviewComments(
    { environmentId, threadId: draft.threadId },
    text,
    undefined,
    input.mentions?.records.length,
  );
  const records = [...(input.mentions?.records ?? []), ...(chips.context?.records ?? [])];
  const title = newChatTitle(text, input.attachments);
  // A direct-chat draft retargeted to another project drops `botChat` and becomes an ordinary thread.
  const threadId =
    draft.botChat === true
      ? draft.threadId
      : isBotChatThreadId(draft.threadId)
        ? ThreadId.make(randomUUID())
        : draft.threadId;
  const outcome = await enqueueNewChat({
    environmentId,
    threadId,
    messageId: MessageId.make(randomUUID()),
    commandId: CommandId.make(randomUUID()),
    text: chips.text,
    ...(records.length > 0 ? { context: { version: 1 as const, records } } : {}),
    ...(workspaceMode === "worktree" && draft.pullRequestReference
      ? { pullRequestReference: draft.pullRequestReference }
      : {}),
    ...(draft.agentProfileId === undefined ? {} : { agentProfileId: draft.agentProfileId }),
    attachments: input.attachments,
    title,
    modelSelection,
    runtimeMode,
    interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
    projectId: project.id,
    projectTitle: project.title,
    projectCwd: project.workspaceRoot,
    workspaceMode,
    branch,
    startFromOrigin,
    ...(workspaceMode === "worktree" && draft.repositories !== null
      ? { repositories: draft.repositories }
      : {}),
    createdAt: new Date().toISOString(),
  }).catch((error: unknown) => {
    chips.restore();
    throw error;
  });
  if (outcome === null) chips.restore();
  else chips.commit();
  if (outcome === null || outcome === "removed") {
    return {
      failure: mNow(msg("The task could not be saved to the outbox.")),
      discardDraft: outcome === "removed",
    };
  }
  // Drop any draft-level model override on pinned bot drafts so message two keeps the pinned model.
  if (pinnedBotModel !== undefined) {
    for (const targetThreadId of threadId === draft.threadId
      ? [threadId]
      : [draft.threadId, threadId]) {
      const atom = composerSettingsAtom({ environmentId, threadId: targetThreadId });
      const current = appAtomRegistry.get(atom);
      if (current.modelSelection !== undefined) {
        const { modelSelection: _staleModel, ...rest } = current;
        appAtomRegistry.set(atom, rest);
      }
    }
  }
  if (!appAtomRegistry.get(unsentNewChatsReadyAtom)) void restoreUnsentNewChats();
  armLiveActivityForLocalWork({
    environmentId,
    threadTitle: title,
    projectTitle: project.title,
  });
  if (!isScratchProject(project, config?.scratchWorkspaceRoot)) {
    const last = readPreferences().lastThreadProject;
    if (last?.environmentId !== environmentId || last?.projectId !== project.id) {
      void savePreferences({ lastThreadProject: { environmentId, projectId: project.id } });
    }
  }
  return { failure: null, queued: outcome.queued, threadId };
}

/** Starts the next draft once the sent one has left the screen, so it never shows blank. */
export function resetNewChat(sent: NewChatDraft): void {
  forgetNewChatTarget(`${sent.environmentId}:${sent.threadId}`);
  // A draft opened since is the user's next thread; only the one sent is replaced.
  if (appAtomRegistry.get(newChatDraftAtom)?.threadId !== sent.threadId) return;
  appAtomRegistry.set(
    newChatDraftAtom,
    readPreferences().useLastProjectForNewThreads ? freshDraft(sent) : freshDraft(),
  );
}
