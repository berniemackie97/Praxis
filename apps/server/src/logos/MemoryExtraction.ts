import type {
  AgentProfileId,
  MemoryEvidence,
  MemoryKind,
  MemoryScope,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";

/**
 * Conservative, propose-only extraction. It reads what the user explicitly asked to keep and
 * nothing else: no model, no inference from the assistant's reply, no write. Everything it finds
 * becomes a pending proposal, and a person still accepts it.
 */

export interface MemoryExtractionMessage {
  readonly id: string;
  readonly role: "user" | "assistant" | "system";
  readonly text: string;
}

export interface MemoryExtractionInput {
  readonly threadId: ThreadId;
  readonly turnId: string;
  readonly projectId?: ProjectId | undefined;
  readonly profileId?: AgentProfileId | undefined;
  readonly messages: ReadonlyArray<MemoryExtractionMessage>;
}

export interface ExtractedMemory {
  readonly kind: MemoryKind;
  readonly text: string;
  readonly scope: MemoryScope;
  readonly evidence: ReadonlyArray<MemoryEvidence>;
  readonly confidence: number;
  readonly importance: number;
}

export const MEMORY_EXTRACTION_MAX_PER_TURN = 5;
const MAX_TEXT = 500;
const MIN_TEXT = 8;

const RULES: ReadonlyArray<{
  readonly pattern: RegExp;
  readonly kind: MemoryKind;
  readonly confidence: number;
  readonly importance: number;
  readonly projectScoped?: boolean;
  readonly botScoped?: boolean;
  readonly render?: (match: RegExpMatchArray) => string;
}> = [
  {
    pattern: /^(?:please\s+)?remember(?:\s+that)?\s*[:,]?\s+(.+)$/i,
    kind: "semantic.fact",
    confidence: 0.7,
    importance: 0.7,
  },
  {
    pattern: /^note(?:\s+that)?\s*[:,]?\s+(.+)$/i,
    kind: "semantic.fact",
    confidence: 0.6,
    importance: 0.6,
  },
  {
    pattern: /^keep\s+in\s+mind(?:\s+that)?\s*[:,]?\s+(.+)$/i,
    kind: "semantic.fact",
    confidence: 0.55,
    importance: 0.5,
  },
  {
    pattern: /^my\s+([a-z][a-z ]{1,40})\s+is\s+(.+)$/i,
    kind: "semantic.profile",
    confidence: 0.6,
    importance: 0.6,
    render: ([, field, value]) =>
      `My ${field!.trim().toLowerCase()} is ${stripEnd(value!.trim())}.`,
  },
  {
    pattern: /^i\s+(always|never)\s+(.+)$/i,
    kind: "procedural.rule",
    confidence: 0.5,
    importance: 0.5,
    render: ([, adverb, rule]) => `I ${adverb!.toLowerCase()} ${stripEnd(rule!.trim())}.`,
  },
  {
    pattern: /^for\s+this\s+project\s*[:,]?\s+(.+)$/i,
    kind: "semantic.fact",
    confidence: 0.6,
    importance: 0.6,
    projectScoped: true,
  },
  {
    pattern: /^for\s+(?:this\s+bot|yourself)\s*[:,]?\s+(.+)$/i,
    kind: "procedural.rule",
    confidence: 0.55,
    importance: 0.55,
    botScoped: true,
  },
];

const stripEnd = (text: string): string => text.replace(/[.!]+$/, "");
const normalize = (text: string): string => text.replaceAll(/\s+/g, " ").trim();

/** Not a claim to keep: a question, code, a link, markup, or text that would not survive recall. */
const isRejectedFact = (fact: string): boolean =>
  fact.length < MIN_TEXT ||
  fact.length > MAX_TEXT ||
  fact.endsWith("?") ||
  fact.includes("\n") ||
  fact.includes("```") ||
  fact.includes("<") ||
  fact.includes(">") ||
  /https?:\/\//i.test(fact);

const candidateFor = (
  input: MemoryExtractionInput,
  message: MemoryExtractionMessage,
  rule: (typeof RULES)[number],
  match: RegExpMatchArray,
): ExtractedMemory | null => {
  const text = normalize(rule.render === undefined ? match[1]! : rule.render(match));
  if (isRejectedFact(text)) return null;
  const projectScoped = rule.projectScoped === true;
  const botScoped = rule.botScoped === true;
  if (projectScoped && input.projectId === undefined) return null;
  if (botScoped && input.profileId === undefined) return null;
  return {
    kind: rule.kind,
    text,
    scope: projectScoped
      ? { kind: "project", projectId: input.projectId! }
      : botScoped
        ? { kind: "bot", profileId: input.profileId! }
        : { kind: "personal" },
    evidence: [
      {
        kind: "message",
        ref: `${input.threadId}/${message.id}`,
        quote: Array.from(normalize(message.text)).slice(0, 200).join(""),
      },
    ],
    confidence: rule.confidence,
    importance: rule.importance,
  };
};

/**
 * One pass over the turn's user messages in order, first rule per message, deduplicated by text.
 * The turn id is the idempotency key the proposal store enforces.
 */
export function extractMemoryCandidates(
  input: MemoryExtractionInput,
): ReadonlyArray<ExtractedMemory> {
  const seen = new Set<string>();
  const extracted: Array<ExtractedMemory> = [];
  for (const message of input.messages) {
    if (message.role !== "user") continue;
    const text = normalize(message.text);
    if (text.startsWith("/")) continue;
    for (const rule of RULES) {
      const match = text.match(rule.pattern);
      if (match === null) continue;
      const candidate = candidateFor(input, message, rule, match);
      if (candidate === null) break;
      const key = candidate.text.toLowerCase();
      if (seen.has(key)) break;
      seen.add(key);
      extracted.push(candidate);
      break;
    }
    if (extracted.length >= MEMORY_EXTRACTION_MAX_PER_TURN) break;
  }
  return extracted;
}
