import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  agentProfileSummariesOf,
  botOrganizationOf,
} from "@t3tools/client-runtime/state/agent-profiles";
import { botChatIndex } from "@t3tools/client-runtime/state/bot-chats";
import {
  botActivity,
  sidebarBots,
  filterSidebarBotsForProjects,
  botRole,
  moveBots,
  teamView,
} from "@t3tools/client-runtime/state/bot-conversations";
import { botAppearance, botTint } from "@t3tools/client-runtime/state/bot-appearance";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  BOT_ORGANIZATION_MAX_GROUPS,
  type AgentProfileSummary,
  type BotGroup,
  type BotOrganization,
} from "@t3tools/contracts/agentProfile";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import {
  ArrowRightLeftIcon,
  BoxesIcon,
  ChevronRightIcon,
  CornerDownRightIcon,
  LayersIcon,
  NetworkIcon,
  PencilIcon,
  StarIcon,
  PlusIcon,
  UserPlusIcon,
  UsersIcon,
  Undo2Icon,
  XIcon,
} from "lucide-react";
import { useContext, useState, type DragEvent } from "react";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { agentProfileAtoms } from "../state/agentProfiles";
import { useProjects, useQuietThreadShells } from "../state/entities";
import { cn } from "../lib/utils";
import { create } from "zustand";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { useOpenBotChat } from "../hooks/useOpenBotChat";
import { openCreateBot } from "./CreateBotDialog";
import { BotAvatar } from "./BotAvatar";
import { useCanCreateBot } from "./BotStudio";
import { GroupEditor, MoveEditor, TeamSelect } from "./TeamEditor";

interface DirectoryProps {
  environmentId: EnvironmentId;
  projectIds?: ReadonlySet<ProjectId> | undefined;
  defaultProjectId: ProjectId | null;
  onOpenBot?: (bot: AgentProfileSummary, projectId: ProjectId) => void;
  onNewBot?: () => void;
}

const useDirectory = create<{ request: DirectoryProps | null }>(() => ({ request: null }));
export function openTeams(request: DirectoryProps) {
  useDirectory.setState({ request });
}
function closeTeams() {
  useDirectory.setState({ request: null });
}

export function TeamsHost() {
  const request = useDirectory((s) => s.request);
  return request ? <BotDirectory key={request.environmentId} {...request} /> : null;
}

type Editor = (
  | { kind: "structure"; group: BotGroup | null; parentId: string | null }
  | { kind: "move"; groupId: string | null; tierId: string | null; bot: AgentProfileSummary | null }
) & { organization: BotOrganization };

function BotDirectory(props: DirectoryProps) {
  const gt = useGT();
  const { environmentId } = props;
  const live = useAtomValue(agentProfileAtoms.profiles(environmentId));
  const bots = sidebarBots(
    filterSidebarBotsForProjects(agentProfileSummariesOf(live), props.projectIds),
  );
  const openBotChat = useOpenBotChat();
  const registry = useContext(RegistryContext);
  const organization = botOrganizationOf(live);
  const allowed = useAtomValue(agentProfileAtoms.organize.permissionAtom(environmentId));
  const canCreate = useCanCreateBot(environmentId);
  const editable = allowed && organization !== undefined;
  const [active, setActive] = useState<string | null>(null);
  const [folded, fold] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(24);
  const [editor, edit] = useState<Editor | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [undo, setUndo] = useState<{ revision: number; previous: BotOrganization } | null>(null);
  const [busy, setBusy] = useState(false);
  const [chat, setChat] = useState<AgentProfileSummary | null>(null);
  const [drag, setDrag] = useState<AgentProfileSummary | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const groups = organization?.groups ?? [];
  const chatFor = botChatIndex(useQuietThreadShells(), environmentId);
  const {
    membership,
    tree,
    counts,
    totals,
    current,
    group,
    search,
    scope,
    tiered,
    buckets,
    count,
  } = teamView(groups, bots, active, query);
  const title = group?.name ?? (scope === "" ? gt`Ungrouped` : gt`All bots`);
  const projects = useProjects().filter(
    (p) =>
      p.environmentId === environmentId &&
      p.archivedAt == null &&
      p.kind !== "personal" &&
      (!props.projectIds || props.projectIds.has(p.id)),
  );
  const projectNames = new Map(projects.map((p) => [p.id, p.title]));
  const projectOptions = (bot: AgentProfileSummary) =>
    bot.projectIds.length
      ? bot.projectIds.filter((id) => projectNames.has(id))
      : props.defaultProjectId
        ? [props.defaultProjectId]
        : [];
  const enter = (next: string | null) => {
    setActive(next);
    if (folded.size) {
      const expanded = new Set(folded);
      const byId = new Map(groups.map((g) => [g.id, g]));
      let parent = next === null ? null : byId.get(next)?.parentId;
      while (parent) {
        expanded.delete(parent);
        parent = byId.get(parent)?.parentId;
      }
      fold(expanded);
    }
    setQuery("");
    setLimit(24);
  };
  const closeEditor = () => {
    edit(null);
    setError(null);
  };
  const base =
    editor?.kind === "structure" && !editor.group
      ? organization
      : (editor?.organization ?? organization);
  const save = async (groups: readonly BotGroup[], next?: string | null, reverting = false) => {
    if (!base || busy) return;
    setBusy(true);
    const result = await runAtomCommand(
      registry,
      agentProfileAtoms.organize,
      { environmentId, input: { revision: base.revision, groups } },
      { reportFailure: false, reportDefect: false },
    );
    setBusy(false);
    if (result._tag !== "Success") {
      setError(thrownErrorMessage(squashAtomCommandFailure(result)));
      return;
    }
    closeEditor();
    setUndo(reverting ? null : { revision: result.value.revision, previous: base });
    if (editor?.kind === "structure" && next !== undefined && next !== scope) enter(next);
  };
  const openChat = (bot: AgentProfileSummary, id: ProjectId) => {
    closeTeams();
    if (props.onOpenBot) props.onOpenBot(bot, id);
    else void openBotChat(bot, scopeProjectRef(environmentId, id));
  };
  const dropZone = (groupId: string | null, tierId?: string | null) => {
    const from = drag ? membership.get(drag.id) : undefined;
    if (
      !drag ||
      ((from?.group.id ?? null) === groupId &&
        (tierId === undefined || (from?.tier?.id ?? null) === tierId))
    )
      return {};
    const key = JSON.stringify([groupId, tierId]);
    return {
      "data-over": drag && hover === key ? "true" : undefined,
      onDragOver: (e: DragEvent) => {
        if (!drag || busy) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        setHover(key);
      },
      onDragLeave: (e: DragEvent) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHover(null);
      },
      onDrop: (e: DragEvent) => {
        if (!drag || busy) return;
        e.preventDefault();
        void save(moveBots(groups, [drag.id], groupId, tierId));
        setDrag(null);
        setHover(null);
      },
    };
  };
  const hidden = new Set<string>();
  const parents = new Set(groups.map((g) => g.parentId));
  for (const { group: g } of tree) {
    if (g.parentId && (folded.has(g.parentId) || hidden.has(g.parentId))) hidden.add(g.id);
  }
  const options = [
    { id: "", name: gt`All bots` },
    { id: "-", name: gt`Ungrouped` },
    ...tree.map(({ group: g, path }) => ({ id: "g" + g.id, name: path })),
  ];
  const newGroup =
    editable && groups.length < BOT_ORGANIZATION_MAX_GROUPS ? (
      <Button
        variant="outline"
        size="sm"
        onClick={() =>
          edit({ kind: "structure", group: null, parentId: group?.id ?? null, organization })
        }
      >
        <PlusIcon />
        {gt`New group`}
      </Button>
    ) : null;
  const sections =
    group && tiered
      ? [
          ...group.tiers.map((tier, index) => ({ id: tier.id, name: tier.name, index })),
          { id: null, name: gt`No tier`, index: -1 },
        ]
      : [{ id: null, name: "", index: -1 }];
  const addBots = (tierId: string | null) => {
    if (group && organization)
      edit({ kind: "move", organization, bot: null, groupId: group.id, tierId });
  };
  const conflict = !busy && editor && organization?.revision !== base?.revision;
  const common = editor && {
    organization: base ?? editor.organization,
    busy: busy || !!conflict,
    error: conflict ? gt`Teams changed on another device. Close and reopen this editor.` : error,
    close: closeEditor,
    save,
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) closeTeams();
      }}
    >
      <DialogPopup className="h-[min(80dvh,46rem)] max-w-[65rem] overflow-hidden max-sm:h-full">
        <div className="flex flex-wrap items-center gap-3 border-b py-3 ps-5 pe-12 max-sm:gap-2">
          <div className="flex items-center gap-2 sm:w-48 max-sm:me-auto">
            <NetworkIcon className="size-5 text-primary" />
            <DialogTitle>{gt`Teams`}</DialogTitle>
          </div>
          <div className="relative min-w-36 flex-1 max-sm:order-last max-sm:min-w-full">
            <Input
              type="search"
              placeholder={gt`Search bots and teams`}
              aria-label={gt`Search bots and teams`}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setLimit(24);
              }}
            />
            {query ? (
              <div className="absolute inset-y-0 end-1 flex items-center">
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt`Clear`}
                  onClick={() => setQuery("")}
                >
                  <XIcon />
                </Button>
              </div>
            ) : null}
          </div>
          {undo && undo.revision === organization?.revision && editable ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => void save(undo.previous.groups, undefined, true)}
            >
              <Undo2Icon />
              {gt`Undo`}
            </Button>
          ) : null}
          {!tree.length ? newGroup : null}
          {canCreate ? (
            <Button
              size="sm"
              onClick={() => {
                closeTeams();
                if (props.onNewBot) props.onNewBot();
                else openCreateBot({ environmentId });
              }}
            >
              <PlusIcon />
              {gt`New bot`}
            </Button>
          ) : null}
        </div>
        <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
          {tree.length ? (
            <>
              <nav
                aria-label={gt`Groups`}
                className="hidden w-56 shrink-0 flex-col gap-1 overflow-auto border-e bg-sidebar/50 px-3 py-4 sm:flex"
              >
                {options.map((item, i) => {
                  const row = tree[i - 2];
                  const id = row?.group.id ?? (i === 0 ? null : "");
                  if (id && hidden.has(id)) return null;
                  const Icon =
                    i === 0
                      ? UsersIcon
                      : i === 1
                        ? BoxesIcon
                        : row?.depth
                          ? CornerDownRightIcon
                          : LayersIcon;
                  return (
                    <div
                      key={item.id}
                      className={cn("flex items-center gap-0.5", i === 2 && "mt-3")}
                    >
                      <button
                        type="button"
                        {...(id !== null ? dropZone(id || null) : {})}
                        aria-current={!search && scope === id}
                        className={cn(
                          "flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2.5 py-2 text-sm text-muted-foreground hover:bg-accent aria-current:bg-primary/10 aria-current:font-medium aria-current:text-primary data-over:ring-2 data-over:ring-primary",
                        )}
                        style={
                          row?.depth
                            ? { paddingInlineStart: 10 + Math.min(5, row.depth) * 14 }
                            : undefined
                        }
                        onClick={() => enter(id)}
                      >
                        <Icon className="size-4 shrink-0" />
                        <span className="truncate">{row?.group.name ?? item.name}</span>
                        <span className="ms-auto text-xs tabular-nums">
                          {drag && !!row?.group.tiers.length && hover === JSON.stringify([id, null])
                            ? gt`No tier`
                            : id === null
                              ? bots.length
                              : ((folded.has(id) ? totals : counts).get(id || null) ?? 0)}
                        </span>
                      </button>
                      {id && parents.has(id) ? (
                        <Button
                          variant="ghost-muted"
                          size="icon-xs"
                          aria-expanded={!folded.has(id)}
                          aria-label={item.name}
                          onClick={() => {
                            const next = new Set(folded);
                            if (!next.delete(id)) next.add(id);
                            fold(next);
                          }}
                        >
                          <ChevronRightIcon className={cn(!folded.has(id) && "rotate-90")} />
                        </Button>
                      ) : null}
                    </div>
                  );
                })}
                <div className="sticky -bottom-4 mt-3 border-t bg-sidebar py-3">{newGroup}</div>
              </nav>
              <div className="flex items-center gap-2 border-b p-3 sm:hidden [&_[data-slot=select-value]]:truncate">
                <TeamSelect
                  label={gt`Groups`}
                  options={options}
                  value={scope === null ? "" : scope === "" ? "-" : "g" + scope}
                  change={(v) => enter(v === "-" ? "" : v ? v.slice(1) : null)}
                />
                {newGroup}
              </div>
            </>
          ) : null}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div className="flex flex-wrap items-center gap-2 px-5 pt-5 pb-4 max-sm:px-3">
              <div className="min-w-0 flex-1 max-sm:min-w-full">
                {current?.depth && !search ? (
                  <div className="truncate text-xs text-muted-foreground">
                    {current.path.slice(0, -current.group.name.length - 3)}
                  </div>
                ) : null}
                <h2 className="flex items-center gap-2 font-semibold text-lg">
                  <span className="truncate">{search ? gt`Search results` : title}</span>
                  <span className="text-sm font-normal text-muted-foreground">{count}</span>
                </h2>
              </div>
              {group && editable && !search ? (
                <>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      edit({ kind: "structure", organization, group, parentId: group.parentId })
                    }
                  >
                    <PencilIcon />
                    {gt`Edit group`}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => addBots(null)}>
                    <UserPlusIcon />
                    {gt`Add bots`}
                  </Button>
                </>
              ) : editable && tree.length && count && !search ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    edit({
                      kind: "move",
                      organization,
                      bot: null,
                      groupId: scope === "" ? tree[0]!.group.id : null,
                      tierId: null,
                    })
                  }
                >
                  <ArrowRightLeftIcon />
                  {gt`Move`}
                </Button>
              ) : null}
            </div>
            {error && !editor ? (
              <p role="alert" className="px-5 text-sm text-destructive">
                {error}
              </p>
            ) : null}
            <div
              key={JSON.stringify([scope, search])}
              className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 pb-5"
            >
              {group && !search ? (
                <div className="flex flex-wrap gap-1 empty:hidden">
                  {tree
                    .filter((r) => r.group.parentId === group.id)
                    .map((r) => (
                      <Button
                        key={r.group.id}
                        variant="outline"
                        size="compact"
                        onClick={() => enter(r.group.id)}
                      >
                        <span className="max-w-40 truncate">{r.group.name}</span>
                        {totals.get(r.group.id) ?? 0}
                        <ChevronRightIcon />
                      </Button>
                    ))}
                </div>
              ) : null}
              {sections.map((section) => {
                const list = buckets.get(section.id) ?? [];
                if (
                  !list.length &&
                  !drag &&
                  ((tiered && section.id === null) ||
                    (!tiered &&
                      !search &&
                      group &&
                      tree.some((r) => r.group.parentId === group.id)))
                )
                  return null;
                return (
                  <section
                    key={section.id ?? ""}
                    {...(tiered && group ? dropZone(group.id, section.id) : {})}
                    className="rounded-xl data-over:bg-primary/5 data-over:ring-2 data-over:ring-primary"
                  >
                    {tiered ? (
                      <div className="mb-2 flex items-center gap-2 text-sm">
                        {section.index !== -1 ? (
                          <span className="grid size-5 shrink-0 place-items-center rounded-md bg-primary/10 text-xs text-primary tabular-nums">
                            {section.index + 1}
                          </span>
                        ) : null}
                        <h3 className="truncate font-medium">{section.name}</h3>
                        <span className="text-xs text-muted-foreground">{list.length}</span>
                        <div className="h-px flex-1 bg-border" />
                        {editable && list.length ? (
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            aria-label={gt`Add bots` + " · " + section.name}
                            title={gt`Add bots`}
                            onClick={() => addBots(section.id)}
                          >
                            <PlusIcon />
                          </Button>
                        ) : null}
                      </div>
                    ) : null}
                    <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,13.5rem),1fr))] gap-3">
                      {list.slice(0, limit).map((bot) => {
                        const place = membership.get(bot.id);
                        const { role, about } = botRole(bot.description);
                        const ids = projectOptions(bot);
                        const label = scope === null || search ? place?.path : null;
                        const activity = ids.map((id) => botActivity(chatFor(bot.id, id)));
                        const tint = botTint(botAppearance(bot).color);
                        return (
                          <div
                            key={bot.id}
                            className="group relative flex min-w-0 rounded-xl border border-border/80 bg-card/60 hover:border-primary/50 hover:bg-accent/40 focus-within:border-primary/60"
                            style={{
                              backgroundImage:
                                "radial-gradient(ellipse at 5% 0%, " +
                                tint +
                                "1f, transparent 70%)",
                            }}
                            draggable={editable && !busy}
                            onDragStart={(e) => {
                              e.dataTransfer.setData("application/x-praxis-bot", bot.id);
                              e.dataTransfer.effectAllowed = "move";
                              setDrag(bot);
                            }}
                            onDragEnd={() => {
                              setDrag(null);
                              setHover(null);
                            }}
                          >
                            <button
                              type="button"
                              className="flex min-w-0 flex-1 flex-col items-start gap-2 rounded-xl p-3.5 text-start"
                              disabled={!ids.length}
                              onClick={() =>
                                ids.length === 1 ? openChat(bot, ids[0]!) : setChat(bot)
                              }
                            >
                              <span className="flex w-full min-w-0 items-center gap-2.5 pe-6">
                                <BotAvatar
                                  profile={bot}
                                  size="xl"
                                  className="size-11"
                                  activity={
                                    activity.includes("needs")
                                      ? "needs"
                                      : activity.includes("working")
                                        ? "working"
                                        : "idle"
                                  }
                                />
                                <span className="min-w-0">
                                  <span className="block truncate text-sm font-semibold">
                                    {bot.name}{" "}
                                    {bot.orchestration === "preferred" ? (
                                      <StarIcon
                                        aria-label={gt`Prefers orchestration`}
                                        className="inline size-3 fill-current"
                                      />
                                    ) : null}
                                  </span>
                                  <span className="block truncate text-xs text-muted-foreground">
                                    {role ?? gt`Direct chat`}
                                  </span>
                                </span>
                              </span>
                              {about ? (
                                <span className="line-clamp-2 text-xs leading-relaxed text-muted-foreground wrap-anywhere">
                                  {about}
                                </span>
                              ) : null}
                              {label || ids.length ? (
                                <span className="mt-auto flex w-full items-center gap-1 pt-1 text-2xs text-muted-foreground">
                                  {label ? <span className="truncate">{label}</span> : null}
                                  {label && ids.length ? " · " : null}
                                  <span className={cn("truncate", label && "max-w-1/2 shrink-0")}>
                                    {ids.map((id) => projectNames.get(id)).join(", ")}
                                  </span>
                                </span>
                              ) : null}
                            </button>
                            {editable ? (
                              <div className="absolute end-1.5 top-1.5">
                                <Button
                                  variant="ghost-muted"
                                  size="icon-xs"
                                  disabled={busy}
                                  title={gt`Move`}
                                  aria-label={gt`Move ${{ name: bot.name }} to team`}
                                  onClick={() =>
                                    edit({
                                      kind: "move",
                                      organization,
                                      bot,
                                      groupId: place?.group.id ?? null,
                                      tierId: place?.tier?.id ?? null,
                                    })
                                  }
                                >
                                  <ArrowRightLeftIcon />
                                </Button>
                              </div>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                    {!list.length ? (
                      group && !search && editable && bots.length ? (
                        <button
                          type="button"
                          onClick={() => addBots(section.id)}
                          className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed p-5 text-sm text-muted-foreground hover:border-primary/50 hover:bg-accent"
                        >
                          <UserPlusIcon className="size-4" />
                          {gt`Add bots`} · {section.name || group.name}
                        </button>
                      ) : (
                        <div className="rounded-xl border border-dashed p-4 text-center text-sm text-muted-foreground">{gt`No bots`}</div>
                      )
                    ) : null}
                    {list.length > limit ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setLimit(limit + 24)}
                      >{gt`Show more`}</Button>
                    ) : null}
                  </section>
                );
              })}
            </div>
          </div>
        </div>
        {editor && common ? (
          <Dialog
            open
            onOpenChange={(v) => {
              if (!v && !busy) closeEditor();
            }}
          >
            <DialogPopup>
              {editor.kind === "structure" ? (
                <GroupEditor {...common} group={editor.group} parentId={editor.parentId} />
              ) : (
                <MoveEditor
                  {...common}
                  bots={scope === "" && !editor.bot ? (buckets.get(null) ?? []) : bots}
                  bot={editor.bot}
                  groupId={editor.groupId}
                  tierId={editor.tierId}
                />
              )}
            </DialogPopup>
          </Dialog>
        ) : null}
        {chat ? (
          <Dialog
            open
            onOpenChange={(v) => {
              if (!v) setChat(null);
            }}
          >
            <DialogPopup>
              <DialogHeader>
                <DialogTitle>{gt`Message ${{ name: chat.name }}`}</DialogTitle>
              </DialogHeader>
              <DialogPanel>
                {projectOptions(chat).map((id) => (
                  <Button key={id} variant="outline" onClick={() => openChat(chat, id)}>
                    {projectNames.get(id)}
                  </Button>
                ))}
              </DialogPanel>
            </DialogPopup>
          </Dialog>
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}
