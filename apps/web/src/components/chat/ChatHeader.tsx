import {
  AuthOrchestrationOperateScope,
  type AgentProfileIdentity,
  sameModelSelection,
  type EnvironmentId,
  resolveProjectKind,
  type ScopedThreadRef,
  type AgentProfileSummary,
  type ThreadCapabilities,
  type ThreadId,
} from "@t3tools/contracts";
import { contextMenuSourceOf } from "~/contextMenuSource";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  resolveProjectDisplayTitle,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { part, plural, T, useGT, useMessages, Var } from "gt-react";
import { scratchProjectDefaultLabel } from "@t3tools/client-runtime/state/scratch-project-title";
import { BookOpenTextIcon, ChevronDownIcon } from "lucide-react";
import {
  memo,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { flushSync } from "react-dom";
import { isTrailingDoubleClick } from "../Sidebar.logic";
import { Badge } from "../ui/badge";
import { MiddleTruncate } from "../ui/middle-truncate";
import { toastManager } from "../ui/toast";
import { useThreadActionMenu } from "~/hooks/useThreadActionMenu";
import { readLocalApi } from "~/localApi";
import { useProjects, useQuietThreadShellSelector } from "../../state/entities";
import { useProjectIconFallbacks } from "../../state/projects";
import { threadEnvironment } from "../../state/threads";
import { canShareWithGuestAtom } from "./guestShareAvailability";
import { shortcutLabelForCommand } from "../../keybindings";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { useAtomValue } from "@effect/atom-react";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { ProjectFavicon } from "../ProjectFavicon";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../WorkspaceBreadcrumb";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { useClientSettings } from "../../hooks/useSettings";
import { useBotsEnabled } from "../../agentProfiles/botPreferences";
import { useAgentProfilesList } from "../../agentProfiles/useAgentProfilesList";
import { botAppearance } from "@t3tools/client-runtime/state/bot-appearance";
import { isBotChatThreadId } from "@t3tools/client-runtime/state/bot-chats";
import { Popover, PopoverPopup, PopoverTrigger, PopoverTitle } from "../ui/popover";
import { BotStage } from "../../agentProfiles/BotStage";
import { BotCharacter } from "../../agentProfiles/BotCharacter";
import { useBotModelName } from "../../agentProfiles/BotModelField";
import { BotStudio } from "../../agentProfiles/BotStudio";
import { useComposerDraftStore } from "../../composerDraftStore";
import { GuestShareIndicator } from "./GuestShareControls";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

interface ChatHeaderProps {
  activeThreadEnvironmentId: EnvironmentId;
  activeThreadId: ThreadId;
  activeThreadTitle: string;
  activeThreadLinkOrigin?: string | null | undefined;
  isServerThread: boolean;
  activeProject: EnvironmentProject | null;
  threadCapabilities?: ThreadCapabilities | undefined;
  /** The Argos profile this thread runs as, fixed at launch. */
  bot?: AgentProfileIdentity | null | undefined;
  /** Where the thread came from: its parent, the thread it was forked from or that launched it. */
  originTitle: string | null;
  /** How it came from there, for the link's tooltip and accessible name. */
  originDescription: string | null;
  onOpenOrigin: () => void;
  rightPanelOpen: boolean;
  /** Omitted where the project is a plain label: a thread pop-out starts no threads. */
  onNewThreadInProject?: (() => void) | undefined;
  onOpenProjectSettings?: (() => void) | undefined;
  onFindInThread?: ((threadRef: ScopedThreadRef) => void) | undefined;
  onOpenKnowledge?: (() => void) | undefined;
}

function resolveRenameCommit(input: {
  readonly title: string;
  readonly originalTitle: string;
}): { action: "commit"; title: string } | { action: "reject-empty" } | { action: "noop" } {
  const trimmed = input.title.trim();
  if (trimmed.length === 0) return { action: "reject-empty" };
  if (trimmed === input.originalTitle) return { action: "noop" };
  return { action: "commit", title: trimmed };
}

export const ChatHeader = memo(function ChatHeader({
  activeThreadEnvironmentId,
  activeThreadId,
  activeThreadTitle: threadTitle,
  activeThreadLinkOrigin,
  isServerThread,
  activeProject,
  threadCapabilities,
  bot: threadBot,
  originTitle,
  originDescription,
  onOpenOrigin,
  rightPanelOpen,
  onNewThreadInProject,
  onOpenProjectSettings,
  onFindInThread,
  onOpenKnowledge,
}: ChatHeaderProps) {
  const gt = useGT();
  const m = useMessages();
  const projects = useProjects();
  const projectGroupingSettings = useClientSettings(selectProjectGroupingSettings);
  const activeProjectKind = resolveProjectKind(activeProject?.kind);
  const isRestrictedWorkspace =
    threadCapabilities !== undefined &&
    !threadCapabilities.filesystem &&
    !threadCapabilities.terminal;
  const iconFallbacks = useProjectIconFallbacks(activeProject, projectGroupingSettings);
  const [botsEnabled] = useBotsEnabled();
  const directDraft = botsEnabled && !isServerThread && isBotChatThreadId(activeThreadId);
  const draftProfile = useComposerDraftStore((store) => {
    if (!directDraft) return null;
    const id = store.getDraftIdByRef(scopeThreadRef(activeThreadEnvironmentId, activeThreadId));
    return id ? store.getComposerDraft(id)?.agentProfileId : null;
  });
  const bot = botsEnabled ? threadBot : null;
  const botProfiles = useAgentProfilesList(
    bot == null && !draftProfile ? null : activeThreadEnvironmentId,
  );
  const activeThreadTitle = directDraft
    ? (botProfiles.find((p) => p.id === draftProfile)?.name ?? gt`Direct chat`)
    : threadTitle;
  const botChildCount =
    bot == null
      ? 0
      : botProfiles.filter(
          (profile) => profile.parentProfileId === bot.profileId && profile.archivedAt == null,
        ).length;
  const activeBot = bot && botProfiles.find((profile) => profile.id === bot.profileId);
  const activeProjectName = activeProject
    ? (scratchProjectDefaultLabel(activeProject, m) ??
      (activeProjectKind === "personal"
        ? gt`Personal`
        : resolveProjectDisplayTitle(activeProject, projects, projectGroupingSettings)))
    : undefined;
  const activeProjectCwd = activeProject?.workspaceRoot ?? null;
  const interfaceFont = useClientSettings((settings) => settings.fontFamilySans);
  const breadcrumbContainerRef = useRef<HTMLDivElement>(null);
  const [collapseParentTitle, setCollapseParentTitle] = useState(false);
  const activeThreadRef = scopeThreadRef(activeThreadEnvironmentId, activeThreadId);
  const canOperateThread = useEnvironmentScope(
    activeThreadEnvironmentId,
    AuthOrchestrationOperateScope,
  );
  const canShareWithGuest = useAtomValue(canShareWithGuestAtom(activeThreadEnvironmentId));
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const updateThreadMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const [renaming, setRenaming] = useState<{
    threadId: ThreadId;
    environmentId: EnvironmentId;
    title: string;
  } | null>(null);
  if (
    renaming !== null &&
    (renaming.threadId !== activeThreadId ||
      renaming.environmentId !== activeThreadEnvironmentId ||
      !canOperateThread)
  ) {
    setRenaming(null);
  }
  const renamingTitle =
    canOperateThread &&
    renaming?.threadId === activeThreadId &&
    renaming.environmentId === activeThreadEnvironmentId
      ? renaming.title
      : null;
  const isRenamingTitle = renamingTitle !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the breadcrumb list DOM via ResizeObserver, a frame and font loads to collapse the parent title
  useEffect(() => {
    const list = breadcrumbContainerRef.current?.querySelector("ol");
    if (!list || originTitle === null) return;
    const measure = () => {
      const gap = Number.parseFloat(getComputedStyle(list).columnGap) || 0;
      const width = Array.from(list.children).reduce(
        (total, item) => {
          const label = item.querySelector('[data-slot="workspace-breadcrumb-text"]');
          const ellipsis = item.querySelector("[data-parent-breadcrumb-ellipsis]");
          return (
            total +
            (item.firstElementChild?.getBoundingClientRect().width ?? 0) +
            (label && getComputedStyle(label).maxWidth === "none"
              ? label.scrollWidth - label.clientWidth
              : 0) -
            (ellipsis?.getBoundingClientRect().width ?? 0)
          );
        },
        gap * (list.children.length - 1),
      );
      setCollapseParentTitle(width > list.clientWidth);
    };
    measure();
    const frame = requestAnimationFrame(measure);
    document.fonts.addEventListener("loadingdone", measure);
    const stopObserving = observeResize(list, measure);
    return () => {
      cancelAnimationFrame(frame);
      document.fonts.removeEventListener("loadingdone", measure);
      stopObserving();
    };
  }, [
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Title, font and rename changes resize the breadcrumb text without resizing the observed list.
    activeProjectName,
    activeThreadTitle,
    originTitle,
    interfaceFont,
    isRenamingTitle,
  ]);
  const renameCommittedRef = useRef(false);
  const titleButtonRef = useRef<HTMLButtonElement>(null);
  const startRename = () => {
    if (
      !isServerThread ||
      !readEnvironmentScope(activeThreadEnvironmentId, AuthOrchestrationOperateScope)
    )
      return;
    renameCommittedRef.current = false;
    setRenaming({
      environmentId: activeThreadEnvironmentId,
      threadId: activeThreadId,
      title: activeThreadTitle,
    });
  };
  const closeRename = () => {
    flushSync(() => setRenaming(null));
    titleButtonRef.current?.focus({ preventScroll: true });
  };
  const commitRename = (title: string) => {
    setRenaming(null);
    if (!readEnvironmentScope(activeThreadEnvironmentId, AuthOrchestrationOperateScope)) return;
    const resolution = resolveRenameCommit({
      title,
      originalTitle: renamingTitle ?? activeThreadTitle,
    });
    if (resolution.action === "reject-empty") {
      toastManager.add({ type: "warning", title: gt`Thread title cannot be empty` });
      return;
    }
    if (resolution.action === "noop") return;
    void updateThreadMetadata({
      environmentId: activeThreadEnvironmentId,
      input: { threadId: activeThreadId, title: resolution.title },
    }).then((result) => {
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add({
          type: "error",
          title: gt`Failed to rename thread`,
          description: thrownErrorMessage(error, m) ?? gt`An error occurred.`,
        });
      }
    });
  };
  const { openMenu, closeMenu } = useThreadActionMenu({
    threadRef: isServerThread ? activeThreadRef : null,
    projectCwd: activeProjectCwd,
    onStartRename: startRename,
    onFind: onFindInThread,
    canShareWithGuest,
    shortcutLabel: (command) => shortcutLabelForCommand(keybindings, command),
  });
  const openMenuFromTitle = (event: ReactMouseEvent<HTMLButtonElement>) => {
    if (isTrailingDoubleClick(event.detail)) return;
    const rect = event.currentTarget.getBoundingClientRect();
    openMenu({ x: rect.left, y: rect.bottom + 4 }, contextMenuSourceOf(event));
  };
  // A native menu takes the second click, so only the in-page menu lets a double-click reach here.
  const handleTitleDoubleClick = (event: ReactMouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if ((event.target as HTMLElement).closest("[data-thread-title-chevron]") !== null) return;
    closeMenu();
    startRename();
  };
  const handleHeaderContextMenu = (event: ReactMouseEvent) => {
    if (renamingTitle !== null) return;
    if (!isServerThread && onOpenProjectSettings === undefined) return;
    event.preventDefault();
    if (!isServerThread) {
      const api = readLocalApi();
      if (!api) return;
      void api.contextMenu
        .show(
          [{ id: "project-settings", label: gt`Project settings`, icon: "settings" }],
          { x: event.clientX, y: event.clientY },
          contextMenuSourceOf(event),
        )
        .then((action) => {
          if (action === "project-settings") onOpenProjectSettings?.();
        });
      return;
    }
    openMenu({ x: event.clientX, y: event.clientY }, contextMenuSourceOf(event));
  };
  const handleRenameKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter") {
      event.preventDefault();
      renameCommittedRef.current = true;
      commitRename(event.currentTarget.value);
      closeRename();
    } else if (event.key === "Escape") {
      event.preventDefault();
      renameCommittedRef.current = true;
      closeRename();
    }
  };
  const projectLabel = activeProject ? (
    <>
      <ProjectFavicon
        project={activeProject}
        fallbackProjects={iconFallbacks}
        className="size-3.5"
      />
      <MiddleTruncate
        data-slot="workspace-breadcrumb-text"
        value={activeProjectName ?? ""}
        showTitle={false}
        variant="cap-aligned"
      />
    </>
  ) : null;
  return (
    <div
      ref={breadcrumbContainerRef}
      className={cn(
        "flex min-w-0 flex-1 items-center gap-2 sm:gap-3",
        rightPanelOpen ? "pr-10" : "pr-24",
      )}
      onContextMenu={handleHeaderContextMenu}
    >
      <WorkspaceBreadcrumb
        ariaLabel={gt`Thread breadcrumb`}
        className="flex-1 overflow-clip [overflow-clip-margin:2px]"
      >
        {activeProject ? (
          <>
            <WorkspaceBreadcrumbItem className="shrink">
              {onNewThreadInProject === undefined ? (
                <SharedTooltipTrigger
                  render={
                    <span className="inline-flex min-w-0 max-w-full items-center gap-1.5 text-muted-foreground" />
                  }
                  label={activeProjectName}
                >
                  {projectLabel}
                </SharedTooltipTrigger>
              ) : (
                <SharedTooltipTrigger
                  render={
                    <button
                      type="button"
                      aria-label={gt`New thread in ${{ project: activeProjectName }}`}
                      onClick={onNewThreadInProject}
                      className="inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    />
                  }
                  label={
                    <>
                      <T>
                        New thread in <Var>{activeProjectName}</Var>
                      </T>
                    </>
                  }
                >
                  {projectLabel}
                </SharedTooltipTrigger>
              )}
            </WorkspaceBreadcrumbItem>
            <WorkspaceBreadcrumbSeparator>
              <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
            </WorkspaceBreadcrumbSeparator>
          </>
        ) : null}
        {originTitle !== null ? (
          <>
            <WorkspaceBreadcrumbItem>
              <SharedTooltipTrigger
                render={
                  <button
                    type="button"
                    aria-label={originDescription ?? originTitle}
                    onClick={onOpenOrigin}
                    className="inline-flex min-w-0 max-w-full cursor-pointer items-center rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  />
                }
                label={originDescription ?? originTitle}
              >
                <WorkspaceBreadcrumbText
                  aria-hidden
                  dir={textDirection(originTitle)}
                  className={collapseParentTitle ? "w-0" : undefined}
                >
                  {originTitle}
                </WorkspaceBreadcrumbText>
                {collapseParentTitle ? (
                  <span aria-hidden data-parent-breadcrumb-ellipsis>
                    ...
                  </span>
                ) : null}
              </SharedTooltipTrigger>
            </WorkspaceBreadcrumbItem>
            <WorkspaceBreadcrumbSeparator>
              <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
            </WorkspaceBreadcrumbSeparator>
          </>
        ) : null}
        <WorkspaceBreadcrumbItem current className="min-w-10 flex-1">
          {bot == null ? null : (
            <span
              data-bot-identity
              className="me-2 flex min-w-0 shrink items-center gap-1.5 text-foreground"
            >
              <BotCharacter
                size="sm"
                inline
                key={bot.profileId}
                name={bot.name}
                look={botAppearance(activeBot ?? { id: bot.profileId })}
              />
              <Popover>
                <PopoverTrigger className="min-w-0 cursor-pointer">
                  <span className="flex min-w-0 items-center gap-1 font-medium">
                    <span className="truncate">{bot.name}</span>
                    {isBotChatThreadId(activeThreadId) ? (
                      <Badge variant="secondary" size="sm">{gt`Direct chat`}</Badge>
                    ) : null}
                    <ChevronDownIcon className="size-3 shrink-0 text-muted-foreground" />
                  </span>
                </PopoverTrigger>
                <PopoverPopup align="start" width="md">
                  <div className="grid min-w-0 gap-2">
                    <BotStage
                      look={botAppearance(activeBot ?? { id: bot.profileId })}
                      name={bot.name}
                    />
                    <div className="flex min-w-0 items-center justify-between gap-2">
                      <PopoverTitle>
                        <span className="block truncate">{bot.name}</span>
                      </PopoverTitle>
                      {activeBot && (
                        <BotStudio
                          environmentId={activeThreadEnvironmentId}
                          profile={activeBot}
                          projectId={activeProject?.id ?? null}
                          trigger="edit"
                        />
                      )}
                    </div>
                    {activeBot?.description ? (
                      <p className="text-sm break-words text-muted-foreground">
                        {activeBot.description}
                      </p>
                    ) : null}
                    {activeBot && <BotChatModels threadRef={activeThreadRef} profile={activeBot} />}
                    <div className="flex flex-wrap gap-1.5">
                      {bot.depth > 0 && (
                        <Badge variant="outline" size="sm">
                          {gt`Depth ${{ number: bot.depth }}`}
                        </Badge>
                      )}
                      <span className="inline-flex">
                        <Badge variant="outline" size="sm">
                          {bot.toolAccess === undefined
                            ? gt`All tools`
                            : gt`${plural(
                                { count: bot.toolAccess.tools.length },
                                {
                                  one: part`${{ count: bot.toolAccess.tools.length }} tool`,
                                  other: part`${{ count: bot.toolAccess.tools.length }} tools`,
                                },
                              )}`}
                        </Badge>
                      </span>
                      {botChildCount > 0 && (
                        <span className="inline-flex">
                          <Badge variant="outline" size="sm">
                            {gt`${plural(
                              { count: botChildCount },
                              {
                                one: part`${{ count: botChildCount }} child`,
                                other: part`${{ count: botChildCount }} children`,
                              },
                            )}`}
                          </Badge>
                        </span>
                      )}
                    </div>
                  </div>
                </PopoverPopup>
              </Popover>
            </span>
          )}
          {renamingTitle !== null ? (
            <input
              autoFocus
              dir="auto"
              aria-label={gt`Thread title`}
              className="min-w-0 flex-1 rounded-sm bg-transparent text-sm font-medium text-foreground outline-none ring-1 ring-inset ring-ring/50 focus:ring-ring"
              defaultValue={renamingTitle}
              onBlur={(event) => {
                if (renameCommittedRef.current) return;
                if (
                  event.relatedTarget instanceof HTMLElement &&
                  event.relatedTarget.closest("button")
                ) {
                  setRenaming(null);
                  return;
                }
                commitRename(event.currentTarget.value);
              }}
              onFocus={(event) => event.currentTarget.select()}
              onKeyDown={handleRenameKeyDown}
            />
          ) : isServerThread ? (
            <SharedTooltipTrigger
              render={
                <button
                  ref={titleButtonRef}
                  type="button"
                  aria-label={gt`Thread actions for ${{ title: activeThreadTitle }}`}
                  aria-haspopup="menu"
                  onClick={openMenuFromTitle}
                  onDoubleClick={canOperateThread ? handleTitleDoubleClick : undefined}
                  className="group/thread-title inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1 rounded-sm text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                />
              }
              label={<div dir={textDirection(activeThreadTitle)}>{activeThreadTitle}</div>}
            >
              <h2 className="min-w-0" dir={textDirection(activeThreadTitle)}>
                <WorkspaceBreadcrumbText>{activeThreadTitle}</WorkspaceBreadcrumbText>
              </h2>
              <ChevronDownIcon
                aria-hidden
                data-thread-title-chevron
                className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover/thread-title:opacity-100 group-focus-visible/thread-title:opacity-100"
              />
            </SharedTooltipTrigger>
          ) : (
            <SharedTooltipTrigger
              render={
                <h2
                  aria-label={activeThreadTitle}
                  className="min-w-0 flex-1"
                  dir={textDirection(activeThreadTitle)}
                />
              }
              label={<div dir={textDirection(activeThreadTitle)}>{activeThreadTitle}</div>}
            >
              {directDraft && draftProfile ? (
                <span className="flex min-w-0 items-center gap-2">
                  <WorkspaceBreadcrumbText>{activeThreadTitle}</WorkspaceBreadcrumbText>
                  <Badge variant="secondary" size="sm">{gt`Direct chat`}</Badge>
                </span>
              ) : (
                <WorkspaceBreadcrumbText>{activeThreadTitle}</WorkspaceBreadcrumbText>
              )}
            </SharedTooltipTrigger>
          )}
          {renamingTitle === null && isRestrictedWorkspace ? (
            <SharedTooltipTrigger
              render={
                <Badge
                  variant="outline"
                  size="sm"
                  data-workspace-capability-badge={activeProjectKind}
                />
              }
              label={gt`Conversation and attachments enabled. Filesystem, terminal, Git, and computer use are disabled in this workspace.`}
            >
              {activeProjectKind === "personal" ? gt`Personal` : gt`Conversation only`}
            </SharedTooltipTrigger>
          ) : null}
          {renamingTitle === null && activeThreadLinkOrigin ? (
            <SharedTooltipTrigger
              render={<Badge variant="info" size="sm" />}
              label={
                <>
                  <T>
                    Started by an agent on <Var>{activeThreadLinkOrigin}</Var> through a linked
                    environment.
                  </T>
                </>
              }
            >
              <T>
                From <Var>{activeThreadLinkOrigin}</Var>
              </T>
            </SharedTooltipTrigger>
          ) : null}
        </WorkspaceBreadcrumbItem>
      </WorkspaceBreadcrumb>
      {onOpenKnowledge !== undefined ? (
        <SharedTooltipTrigger
          render={
            <button
              type="button"
              aria-label={gt`Knowledge search`}
              onClick={onOpenKnowledge}
              className="inline-flex shrink-0 cursor-pointer items-center rounded-sm p-1 text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:outline-hidden"
            />
          }
          label={gt`Knowledge search`}
        >
          <BookOpenTextIcon aria-hidden="true" className="size-4" />
        </SharedTooltipTrigger>
      ) : null}
      {isServerThread ? <GuestShareIndicator threadRef={activeThreadRef} /> : null}
    </div>
  );
});

function BotChatModels({
  threadRef,
  profile,
}: {
  threadRef: ScopedThreadRef;
  profile: AgentProfileSummary;
}) {
  const current = useQuietThreadShellSelector(threadRef, (shell) => shell?.modelSelection);
  const display = useBotModelName(threadRef.environmentId);
  const preference = profile.modelPreference;
  if (!current) return null;
  return (
    <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1 border-y py-2 text-xs">
      {(!preference || !sameModelSelection(current, preference)) && (
        <>
          <dt className="text-muted-foreground">
            <T>This chat</T>
          </dt>
          <dd className="text-end wrap-anywhere">{display(current, true)}</dd>
        </>
      )}
      <dt className="text-muted-foreground">
        <T>Bot model</T>
      </dt>
      <dd className="text-end wrap-anywhere">
        {preference ? display(preference, true) : <T>Automatic</T>}
      </dd>
    </dl>
  );
}
