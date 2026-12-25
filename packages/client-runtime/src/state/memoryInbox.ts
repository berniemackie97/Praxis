import { AgentProfileId } from "@t3tools/contracts/agentProfile";
import type { MemoryProposal, MemoryScope } from "@t3tools/contracts/logosMemory";
import { ProjectId } from "@t3tools/contracts/baseSchemas";

export type MemoryScopeChoice = "personal" | "project" | "bot";

/**
 * The scope a filter names, or null while its id is empty. Personal needs no id; the other two
 * are exactly one id, trimmed, so a stray space never silently addresses another scope.
 */
export function memoryScopeFor(choice: MemoryScopeChoice, ref: string): MemoryScope | null {
  if (choice === "personal") return { kind: "personal" };
  const id = ref.trim();
  if (id.length === 0) return null;
  return choice === "project"
    ? { kind: "project", projectId: ProjectId.make(id) }
    : { kind: "bot", profileId: AgentProfileId.make(id) };
}

/** Only pending proposals are reviewable; the server's newest-first order is kept. */
export function pendingMemoryProposals(
  proposals: ReadonlyArray<MemoryProposal>,
): ReadonlyArray<MemoryProposal> {
  return proposals.filter((proposal) => proposal.status === "pending");
}

/** A row's evidence as short refs: deduplicated, capped, and honest about what was left out. */
export function memoryEvidenceSummary(proposal: MemoryProposal, max = 3): string {
  const refs = [...new Set(proposal.evidence.map((entry) => entry.ref))];
  const shown = refs.slice(0, max).join(", ");
  return refs.length > max ? `${shown} +${refs.length - max}` : shown;
}

/** One line naming what a memory is, for a list that has no room for a full card. */
export function memoryRecordSummary(input: {
  readonly text: string;
  readonly status: string;
  readonly revision: number;
}): string {
  return `[${input.status} · r${input.revision}] ${input.text}`;
}
