import { AgentProfileId, type MemoryId, ProjectId } from "@t3tools/contracts";
import { CheckIcon, HistoryIcon, RefreshCwIcon, SearchIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { T, useGT, Var } from "gt-react";

import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import {
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "../components/settings/settingsLayout";
import { Textarea } from "../components/ui/textarea";
import { usePrimaryEnvironmentId } from "../state/environments";
import { useLogosMemory } from "./useLogosMemory";

type ScopeKind = "personal" | "project" | "bot";

const SCOPE_KINDS: ReadonlyArray<ScopeKind> = ["personal", "project", "bot"];

/**
 * The Logos memory inbox and a scoped view of what memory holds. Presentation only: proposals,
 * scope filtering, revision history and revocation are all decided by the server.
 */
export function MemorySettings() {
  const gt = useGT();
  const environmentId = usePrimaryEnvironmentId();
  const memory = useLogosMemory(environmentId);
  const [scopeKind, setScopeKind] = useState<ScopeKind>("personal");
  const [scopeRef, setScopeRef] = useState("");
  const [query, setQuery] = useState("");
  const [rejectReason, setRejectReason] = useState("");
  const [forgetReason, setForgetReason] = useState("");
  const [correcting, setCorrecting] = useState<{
    readonly id: MemoryId;
    readonly text: string;
  } | null>(null);

  const scopeReady = scopeKind === "personal" || scopeRef.trim().length > 0;
  const scope =
    scopeKind === "personal"
      ? ({ kind: "personal" } as const)
      : scopeKind === "project"
        ? ({ kind: "project", projectId: ProjectId.make(scopeRef.trim()) } as const)
        : ({ kind: "bot", profileId: AgentProfileId.make(scopeRef.trim()) } as const);

  const search = () => {
    if (!scopeReady || query.trim().length === 0) return;
    void memory.search({ query: query.trim(), scope });
  };

  return (
    <SettingsPageContainer>
      {memory.error === null ? null : (
        <p role="alert" className="px-3 text-sm text-destructive-foreground sm:px-4">
          {memory.error}
        </p>
      )}

      <SettingsSection
        id="memory-review"
        title={<T>Memory review</T>}
        description={
          <T>
            Proposed memories wait here. Nothing enters an agent's recall until you accept it;
            rejecting keeps the proposal's tombstone with your reason.
          </T>
        }
        headerAction={
          <Button
            size="sm"
            variant="outline"
            disabled={environmentId === null || memory.busy}
            onClick={() => void memory.refreshProposals()}
          >
            <RefreshCwIcon />
            <T>Refresh</T>
          </Button>
        }
      >
        {environmentId === null ? (
          <SettingsRow
            title={<T>No environment connected</T>}
            description={<T>Connect to an environment to review its memories.</T>}
          />
        ) : memory.proposals.length === 0 ? (
          <SettingsRow
            title={<T>Nothing to review</T>}
            description={
              <T>
                Agents and finished turns propose memories; each one appears here before it can be
                remembered.
              </T>
            }
          />
        ) : (
          memory.proposals.map((proposal) => (
            <div key={proposal.id} className="flex flex-col gap-2 border-t px-3 py-3 sm:px-4">
              <p className="text-sm text-foreground">{proposal.text}</p>
              <p className="text-xs text-muted-foreground">
                {gt`${{ kind: proposal.kind }} · ${{ scope: proposal.scope.kind }} · proposed by ${{ source: proposal.source }}`}
              </p>
              <p className="text-xs text-muted-foreground">
                <T>Evidence:</T> {proposal.evidence.map((entry) => entry.ref).join(", ")}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={memory.busy}
                  onClick={() => void memory.review(proposal.id, "accept")}
                >
                  <CheckIcon />
                  <T>Accept</T>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={memory.busy}
                  onClick={() =>
                    void memory.review(
                      proposal.id,
                      "reject",
                      rejectReason.trim() === "" ? undefined : rejectReason.trim(),
                    )
                  }
                >
                  <XIcon />
                  <T>Reject</T>
                </Button>
              </div>
            </div>
          ))
        )}
        {memory.proposals.length === 0 ? null : (
          <div className="flex flex-col gap-1.5 border-t px-3 py-3 sm:px-4">
            <Label htmlFor="memory-reject-reason">
              <T>Rejection reason (optional)</T>
            </Label>
            <Input
              id="memory-reject-reason"
              value={rejectReason}
              onChange={(event) => setRejectReason(event.target.value)}
            />
          </div>
        )}
      </SettingsSection>

      <SettingsSection
        id="memory-records"
        title={<T>Memory</T>}
        description={
          <T>
            Search one scope at a time. A bot sees its own memory, its project and its parent's only
            when granted; the owner sees every scope.
          </T>
        }
      >
        <div className="grid gap-3 border-t px-3 py-3 sm:grid-cols-[10rem_1fr] sm:px-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="memory-scope-kind">
              <T>Scope</T>
            </Label>
            <Select value={scopeKind} onValueChange={(value) => setScopeKind(value as ScopeKind)}>
              <SelectTrigger id="memory-scope-kind" size="sm">
                <SelectValue>{scopeKind}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="start" alignItemWithTrigger={false}>
                {SCOPE_KINDS.map((kind) => (
                  <SelectItem key={kind} value={kind}>
                    {kind}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            {scopeKind === "personal" ? null : (
              <>
                <Label htmlFor="memory-scope-ref">
                  {scopeKind === "project" ? <T>Project id</T> : <T>Bot profile id</T>}
                </Label>
                <Input
                  id="memory-scope-ref"
                  value={scopeRef}
                  onChange={(event) => setScopeRef(event.target.value)}
                />
              </>
            )}
            <Label htmlFor="memory-query">
              <T>Search memory</T>
            </Label>
            <div className="flex gap-2">
              <Input
                id="memory-query"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") search();
                }}
              />
              <Button
                size="sm"
                variant="outline"
                disabled={!scopeReady || memory.busy}
                onClick={search}
              >
                <SearchIcon />
                <T>Search</T>
              </Button>
            </div>
          </div>
        </div>

        {memory.hits.length === 0 ? (
          <SettingsRow
            title={<T>No matching memories</T>}
            description={<T>Only active, evidence-backed records in the selected scope appear.</T>}
          />
        ) : (
          memory.hits.map((hit) => (
            <div key={hit.record.id} className="flex flex-col gap-2 border-t px-3 py-3 sm:px-4">
              <p className="text-sm text-foreground">{hit.record.text}</p>
              <p className="text-xs text-muted-foreground">
                <T>
                  <Var>{hit.record.status}</Var> · revision <Var>{hit.record.revision}</Var> ·{" "}
                  <Var>{hit.record.kind}</Var>
                </T>
              </p>
              <p className="text-xs text-muted-foreground">
                <T>Evidence:</T> {hit.record.evidence.map((entry) => entry.ref).join(", ")}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void memory.readHistory(hit.record.id)}
                >
                  <HistoryIcon />
                  <T>History</T>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={hit.record.status === "revoked"}
                  onClick={() => setCorrecting({ id: hit.record.id, text: hit.record.text })}
                >
                  <T>Correct</T>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={hit.record.status === "revoked" || memory.busy}
                  onClick={() =>
                    void memory.forget({
                      memoryId: hit.record.id,
                      reason:
                        forgetReason.trim() === ""
                          ? "Forgotten from the memory inbox."
                          : forgetReason.trim(),
                    })
                  }
                >
                  <XIcon />
                  <T>Forget</T>
                </Button>
              </div>
            </div>
          ))
        )}

        <div className="flex flex-col gap-1.5 border-t px-3 py-3 sm:px-4">
          <Label htmlFor="memory-forget-reason">
            <T>Forget reason</T>
          </Label>
          <Input
            id="memory-forget-reason"
            value={forgetReason}
            onChange={(event) => setForgetReason(event.target.value)}
          />
        </div>

        {correcting === null ? null : (
          <div className="flex flex-col gap-2 border-t px-3 py-3 sm:px-4">
            <Label htmlFor="memory-corrected-text">
              <T>Corrected memory</T>
            </Label>
            <Textarea
              id="memory-corrected-text"
              value={correcting.text}
              onChange={(event) => setCorrecting({ id: correcting.id, text: event.target.value })}
            />
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={memory.busy || correcting.text.trim().length === 0}
                onClick={() => {
                  void memory
                    .correct({
                      memoryId: correcting.id,
                      text: correcting.text.trim(),
                      reason: "Corrected from the memory inbox.",
                    })
                    .then(() => setCorrecting(null));
                }}
              >
                <CheckIcon />
                <T>Save correction</T>
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setCorrecting(null)}>
                <T>Cancel</T>
              </Button>
            </div>
          </div>
        )}

        {memory.history === null ? null : (
          <div className="flex flex-col gap-2 border-t px-3 py-3 sm:px-4">
            <p className="text-sm font-medium text-foreground">
              <T>Revision history</T>
            </p>
            {memory.history.revisions.map((revision) => (
              <div key={revision.revision} className="text-xs text-muted-foreground">
                <span className="font-medium text-foreground">
                  <T>
                    Revision <Var>{revision.revision}</Var>
                  </T>
                </span>{" "}
                · {revision.actor}
                {revision.reason === undefined ? null : <> · {revision.reason}</>}
                <p className="text-sm text-foreground">{revision.text}</p>
              </div>
            ))}
          </div>
        )}
      </SettingsSection>
    </SettingsPageContainer>
  );
}
