import {
  memoryEvidenceSummary,
  memoryRecordSummary,
  memoryScopeFor,
  pendingMemoryProposals,
  type MemoryScopeChoice,
} from "@t3tools/client-runtime/state/memory-inbox";
import {
  type AtomCommand,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { MemoryHit, MemoryProposal } from "@t3tools/contracts/logosMemory";
import { msg } from "gt-i18n";
import { Text, TextInput, View } from "nitro-ui-renderer";
import { useState } from "react";

import { useMessages } from "../../i18n/messages.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import {
  memoryForgetCommand,
  memoryProposalsCommand,
  memoryReviewCommand,
  memorySearchCommand,
} from "../../state/logosMemory.ts";
import { GroupedRow, GroupedSection } from "../../ui/Grouped.tsx";
import { SettingsPage } from "./controls.tsx";
import { useSettingsScopeFilter } from "./EnvironmentPicker.tsx";

const SCOPE_CHOICES: ReadonlyArray<MemoryScopeChoice> = ["personal", "project", "bot"];

function MemoryEnvironmentSection(props: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly prefixEnvironmentLabel: boolean;
}) {
  const m = useMessages();
  const [proposals, setProposals] = useState<ReadonlyArray<MemoryProposal>>([]);
  const [hits, setHits] = useState<ReadonlyArray<MemoryHit>>([]);
  const [scopeChoice, setScopeChoice] = useState<MemoryScopeChoice>("personal");
  const [scopeRef, setScopeRef] = useState("");
  const [query, setQuery] = useState("");
  const [reason, setReason] = useState("");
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
      setError(cause instanceof Error ? cause.message : m(msg("The request failed.")));
      return undefined;
    }
    setError(null);
    return result.value;
  };

  const refresh = async () => {
    const result = await run(memoryProposalsCommand, {
      environmentId: props.environmentId,
      input: { status: "pending", limit: 50 },
    });
    if (result !== undefined) setProposals(pendingMemoryProposals(result.proposals));
  };

  const scope = memoryScopeFor(scopeChoice, scopeRef);

  const search = async () => {
    if (scope === null || query.trim().length === 0) return;
    const result = await run(memorySearchCommand, {
      environmentId: props.environmentId,
      input: { query: query.trim(), limit: 20, scope },
    });
    if (result !== undefined) setHits(result.hits);
  };

  const review = async (proposalId: MemoryProposal["id"], decision: "accept" | "reject") => {
    const trimmed = reason.trim();
    const result = await run(memoryReviewCommand, {
      environmentId: props.environmentId,
      input: {
        proposalId,
        decision,
        actor: "owner",
        ...(trimmed === "" ? {} : { reason: trimmed }),
      },
    });
    if (result !== undefined) await refresh();
  };

  const forget = async (memoryId: MemoryHit["record"]["id"]) => {
    const result = await run(memoryForgetCommand, {
      environmentId: props.environmentId,
      // Older servers require a reason.
      input: { memoryId, actor: "owner", reason: "Forgotten from the memory inbox." },
    });
    if (result !== undefined)
      setHits((current) => current.filter((hit) => hit.record.id !== memoryId));
  };

  const title = props.prefixEnvironmentLabel
    ? `${props.environmentLabel} · ${m(msg("Memory"))}`
    : m(msg("Memory"));

  return (
    <GroupedSection title={title} {...(error === null ? {} : { footer: error })}>
      <GroupedRow title={m(msg("Refresh"))} disabled={busy} onPress={() => void refresh()} />
      {proposals.length === 0 ? (
        <GroupedRow title={m(msg("Nothing to review"))} disabled />
      ) : (
        proposals.map((proposal) => (
          <View key={proposal.id} layout={{ gap: 6, paddingTop: 10, paddingBottom: 10 }}>
            <Text fontSize={15} numberOfLines={0}>
              {proposal.text}
            </Text>
            <Text fontSize={13} numberOfLines={0}>
              {`${proposal.kind} · ${proposal.scope.kind} · ${proposal.source}`}
            </Text>
            <Text fontSize={12} numberOfLines={0}>
              {memoryEvidenceSummary(proposal)}
            </Text>
            <GroupedRow
              title={m(msg("Accept"))}
              disabled={busy}
              onPress={() => void review(proposal.id, "accept")}
            />
            <GroupedRow
              title={m(msg("Reject"))}
              disabled={busy}
              onPress={() => void review(proposal.id, "reject")}
            />
          </View>
        ))
      )}
      <View layout={{ paddingLeft: 18, paddingRight: 18, paddingTop: 8, paddingBottom: 8 }}>
        <TextInput
          placeholder={m(msg("Rejection reason (optional)"))}
          onTextChanged={(change) => setReason(change.text)}
          layout={{ minHeight: 32 }}
        />
      </View>
      <GroupedRow
        title={m(msg`Scope: ${{ scope: scopeChoice }}`)}
        detail="▸"
        onPress={() => {
          const next =
            SCOPE_CHOICES[(SCOPE_CHOICES.indexOf(scopeChoice) + 1) % SCOPE_CHOICES.length]!;
          setScopeChoice(next);
        }}
      />
      {scopeChoice === "personal" ? null : (
        <View layout={{ paddingLeft: 18, paddingRight: 18, paddingTop: 8, paddingBottom: 8 }}>
          <TextInput
            placeholder={scopeChoice === "project" ? m(msg("Project id")) : m(msg("Bot id"))}
            onTextChanged={(change) => setScopeRef(change.text)}
            layout={{ minHeight: 32 }}
          />
        </View>
      )}
      <View layout={{ paddingLeft: 18, paddingRight: 18, paddingTop: 8, paddingBottom: 8 }}>
        <TextInput
          placeholder={m(msg("Search memory"))}
          onTextChanged={(change) => setQuery(change.text)}
          layout={{ minHeight: 32 }}
        />
      </View>
      <GroupedRow
        title={m(msg("Search"))}
        disabled={busy || scope === null || query.trim().length === 0}
        onPress={() => void search()}
      />
      {hits.map((hit) => (
        <View key={hit.record.id} layout={{ gap: 4, paddingTop: 8, paddingBottom: 8 }}>
          <Text fontSize={14} numberOfLines={0}>
            {memoryRecordSummary({
              text: hit.record.text,
              status: hit.record.status,
              revision: hit.record.revision,
            })}
          </Text>
          <Text fontSize={12} numberOfLines={0}>
            {hit.record.evidence.map((entry) => entry.ref).join(", ")}
          </Text>
          <GroupedRow
            title={m(msg("Forget"))}
            disabled={busy || hit.record.status === "revoked"}
            onPress={() => void forget(hit.record.id)}
          />
        </View>
      ))}
    </GroupedSection>
  );
}

/** The memory review inbox and a scoped memory list for each connected environment. */
export function MemoryScreen() {
  const m = useMessages();
  const { selectedTargets } = useSettingsScopeFilter();
  return (
    <SettingsPage>
      {selectedTargets.length === 0 ? (
        <GroupedSection>
          <GroupedRow
            title={m(msg("Connect to an environment to review its memories."))}
            disabled
          />
        </GroupedSection>
      ) : (
        selectedTargets.map((target) => (
          <MemoryEnvironmentSection
            key={target.environmentId}
            environmentId={target.environmentId}
            environmentLabel={target.label}
            prefixEnvironmentLabel={selectedTargets.length > 1}
          />
        ))
      )}
    </SettingsPage>
  );
}
