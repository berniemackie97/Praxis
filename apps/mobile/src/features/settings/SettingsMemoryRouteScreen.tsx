import {
  type AtomCommand,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { MemoryHit, MemoryProposal } from "@t3tools/contracts";
import { msg, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { TextInput as RNTextInput, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  memoryForgetCommand,
  memoryProposalsCommand,
  memoryReviewCommand,
  memorySearchCommand,
} from "../../state/logosMemory";
import { useSettingsEnvironmentFilter, type SettingsTarget } from "./settings-environment-filter";
import {
  memoryEvidenceSummary,
  memoryRecordSummary,
  memoryScopeFor,
  pendingMemoryProposals,
  type MemoryScopeChoice,
} from "@t3tools/client-runtime/state/memory-inbox";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";

const SCOPE_CHOICES: ReadonlyArray<MemoryScopeChoice> = ["personal", "project", "bot"];

function MemoryEnvironmentSection(props: {
  readonly target: SettingsTarget;
  readonly showEnvironmentLabel: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId } = props.target;
  const [proposals, setProposals] = useState<ReadonlyArray<MemoryProposal>>([]);
  const [hits, setHits] = useState<ReadonlyArray<MemoryHit>>([]);
  const [scopeChoice, setScopeChoice] = useState<MemoryScopeChoice>("personal");
  const [scopeRef, setScopeRef] = useState("");
  const [query, setQuery] = useState("");
  const [rejectReason, setRejectReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async <W, A, E>(command: AtomCommand<W, A, E>, input: W): Promise<A | undefined> => {
    setBusy(true);
    const result = await runAtomCommand(appAtomRegistry, command, input, {
      reportFailure: false,
      reportDefect: false,
    });
    setBusy(false);
    if (result._tag !== "Success") {
      const cause = squashAtomCommandFailure(result);
      setError(cause instanceof Error ? cause.message : gt`The request failed.`);
      return undefined;
    }
    setError(null);
    return result.value;
  };

  const refresh = async () => {
    const result = await run(memoryProposalsCommand, {
      environmentId,
      input: { status: "pending", limit: 50 },
    });
    if (result !== undefined) setProposals(pendingMemoryProposals(result.proposals));
  };

  const scope = memoryScopeFor(scopeChoice, scopeRef);

  const search = async () => {
    if (scope === null || query.trim().length === 0) return;
    const result = await run(memorySearchCommand, {
      environmentId,
      input: { query: query.trim(), limit: 20, scope },
    });
    if (result !== undefined) setHits(result.hits);
  };

  const review = async (proposalId: MemoryProposal["id"], decision: "accept" | "reject") => {
    const reason = rejectReason.trim();
    const result = await run(memoryReviewCommand, {
      environmentId,
      input: {
        proposalId,
        decision,
        actor: "owner",
        ...(reason === "" ? {} : { reason }),
      },
    });
    if (result !== undefined) await refresh();
  };

  const forget = async (memoryId: MemoryHit["record"]["id"]) => {
    const reason = rejectReason.trim() || "Forgotten from the memory inbox.";
    const result = await run(memoryForgetCommand, {
      environmentId,
      input: { memoryId, actor: "owner", reason },
    });
    if (result !== undefined)
      setHits((current) => current.filter((hit) => hit.record.id !== memoryId));
  };

  return (
    <SettingsSection
      title={props.showEnvironmentLabel ? props.target.label : gt`Memory`}
      footer={error ?? undefined}
    >
      <View className="gap-2 px-4 py-3">
        <View className="flex-row items-center justify-between gap-2">
          <Text className="text-sm font-t3-medium text-foreground">{gt`Review`}</Text>
          <Button
            size="compact"
            label={gt`Refresh`}
            disabled={busy}
            onPress={() => void refresh()}
          />
        </View>
        {proposals.length === 0 ? (
          <Text className="text-sm text-foreground-muted">{gt`Nothing to review.`}</Text>
        ) : (
          proposals.map((proposal) => (
            <View key={proposal.id} className="gap-2 rounded-xl bg-grouped-card p-3">
              <Text className="text-base text-foreground">{proposal.text}</Text>
              <Text className="text-xs text-foreground-muted">
                {m(
                  msg`${{ kind: proposal.kind }} · ${{ scope: proposal.scope.kind }} · ${{ source: proposal.source }}`,
                )}
              </Text>
              <Text className="text-xs text-foreground-muted">
                {memoryEvidenceSummary(proposal)}
              </Text>
              <View className="flex-row gap-2">
                <Button
                  size="compact"
                  label={gt`Accept`}
                  disabled={busy}
                  onPress={() => void review(proposal.id, "accept")}
                />
                <Button
                  size="compact"
                  tone="danger"
                  label={gt`Reject`}
                  disabled={busy}
                  onPress={() => void review(proposal.id, "reject")}
                />
              </View>
            </View>
          ))
        )}
        <RNTextInput
          accessibilityLabel={gt`Rejection reason`}
          value={rejectReason}
          onChangeText={setRejectReason}
          placeholder={gt`Rejection reason (optional)`}
          placeholderTextColorClassName="accent-foreground-muted"
          className="min-h-8 font-sans text-base text-foreground"
        />
      </View>

      <View className="gap-2 border-t border-border-subtle px-4 py-3">
        <Text className="text-sm font-t3-medium text-foreground">{gt`Browse`}</Text>
        <View className="flex-row gap-2">
          {SCOPE_CHOICES.map((choice) => (
            <Button
              key={choice}
              size="compact"
              tone={scopeChoice === choice ? "primary" : "secondary"}
              label={choice}
              onPress={() => setScopeChoice(choice)}
            />
          ))}
        </View>
        {scopeChoice === "personal" ? null : (
          <RNTextInput
            accessibilityLabel={scopeChoice === "project" ? gt`Project id` : gt`Bot profile id`}
            value={scopeRef}
            onChangeText={setScopeRef}
            placeholder={scopeChoice === "project" ? gt`Project id` : gt`Bot profile id`}
            placeholderTextColorClassName="accent-foreground-muted"
            className="min-h-8 font-sans text-base text-foreground"
          />
        )}
        <RNTextInput
          accessibilityLabel={gt`Search memory`}
          value={query}
          onChangeText={setQuery}
          onSubmitEditing={() => void search()}
          placeholder={gt`Search memory`}
          placeholderTextColorClassName="accent-foreground-muted"
          className="min-h-8 font-sans text-base text-foreground"
        />
        <Button
          size="compact"
          label={gt`Search`}
          disabled={busy || scope === null || query.trim().length === 0}
          onPress={() => void search()}
        />
        {hits.map((hit) => (
          <View key={hit.record.id} className="gap-1 rounded-xl bg-grouped-card p-3">
            <Text className="text-sm text-foreground">
              {memoryRecordSummary({
                text: hit.record.text,
                status: hit.record.status,
                revision: hit.record.revision,
              })}
            </Text>
            <Text className="text-xs text-foreground-muted">
              {hit.record.evidence.map((entry) => entry.ref).join(", ")}
            </Text>
            <Button
              size="compact"
              tone="danger"
              label={gt`Forget`}
              disabled={busy || hit.record.status === "revoked"}
              onPress={() => void forget(hit.record.id)}
            />
          </View>
        ))}
      </View>
    </SettingsSection>
  );
}

/**
 * The memory review inbox and a scoped memory list for each connected environment. The server
 * decides what is visible and what a review does; this screen only shows and asks.
 */
export function SettingsMemoryRouteScreen() {
  const gt = useGT();
  const { selectedTargets } = useSettingsEnvironmentFilter();
  return (
    <SettingsScreen title={gt`Memory`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4 pb-8"
      >
        {selectedTargets.length === 0 ? (
          <Text className="px-2 text-sm text-foreground-muted">
            {gt`Connect to an environment to review its memories.`}
          </Text>
        ) : (
          selectedTargets.map((target) => (
            <MemoryEnvironmentSection
              key={target.environmentId}
              target={target}
              showEnvironmentLabel={selectedTargets.length > 1}
            />
          ))
        )}
      </ScrollView>
    </SettingsScreen>
  );
}
