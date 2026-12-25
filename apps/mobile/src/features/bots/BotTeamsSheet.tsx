import { useAtomValue } from "@effect/atom-react";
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
import { part, plural, useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListSection } from "../../components/ui/ListSection";
import { Sheet } from "../../components/ui/Sheet";
import { uuidv4 } from "../../lib/uuid";
import { agentProfileAtoms } from "../../state/agentProfiles";
import { useAtomCommand } from "../../state/use-atom-command";
import { BotSheetBody } from "./BotSheetBody";

function failureOf(result: AtomCommandResult<unknown, unknown>, fallback: string): string | null {
  if (result._tag === "Success" || isAtomCommandInterrupted(result)) return null;
  const failure = squashAtomCommandFailure(result);
  return failure instanceof Error ? failure.message : fallback;
}

function emptyGroup(parentId: string | null): BotGroup {
  return {
    id: uuidv4(),
    name: "",
    parentId,
    botIds: [],
    tiers: [],
  };
}

/** Creates or edits a named team group, its optional parent, and its ordered tiers. */
export function TeamGroupEditorSheet(props: {
  readonly environmentId: EnvironmentId;
  readonly organization: BotOrganization;
  /** `null` creates a new group; an existing group edits it in place. */
  readonly group: BotGroup | null;
  readonly initialParentId?: string | null;
  readonly onClose: () => void;
  readonly onDeleted?: (groupId: string) => void;
  readonly onSaved?: (group: BotGroup) => void;
}) {
  const { environmentId, group } = props;
  const gt = useGT();
  const live = useAtomValue(agentProfileAtoms.profiles(environmentId));
  const liveOrganization = botOrganizationOf(live) ?? props.organization;
  const organize = useAtomCommand(agentProfileAtoms.organize, { reportFailure: false });
  const isNew = group === null;

  const [baseRevision, setBaseRevision] = useState(props.organization.revision);
  const [baseGroups, setBaseGroups] = useState(props.organization.groups);
  const [draft, setDraft] = useState<BotGroup>(() =>
    group === null ? emptyGroup(props.initialParentId ?? null) : group,
  );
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
      props.onClose();
      return;
    }
    setBaseRevision(liveOrganization.revision);
    setBaseGroups(liveOrganization.groups);
    setDraft(latest);
    setError(null);
  };

  const addTier = () => {
    const id = uuidv4();
    setDraft((current) => ({
      ...current,
      tiers: [...current.tiers, { id, name: "", botIds: [] }],
    }));
  };

  const save = async () => {
    if (!canSave) return;
    setBusy(true);
    setError(null);
    const nextGroups = saveGroup(groupsForEdit, normalized);
    const result = await organize({
      environmentId,
      input: {
        revision: isNew ? liveOrganization.revision : baseRevision,
        groups: nextGroups,
      },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      setError(failureOf(result, gt`Couldn’t save this team.`));
      return;
    }
    props.onSaved?.(normalized);
    props.onClose();
  };

  const confirmDelete = () => {
    if (isNew || busy) return;
    void Dialog.confirm({
      title: gt`Delete ${{ name: group.name }}?`,
      message: gt`Subgroups move up a level and bots in this team become ungrouped.`,
      confirmText: gt`Delete`,
      destructive: true,
      onConfirm: () => {
        void (async () => {
          setBusy(true);
          setError(null);
          const result = await organize({
            environmentId,
            input: {
              revision: baseRevision,
              groups: removeGroup(baseGroups, group.id),
            },
          });
          setBusy(false);
          if (result._tag === "Failure") {
            setError(failureOf(result, gt`Couldn’t delete this team.`));
            return;
          }
          props.onDeleted?.(group.id);
          props.onClose();
        })();
      },
    });
  };

  const title = isNew ? gt`New team` : gt`Edit team`;

  return (
    <Sheet title={pickingParent ? gt`Parent team` : title} onClose={props.onClose}>
      <BotSheetBody
        footer={
          pickingParent ? (
            <Button
              tone="primary"
              fullWidth
              label={gt`Done`}
              onPress={() => setPickingParent(false)}
            />
          ) : (
            <View className="gap-2">
              <Button
                tone="primary"
                fullWidth
                loading={busy}
                disabled={!canSave}
                label={isNew ? gt`Create team` : gt`Save team`}
                onPress={() => void save()}
              />
              {!isNew ? (
                <Button
                  size="compact"
                  tone="danger"
                  fullWidth
                  disabled={busy}
                  icon="trash"
                  label={gt`Delete team`}
                  onPress={confirmDelete}
                />
              ) : null}
            </View>
          )
        }
      >
        {pickingParent ? (
          <ListSection>
            <ListChoiceRow
              label={gt`Top level`}
              description={gt`No parent team`}
              selected={draft.parentId === null}
              onPress={() => {
                setDraft((current) => ({ ...current, parentId: null }));
                setPickingParent(false);
              }}
            />
            {validParents.map((entry) => (
              <ListChoiceRow
                key={entry.group.id}
                separated
                label={entry.group.name}
                description={entry.depth > 0 ? entry.path : undefined}
                selected={draft.parentId === entry.group.id}
                onPress={() => {
                  setDraft((current) => ({ ...current, parentId: entry.group.id }));
                  setPickingParent(false);
                }}
              />
            ))}
          </ListSection>
        ) : (
          <>
            <View className="gap-1.5">
              <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
                {gt`Team name`}
              </Text>
              <AppTextInput
                accessibilityLabel={gt`Team name`}
                editable={!busy}
                placeholder={gt`Engineering`}
                maxLength={BOT_GROUP_NAME_MAX_LENGTH}
                value={draft.name}
                onChangeText={(name) => setDraft((current) => ({ ...current, name }))}
              />
            </View>

            <View className="gap-1.5">
              <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
                {gt`Parent team`}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Parent team`}
                disabled={busy || validParents.length === 0}
                onPress={() => setPickingParent(true)}
                className="min-h-12 flex-row items-center justify-between gap-2 rounded-2xl border border-input-border bg-input px-3.5 py-3 active:opacity-70"
              >
                <Text className="min-w-0 flex-1 text-base text-foreground" numberOfLines={1}>
                  {selectedParent?.path ?? gt`Top level`}
                </Text>
                {validParents.length > 0 ? (
                  <SymbolView
                    name="chevron.right"
                    size={14}
                    tintColorClassName="accent-foreground-muted"
                    type="monochrome"
                  />
                ) : null}
              </Pressable>
            </View>

            <View className="gap-2">
              <View className="flex-row items-center justify-between gap-2">
                <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
                  {gt`Tiers`}
                </Text>
                <Text textRole="footnote" className="text-foreground-muted">
                  {draft.tiers.length === 0
                    ? gt`Flat peers`
                    : gt`${plural(
                        { count: draft.tiers.length },
                        {
                          one: part`${{ count: draft.tiers.length }} tier`,
                          other: part`${{ count: draft.tiers.length }} tiers`,
                        },
                      )}`}
                </Text>
              </View>
              <Text className="text-xs text-foreground-muted">
                {gt`Leave empty for flat peers, or add named tiers to order bots inside this team.`}
              </Text>

              {draft.tiers.map((tier, index) => (
                <View
                  key={tier.id}
                  className="gap-2 rounded-2xl border border-border-subtle bg-grouped-card p-3"
                >
                  <View className="flex-row items-center gap-2">
                    <View className="min-w-0 flex-1">
                      <AppTextInput
                        accessibilityLabel={gt`Tier name`}
                        editable={!busy}
                        maxLength={BOT_GROUP_NAME_MAX_LENGTH}
                        placeholder={gt`Tier name`}
                        value={tier.name}
                        onChangeText={(name) =>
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
                      accessibilityRole="button"
                      accessibilityLabel={gt`Move tier up`}
                      disabled={busy || index === 0}
                      onPress={() => setDraft((current) => reorderTier(current, tier.id, -1))}
                      className="size-9 items-center justify-center rounded-xl bg-subtle active:opacity-60"
                      style={index === 0 ? { opacity: 0.35 } : undefined}
                    >
                      <SymbolView
                        name="arrow.up"
                        size={15}
                        tintColorClassName="accent-foreground"
                        type="monochrome"
                      />
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={gt`Move tier down`}
                      disabled={busy || index === draft.tiers.length - 1}
                      onPress={() => setDraft((current) => reorderTier(current, tier.id, 1))}
                      className="size-9 items-center justify-center rounded-xl bg-subtle active:opacity-60"
                      style={index === draft.tiers.length - 1 ? { opacity: 0.35 } : undefined}
                    >
                      <SymbolView
                        name="arrow.down"
                        size={15}
                        tintColorClassName="accent-foreground"
                        type="monochrome"
                      />
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={gt`Remove tier`}
                      disabled={busy}
                      onPress={() => setDraft((current) => removeTier(current, tier.id))}
                      className="size-9 items-center justify-center rounded-xl bg-subtle active:opacity-60"
                    >
                      <SymbolView
                        name="trash"
                        size={15}
                        tintColorClassName="accent-danger-foreground"
                        type="monochrome"
                      />
                    </Pressable>
                  </View>
                  {tier.botIds.length > 0 ? (
                    <Text className="text-xs text-foreground-muted">
                      {gt`${plural(
                        { count: tier.botIds.length },
                        {
                          one: part`${{ count: tier.botIds.length }} bot in this tier`,
                          other: part`${{ count: tier.botIds.length }} bots in this tier`,
                        },
                      )}`}
                    </Text>
                  ) : null}
                </View>
              ))}

              {draft.tiers.length < BOT_GROUP_MAX_TIERS ? (
                <Button
                  size="compact"
                  tone="secondary"
                  icon="plus"
                  disabled={busy}
                  label={gt`Add tier`}
                  onPress={addTier}
                />
              ) : null}
              {conflict ? (
                <Text
                  accessibilityLiveRegion="polite"
                  className="text-sm text-danger-foreground"
                >{gt`Names at the same level must be unique.`}</Text>
              ) : null}
            </View>

            {error !== null ? (
              <View className="gap-2">
                <Text accessibilityLiveRegion="polite" className="text-sm text-danger-foreground">
                  {error}
                </Text>
                {stale ? (
                  <Button
                    size="compact"
                    tone="secondary"
                    label={gt`Reload latest`}
                    onPress={reloadLatest}
                  />
                ) : null}
              </View>
            ) : null}
          </>
        )}
      </BotSheetBody>
    </Sheet>
  );
}

/** Moves one or more bots to Ungrouped, a team's peers, or a specific named tier. */
export function MoveBotsSheet(props: {
  readonly environmentId: EnvironmentId;
  readonly organization: BotOrganization;
  readonly botIds: readonly AgentProfileId[];
  readonly label: string;
  readonly currentLocation?: { readonly groupId: string | null; readonly tierId: string | null };
  readonly onClose: () => void;
  readonly onMoved?: () => void;
}) {
  const { environmentId, botIds, currentLocation } = props;
  const gt = useGT();
  const live = useAtomValue(agentProfileAtoms.profiles(environmentId));
  const organization = botOrganizationOf(live) ?? props.organization;
  const organize = useAtomCommand(agentProfileAtoms.organize, { reportFailure: false });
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
    const result = await organize({
      environmentId,
      input: {
        revision: organization.revision,
        groups: moveBots(organization.groups, botIds, groupId, tierId),
      },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      setError(failureOf(result, gt`Couldn’t move bots.`));
      return;
    }
    props.onMoved?.();
    props.onClose();
  };

  return (
    <Sheet title={props.label} onClose={props.onClose}>
      <BotSheetBody
        footer={<Button fullWidth disabled={busy} label={gt`Cancel`} onPress={props.onClose} />}
      >
        {tree.length >= 6 ? (
          <AppTextInput
            accessibilityLabel={gt`Search teams`}
            placeholder={gt`Search teams`}
            value={query}
            autoCorrect={false}
            onChangeText={setQuery}
          />
        ) : null}

        <ListSection>
          <ListChoiceRow
            label={gt`Ungrouped`}
            description={gt`Remove from all teams`}
            selected={currentLocation?.groupId === null}
            disabled={busy}
            onPress={() => void moveTo(null, null)}
          />
        </ListSection>

        {filtered.length === 0 ? (
          <Text className="py-4 text-center text-sm text-foreground-muted">
            {tree.length === 0 ? gt`Create a team first to organize bots.` : gt`No matching teams`}
          </Text>
        ) : (
          filtered.map((entry) => {
            const { group, depth, path } = entry;
            if (group.tiers.length === 0) {
              return (
                <ListSection key={group.id}>
                  <ListChoiceRow
                    label={group.name}
                    description={depth > 0 ? path : undefined}
                    selected={
                      currentLocation?.groupId === group.id && currentLocation.tierId === null
                    }
                    disabled={busy}
                    onPress={() => void moveTo(group.id, null)}
                  />
                </ListSection>
              );
            }
            return (
              <ListSection key={group.id} title={path}>
                {group.tiers.map((tier, index) => (
                  <ListChoiceRow
                    key={tier.id}
                    separated={index > 0}
                    label={tier.name}
                    selected={
                      currentLocation?.groupId === group.id && currentLocation.tierId === tier.id
                    }
                    disabled={busy}
                    onPress={() => void moveTo(group.id, tier.id)}
                  />
                ))}
                <ListChoiceRow
                  separated
                  label={gt`Peers`}
                  description={gt`No tier`}
                  selected={
                    currentLocation?.groupId === group.id && currentLocation.tierId === null
                  }
                  disabled={busy}
                  onPress={() => void moveTo(group.id, null)}
                />
              </ListSection>
            );
          })
        )}

        {error !== null ? (
          <Text accessibilityLiveRegion="polite" className="text-sm text-danger-foreground">
            {error}
          </Text>
        ) : null}
      </BotSheetBody>
    </Sheet>
  );
}
