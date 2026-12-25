import { useState } from "react";
import { useGT } from "gt-react";
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, XIcon, Trash2Icon } from "lucide-react";
import {
  BOT_GROUP_NAME_MAX_LENGTH,
  BOT_GROUP_MAX_TIERS,
  type AgentProfileSummary,
  type AgentProfileId,
  type BotGroup,
  type BotOrganization,
} from "@t3tools/contracts/agentProfile";
import {
  moveBots,
  removeGroup,
  saveGroup,
  groupDraft,
  removeTier,
  reorderTier,
  parentChoices,
  teamRoster,
} from "@t3tools/client-runtime/state/bot-conversations";
import { randomUUID } from "../lib/utils";
import { Button } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import { Input } from "../components/ui/input";
import { DialogHeader, DialogTitle, DialogFooter, DialogPanel } from "../components/ui/dialog";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { BotAvatar } from "./BotAvatar";

export function TeamSelect(props: {
  label: string;
  value: string;
  options: readonly { id: string; name: string }[];
  change: (id: string) => void;
}) {
  return (
    <Select
      value={props.value}
      onValueChange={(v) => {
        if (v !== null) props.change(v);
      }}
    >
      <SelectTrigger aria-label={props.label}>
        <SelectValue>
          <span className="block truncate">
            {props.options.find((o) => o.id === props.value)?.name}
          </span>
        </SelectValue>
      </SelectTrigger>
      <SelectPopup align="start" alignItemWithTrigger={false}>
        {props.options.map((o) => (
          <SelectItem key={o.id} value={o.id}>
            {o.name}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

type EditorProps = {
  organization: BotOrganization;
  busy: boolean;
  error: string | null;
  close: () => void;
  save: (groups: readonly BotGroup[], next: string | null) => void;
};

export function GroupEditor(
  props: EditorProps & { group: BotGroup | null; parentId: string | null },
) {
  const gt = useGT();
  const [draft, set] = useState<BotGroup>(
    () =>
      props.group ?? {
        id: randomUUID(),
        name: "",
        parentId: props.parentId,
        botIds: [],
        tiers: [],
      },
  );
  const [deleting, setDeleting] = useState(false);
  const { groups } = props.organization;
  const { group, valid, conflict } = groupDraft(groups, draft);
  const tiers = group.tiers;
  const title = deleting ? gt`Delete group` : props.group ? gt`Edit group` : gt`New group`;
  return (
    <form
      className="flex min-h-0 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        if (props.busy) return;
        if (deleting) props.save(removeGroup(groups, draft.id), props.group?.parentId ?? null);
        else if (valid) props.save(saveGroup(groups, group), draft.id);
      }}
    >
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
      </DialogHeader>
      <DialogPanel>
        {deleting ? (
          <div className="space-y-2 text-sm">
            <p className="font-medium wrap-anywhere">{props.group?.name}</p>
            <p>{gt`Bots in this group become ungrouped. Subgroups move up one level.`}</p>
          </div>
        ) : (
          <>
            <label className="grid gap-1.5 text-sm">
              {gt`Group name`}
              <Input
                autoFocus
                value={draft.name}
                maxLength={BOT_GROUP_NAME_MAX_LENGTH}
                onChange={(e) => set({ ...draft, name: e.target.value })}
              />
            </label>
            <div className="grid gap-1.5 text-sm">
              {gt`Parent group`}
              <TeamSelect
                label={gt`Parent group`}
                value={draft.parentId ?? ""}
                change={(id) => set({ ...draft, parentId: id || null })}
                options={[
                  { id: "", name: gt`Top level` },
                  ...parentChoices(groups, draft.id).map(({ group, path }) => ({
                    id: group.id,
                    name: path,
                  })),
                ]}
              />
            </div>
            <div className="flex items-center justify-between border-t pt-4 text-sm font-medium">
              {gt`Tiers`}
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={tiers.length >= BOT_GROUP_MAX_TIERS}
                onClick={() =>
                  set({
                    ...draft,
                    tiers: [...draft.tiers, { id: randomUUID(), name: "", botIds: [] }],
                  })
                }
              >
                <PlusIcon />
                {gt`Add tier`}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">{gt`Order tiers from highest to lowest. Leave the list empty for a flat group.`}</p>
            {draft.tiers.map((tier, i) => (
              <div key={tier.id} className="flex items-center gap-1">
                <span className="w-6 shrink-0 text-xs text-muted-foreground tabular-nums">
                  {i + 1}
                </span>
                <Input
                  aria-label={gt`Tier name`}
                  maxLength={BOT_GROUP_NAME_MAX_LENGTH}
                  value={tier.name}
                  onChange={(e) =>
                    set({
                      ...draft,
                      tiers: draft.tiers.map((t) =>
                        t === tier ? { ...t, name: e.target.value } : t,
                      ),
                    })
                  }
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={gt`Move up`}
                  disabled={i === 0}
                  onClick={() => set(reorderTier(draft, tier.id, -1))}
                >
                  <ArrowUpIcon />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={gt`Move down`}
                  disabled={i === tiers.length - 1}
                  onClick={() => set(reorderTier(draft, tier.id, 1))}
                >
                  <ArrowDownIcon />
                </Button>
                <Button
                  type="button"
                  variant="ghost-destructive"
                  size="icon-sm"
                  aria-label={gt`Remove tier`}
                  onClick={() => set(removeTier(draft, tier.id))}
                >
                  <XIcon />
                </Button>
              </div>
            ))}
            {draft.botIds.length > (props.group?.botIds.length ?? 0) ? (
              <p className="text-xs">{gt`Bots from removed tiers stay in the group without a tier.`}</p>
            ) : null}
            {conflict ? (
              <p
                role="alert"
                className="text-sm text-destructive"
              >{gt`Names at the same level must be unique.`}</p>
            ) : null}
          </>
        )}
        {props.error ? (
          <p role="alert" className="text-sm text-destructive">
            {props.error}
          </p>
        ) : null}
      </DialogPanel>
      <DialogFooter>
        {props.group && !deleting ? (
          <div className="me-auto">
            <Button
              type="button"
              variant="ghost-destructive"
              disabled={props.busy}
              onClick={() => setDeleting(true)}
            >
              <Trash2Icon />
              {gt`Delete group`}
            </Button>
          </div>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          disabled={props.busy}
          onClick={() => (deleting ? setDeleting(false) : props.close())}
        >{gt`Cancel`}</Button>
        <Button
          type="submit"
          variant={deleting ? "destructive" : "default"}
          disabled={props.busy || (!valid && !deleting)}
        >
          {deleting ? gt`Delete` : gt`Save`}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function MoveEditor(
  props: EditorProps & {
    bots: readonly AgentProfileSummary[];
    bot: AgentProfileSummary | null;
    groupId: string | null;
    tierId: string | null;
  },
) {
  const gt = useGT();
  const { groups } = props.organization;
  const { tree, membership } = teamRoster(groups, props.bots);
  const [groupId, setGroup] = useState(props.groupId);
  const [tierId, setTier] = useState(props.tierId);
  const [ids, select] = useState<AgentProfileId[]>(props.bot ? [props.bot.id] : []);
  const [search, setSearch] = useState("");
  const group = groups.find((g) => g.id === groupId);
  const query = search.trim().toLowerCase();
  const selected = new Set(ids);
  const alreadyThere = (id: AgentProfileId) => {
    const place = membership.get(id);
    return (place?.group.id ?? null) === groupId && (place?.tier?.id ?? null) === tierId;
  };
  const moving = ids.filter((id) => !alreadyThere(id));
  const matches = props.bot
    ? []
    : props.bots.filter(
        (b) =>
          !query ||
          [b.name, b.description, membership.get(b.id)?.path].some((value) =>
            value?.toLowerCase().includes(query),
          ),
      );
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {props.bot ? gt`Move ${{ name: props.bot.name }} to team` : gt`Add bots`}
        </DialogTitle>
      </DialogHeader>
      <DialogPanel>
        <div className="grid gap-2">
          <TeamSelect
            label={gt`Group`}
            value={groupId ?? ""}
            change={(id) => {
              setGroup(id || null);
              setTier(null);
            }}
            options={[
              { id: "", name: gt`Ungrouped` },
              ...tree.map(({ group: g, path }) => ({ id: g.id, name: path })),
            ]}
          />
          {group?.tiers.length ? (
            <TeamSelect
              label={gt`Tier`}
              value={tierId ?? ""}
              change={(id) => {
                setTier(id || null);
              }}
              options={[{ id: "", name: gt`No tier` }, ...group.tiers]}
            />
          ) : null}
        </div>
        {props.bot ? null : (
          <>
            <Input
              type="search"
              aria-label={gt`Search bots`}
              placeholder={gt`Search bots`}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <div className="max-h-72 overflow-auto">
              {matches.length === 0 ? (
                <p className="p-3 text-sm text-muted-foreground">{gt`No bots`}</p>
              ) : null}
              {matches.map((b) => (
                <label
                  key={b.id}
                  className="flex cursor-pointer items-center gap-3 rounded-lg p-2 hover:bg-accent has-data-checked:bg-primary/10"
                >
                  <Checkbox
                    checked={selected.has(b.id)}
                    disabled={alreadyThere(b.id) && !selected.has(b.id)}
                    onCheckedChange={(v) =>
                      select(v ? [...ids, b.id] : ids.filter((id) => id !== b.id))
                    }
                  />
                  <BotAvatar profile={b} size="lg" />
                  <span className="min-w-0">
                    <span className="block truncate text-sm">{b.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {membership.get(b.id)?.path ?? gt`Ungrouped`}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </>
        )}
        {props.error ? (
          <p role="alert" className="text-sm text-destructive">
            {props.error}
          </p>
        ) : null}
      </DialogPanel>
      <DialogFooter>
        <Button variant="ghost" onClick={props.close}>{gt`Cancel`}</Button>
        <Button
          disabled={props.busy || !moving.length}
          onClick={() => props.save(moveBots(groups, moving, groupId, tierId), groupId)}
        >
          {gt`Move`}
          {props.bot ? null : " · " + moving.length}
        </Button>
      </DialogFooter>
    </>
  );
}
