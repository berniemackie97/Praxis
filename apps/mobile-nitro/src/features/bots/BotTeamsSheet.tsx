import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { botOrganizationOf } from "@t3tools/client-runtime/state/agent-profiles";
import {
  moveBots,
  parentChoices,
  removeGroup,
  removeTier,
  reorderTier,
  saveGroup,
  groupDraft,
  teamTree,
} from "@t3tools/client-runtime/state/bot-conversations";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import {
  BOT_GROUP_MAX_TIERS,
  BOT_GROUP_NAME_MAX_LENGTH,
  type AgentProfileId,
  type BotGroup,
  type BotOrganization,
} from "@t3tools/contracts/agentProfile";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T3UIKit } from "app-t3uikit";
import * as Atom from "effect/reactivity/Atom";
import { msg, part, plural } from "gt-i18n";
import { renderRoot, Text, View, ViewController } from "nitro-ui-renderer";
import { useState } from "react";

import { m as mNow, useMessages } from "../../i18n/messages.ts";
import { randomUUID } from "../../platform/native.ts";
import { agentProfileAtoms } from "../../state/agentProfiles.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { Button } from "../../ui/Button.tsx";
import { GroupedRow, GroupedSection } from "../../ui/Grouped.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import { confirmAlert } from "../../ui/uikit.ts";
import { BotBackRow, BotNote, BotPage, BotTextField } from "./BotPage.tsx";

const quiet = { reportFailure: false } as const;

type TeamsSheetRequest =
  | {
      readonly kind: "edit";
      readonly environmentId: EnvironmentId;
      readonly organization: BotOrganization;
      readonly group: BotGroup | null;
      readonly initialParentId?: string | null;
      readonly onSaved?: (group: BotGroup) => void;
      readonly onDeleted?: (groupId: string) => void;
    }
  | {
      readonly kind: "move";
      readonly environmentId: EnvironmentId;
      readonly organization: BotOrganization;
      readonly botIds: readonly AgentProfileId[];
      readonly title: string;
      readonly currentLocation?: {
        readonly groupId: string | null;
        readonly tierId: string | null;
      };
      readonly onMoved?: () => void;
    };

type TeamsSheetTarget = TeamsSheetRequest & { readonly session: number };

const sheetTargetAtom = Atom.make<TeamsSheetTarget | null>(null).pipe(Atom.keepAlive);
let sheet: ViewController | undefined;
let native: T3UIKit | undefined;
let sessions = 0;
const uikit = () => (native ??= new T3UIKit());

function failureOf(result: AtomCommandResult<unknown, unknown>, fallback: string): string | null {
  if (result._tag === "Success" || isAtomCommandInterrupted(result)) return null;
  const failure = squashAtomCommandFailure(result);
  return failure instanceof Error ? failure.message : fallback;
}

function present(request: TeamsSheetRequest, title: string): void {
  const target: TeamsSheetTarget = { ...request, session: ++sessions };
  appAtomRegistry.set(sheetTargetAtom, target);
  if (sheet === undefined) {
    sheet = new ViewController();
    renderRoot(
      <RegistryContext.Provider value={appAtomRegistry}>
        <TeamsSheetHost />
      </RegistryContext.Provider>,
      sheet,
    );
  }
  uikit().presentSheet(
    sheet,
    title,
    "",
    false,
    () => {},
    () => {
      if (appAtomRegistry.get(sheetTargetAtom)?.session === target.session) {
        appAtomRegistry.set(sheetTargetAtom, null);
      }
    },
  );
}

function closeSheet(): void {
  appAtomRegistry.set(sheetTargetAtom, null);
  uikit().dismissSheet();
}

export function openTeamGroupEditorSheet(input: {
  readonly environmentId: EnvironmentId;
  readonly organization: BotOrganization;
  readonly group: BotGroup | null;
  readonly initialParentId?: string | null;
  readonly onSaved?: (group: BotGroup) => void;
  readonly onDeleted?: (groupId: string) => void;
}): void {
  present(
    { kind: "edit", ...input },
    mNow(input.group === null ? msg("New team") : msg("Edit team")),
  );
}

export function openMoveBotsSheet(input: {
  readonly environmentId: EnvironmentId;
  readonly organization: BotOrganization;
  readonly botIds: readonly AgentProfileId[];
  readonly title: string;
  readonly currentLocation?: { readonly groupId: string | null; readonly tierId: string | null };
  readonly onMoved?: () => void;
}): void {
  present({ kind: "move", ...input }, input.title);
}

function TeamsSheetHost() {
  const target = useAtomValue(sheetTargetAtom);
  if (target === null) return null;
  if (target.kind === "edit") {
    return <GroupEditorContent key={target.session} target={target} />;
  }
  return <MoveBotsContent key={target.session} target={target} />;
}

function emptyGroup(parentId: string | null): BotGroup {
  return {
    id: randomUUID(),
    name: "",
    parentId,
    botIds: [],
    tiers: [],
  };
}

function GroupEditorContent(props: {
  readonly target: Extract<TeamsSheetTarget, { readonly kind: "edit" }>;
}) {
  const { environmentId, group } = props.target;
  const m = useMessages();
  const theme = useTheme();
  const live = useAtomValue(agentProfileAtoms.profiles(environmentId));
  const liveOrganization = botOrganizationOf(live) ?? props.target.organization;
  const isNew = group === null;

  const [baseRevision, setBaseRevision] = useState(props.target.organization.revision);
  const [baseGroups, setBaseGroups] = useState(props.target.organization.groups);
  const [draft, setDraft] = useState<BotGroup>(() =>
    group === null ? emptyGroup(props.target.initialParentId ?? null) : group,
  );
  const [reloadNonce, setReloadNonce] = useState(0);
  const [pickingParent, setPickingParent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const stale = !isNew && liveOrganization.revision !== baseRevision;
  const groupsForEdit = isNew ? liveOrganization.groups : baseGroups;
  const validParents = isNew
    ? teamTree(liveOrganization.groups)
    : parentChoices(groupsForEdit, draft.id);
  const selectedParent = validParents.find((entry) => entry.group.id === draft.parentId) ?? null;

  const { group: normalized, valid, conflict } = groupDraft(groupsForEdit, draft);
  const canSave = !busy && valid;

  const reloadLatest = () => {
    const latest = liveOrganization.groups.find((candidate) => candidate.id === draft.id);
    if (latest === undefined) {
      closeSheet();
      return;
    }
    setBaseRevision(liveOrganization.revision);
    setBaseGroups(liveOrganization.groups);
    setDraft(latest);
    setReloadNonce((n) => n + 1);
    setError(null);
  };

  const addTier = () => {
    const id = randomUUID();
    setDraft((current) => ({
      ...current,
      tiers: [...current.tiers, { id, name: "", botIds: [] }],
    }));
  };

  const save = async () => {
    if (!canSave) return;
    setBusy(true);
    setError(null);
    const result = await runAtomCommand(
      appAtomRegistry,
      agentProfileAtoms.organize,
      {
        environmentId,
        input: {
          revision: isNew ? liveOrganization.revision : baseRevision,
          groups: saveGroup(groupsForEdit, normalized),
        },
      },
      quiet,
    );
    setBusy(false);
    if (result._tag === "Failure") {
      setError(failureOf(result, m(msg("Couldn’t save this team."))));
      return;
    }
    props.target.onSaved?.(normalized);
    closeSheet();
  };

  const confirmDelete = () => {
    if (isNew || busy) return;
    void confirmAlert({
      title: m(msg`Delete ${{ name: group.name }}?`),
      message: m(msg("Subgroups move up a level and bots in this team become ungrouped.")),
      confirmTitle: m(msg("Delete")),
      destructive: true,
    }).then((confirmed) => {
      if (!confirmed) return;
      void (async () => {
        setBusy(true);
        setError(null);
        const result = await runAtomCommand(
          appAtomRegistry,
          agentProfileAtoms.organize,
          {
            environmentId,
            input: {
              revision: baseRevision,
              groups: removeGroup(baseGroups, group.id),
            },
          },
          quiet,
        );
        setBusy(false);
        if (result._tag === "Failure") {
          setError(failureOf(result, m(msg("Couldn’t delete this team."))));
          return;
        }
        props.target.onDeleted?.(group.id);
        closeSheet();
      })();
    });
  };

  return (
    <BotPage
      footer={
        pickingParent ? (
          <Button
            tone="primary"
            fullWidth
            label={m(msg("Done"))}
            onPress={() => setPickingParent(false)}
          />
        ) : (
          <View layout={{ gap: 8 }}>
            <Button
              tone="primary"
              fullWidth
              disabled={!canSave}
              label={isNew ? m(msg("Create team")) : m(msg("Save team"))}
              onPress={() => void save()}
            />
            {isNew ? null : (
              <Button
                compact
                tone="danger"
                fullWidth
                disabled={busy}
                icon="trash"
                label={m(msg("Delete team"))}
                onPress={confirmDelete}
              />
            )}
          </View>
        )
      }
    >
      {pickingParent ? (
        <>
          <BotBackRow
            key="parent-back"
            title={m(msg("Parent team"))}
            onPress={() => setPickingParent(false)}
          />
          <GroupedSection key="parent-options">
            <GroupedRow
              title={m(msg("Top level"))}
              subtitle={m(msg("No parent team"))}
              detail={draft.parentId === null ? "✓" : undefined}
              onPress={() => {
                setDraft((current) => ({ ...current, parentId: null }));
                setPickingParent(false);
              }}
            />
            {validParents.map((entry) => (
              <GroupedRow
                key={entry.group.id}
                title={entry.group.name}
                subtitle={entry.depth > 0 ? entry.path : undefined}
                detail={draft.parentId === entry.group.id ? "✓" : undefined}
                onPress={() => {
                  setDraft((current) => ({ ...current, parentId: entry.group.id }));
                  setPickingParent(false);
                }}
              />
            ))}
          </GroupedSection>
        </>
      ) : (
        <>
          <View key={`name:${reloadNonce}`} layout={{ gap: 6 }}>
            <Text fontSize={13} fontWeight="medium" color={theme.muted}>
              {m(msg("Team name"))}
            </Text>
            <BotTextField
              defaultValue={draft.name}
              placeholder={m(msg("Engineering"))}
              maxLength={BOT_GROUP_NAME_MAX_LENGTH}
              onChange={(name) => setDraft((current) => ({ ...current, name }))}
            />
          </View>

          <GroupedSection key="parent" title={m(msg("Parent team"))}>
            <GroupedRow
              title={selectedParent?.path ?? m(msg("Top level"))}
              chevron={validParents.length > 0}
              disabled={busy || validParents.length === 0}
              onPress={() => setPickingParent(true)}
            />
          </GroupedSection>

          <View key="tiers-header" layout={{ gap: 4 }}>
            <View
              layout={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
              }}
            >
              <Text fontSize={13} fontWeight="medium" color={theme.muted}>
                {m(msg("Tiers"))}
              </Text>
              <Text fontSize={13} color={theme.muted}>
                {draft.tiers.length === 0
                  ? m(msg("Flat peers"))
                  : m(
                      msg`${plural(
                        { count: draft.tiers.length },
                        {
                          one: part`${{ count: draft.tiers.length }} tier`,
                          other: part`${{ count: draft.tiers.length }} tiers`,
                        },
                      )}`,
                    )}
              </Text>
            </View>
            <BotNote>
              {m(
                msg(
                  "Leave empty for flat peers, or add named tiers to order bots inside this team.",
                ),
              )}
            </BotNote>
          </View>

          {draft.tiers.map((tier, index) => (
            <View
              key={`tier:${tier.id}:${reloadNonce}`}
              layout={{
                gap: 8,
                paddingLeft: 12,
                paddingRight: 12,
                paddingTop: 12,
                paddingBottom: 12,
                borderWidth: 1,
              }}
              style={{
                background: theme.groupedCard,
                borderColor: theme.border,
                cornerRadius: 18,
              }}
            >
              <View layout={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <View layout={{ flex: 1 }}>
                  <BotTextField
                    defaultValue={tier.name}
                    placeholder={m(msg("Tier name"))}
                    maxLength={BOT_GROUP_NAME_MAX_LENGTH}
                    onChange={(name) =>
                      setDraft((current) => ({
                        ...current,
                        tiers: current.tiers.map((item) =>
                          item.id === tier.id ? { ...item, name } : item,
                        ),
                      }))
                    }
                  />
                </View>
                <Pressable
                  disabled={busy || index === 0}
                  onPress={() => setDraft((current) => reorderTier(current, tier.id, -1))}
                  layout={{
                    width: 36,
                    height: 36,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                  style={{
                    background: theme.subtle,
                    cornerRadius: 12,
                    opacity: index === 0 ? 0.35 : 1,
                  }}
                >
                  <Icon name="arrow.up" size={15} color={theme.foreground} />
                </Pressable>
                <Pressable
                  disabled={busy || index === draft.tiers.length - 1}
                  onPress={() => setDraft((current) => reorderTier(current, tier.id, 1))}
                  layout={{
                    width: 36,
                    height: 36,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                  style={{
                    background: theme.subtle,
                    cornerRadius: 12,
                    opacity: index === draft.tiers.length - 1 ? 0.35 : 1,
                  }}
                >
                  <Icon name="arrow.down" size={15} color={theme.foreground} />
                </Pressable>
                <Pressable
                  disabled={busy}
                  onPress={() => setDraft((current) => removeTier(current, tier.id))}
                  layout={{
                    width: 36,
                    height: 36,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                  style={{ background: theme.subtle, cornerRadius: 12 }}
                >
                  <Icon name="trash" size={15} color={theme.danger} />
                </Pressable>
              </View>
              {tier.botIds.length > 0 ? (
                <BotNote>
                  {m(
                    msg`${plural(
                      { count: tier.botIds.length },
                      {
                        one: part`${{ count: tier.botIds.length }} bot in this tier`,
                        other: part`${{ count: tier.botIds.length }} bots in this tier`,
                      },
                    )}`,
                  )}
                </BotNote>
              ) : null}
            </View>
          ))}

          {draft.tiers.length < BOT_GROUP_MAX_TIERS ? (
            <Button
              key="add-tier"
              compact
              tone="secondary"
              icon="plus"
              disabled={busy}
              label={m(msg("Add tier"))}
              onPress={addTier}
            />
          ) : null}
          {conflict ? (
            <BotNote key="conflict" tone="danger">
              {m(msg("Names at the same level must be unique."))}
            </BotNote>
          ) : null}

          {error === null ? null : (
            <View key="error" layout={{ gap: 8 }}>
              <BotNote tone="danger">{error}</BotNote>
              {stale ? (
                <Button
                  compact
                  tone="secondary"
                  label={m(msg("Reload latest"))}
                  onPress={reloadLatest}
                />
              ) : null}
            </View>
          )}
        </>
      )}
    </BotPage>
  );
}

function MoveBotsContent(props: {
  readonly target: Extract<TeamsSheetTarget, { readonly kind: "move" }>;
}) {
  const { environmentId, botIds, currentLocation } = props.target;
  const m = useMessages();
  const live = useAtomValue(agentProfileAtoms.profiles(environmentId));
  const organization = botOrganizationOf(live) ?? props.target.organization;
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const tree = teamTree(organization.groups);
  const trimmed = query.trim().toLowerCase();
  const filtered =
    trimmed === ""
      ? tree
      : tree.filter(
          (entry) =>
            entry.path.toLowerCase().includes(trimmed) ||
            entry.group.tiers.some((tier) => tier.name.toLowerCase().includes(trimmed)),
        );

  const moveTo = async (groupId: string | null, tierId: string | null = null) => {
    if (busy || botIds.length === 0) return;
    setBusy(true);
    setError(null);
    const result = await runAtomCommand(
      appAtomRegistry,
      agentProfileAtoms.organize,
      {
        environmentId,
        input: {
          revision: organization.revision,
          groups: moveBots(organization.groups, botIds, groupId, tierId),
        },
      },
      quiet,
    );
    setBusy(false);
    if (result._tag === "Failure") {
      setError(failureOf(result, m(msg("Couldn’t move bots."))));
      return;
    }
    props.target.onMoved?.();
    closeSheet();
  };

  return (
    <BotPage
      footer={<Button fullWidth disabled={busy} label={m(msg("Cancel"))} onPress={closeSheet} />}
    >
      {tree.length >= 6 ? (
        <BotTextField
          key="search"
          defaultValue=""
          placeholder={m(msg("Search teams"))}
          maxLength={BOT_GROUP_NAME_MAX_LENGTH}
          onChange={setQuery}
        />
      ) : null}

      <GroupedSection key="ungrouped">
        <GroupedRow
          title={m(msg("Ungrouped"))}
          subtitle={m(msg("Remove from all teams"))}
          detail={currentLocation?.groupId === null ? "✓" : undefined}
          disabled={busy}
          onPress={() => void moveTo(null, null)}
        />
      </GroupedSection>

      {filtered.length === 0 ? (
        <BotNote key="empty">
          {tree.length === 0
            ? m(msg("Create a team first to organize bots."))
            : m(msg("No matching teams"))}
        </BotNote>
      ) : (
        filtered.map((entry) => {
          const { group, depth, path } = entry;
          if (group.tiers.length === 0) {
            return (
              <GroupedSection key={group.id}>
                <GroupedRow
                  title={group.name}
                  subtitle={depth > 0 ? path : undefined}
                  detail={
                    currentLocation?.groupId === group.id && currentLocation.tierId === null
                      ? "✓"
                      : undefined
                  }
                  disabled={busy}
                  onPress={() => void moveTo(group.id, null)}
                />
              </GroupedSection>
            );
          }
          return (
            <GroupedSection key={group.id} title={path}>
              {group.tiers.map((tier) => (
                <GroupedRow
                  key={tier.id}
                  title={tier.name}
                  detail={
                    currentLocation?.groupId === group.id && currentLocation.tierId === tier.id
                      ? "✓"
                      : undefined
                  }
                  disabled={busy}
                  onPress={() => void moveTo(group.id, tier.id)}
                />
              ))}
              <GroupedRow
                title={m(msg("Peers"))}
                subtitle={m(msg("No tier"))}
                detail={
                  currentLocation?.groupId === group.id && currentLocation.tierId === null
                    ? "✓"
                    : undefined
                }
                disabled={busy}
                onPress={() => void moveTo(group.id, null)}
              />
            </GroupedSection>
          );
        })
      )}

      {error === null ? null : (
        <BotNote key="error" tone="danger">
          {error}
        </BotNote>
      )}
    </BotPage>
  );
}
