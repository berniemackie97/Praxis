import { type AgentProfileId, agentProfileNameKey } from "@t3tools/contracts/agentProfile";
import {
  BOT_RULES_MAX,
  BotMindError,
  type BotSkill,
  type BotSkillSaveInput,
} from "@t3tools/contracts/botMind";
import {
  type BotSkillTraits,
  MEMORY_EVIDENCE_MAX,
  type MemoryEvidence,
  type MemoryId,
  type MemoryRecord,
} from "@t3tools/contracts/logosMemory";
import { RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import * as LogosMemoryService from "./LogosMemoryService.ts";
import { isUnsafeSkill } from "./skillScan.ts";

/** Jobs a bot wrote down how to do. Each is a memory in the bot's own scope. */

const PUT_AWAY_AFTER = Duration.days(90);

interface HeldSkill {
  readonly record: MemoryRecord;
  readonly skill: BotSkillTraits;
}

const heldSkills = Effect.fn("botSkills.held")(function* (profileId: AgentProfileId) {
  const memory = yield* LogosMemoryService.LogosMemoryService;
  const records = yield* memory.minds([profileId], { skills: true });
  return records.flatMap((record): ReadonlyArray<HeldSkill> => {
    const skill = record.mind?.skill;
    return skill === undefined ? [] : [{ record, skill }];
  });
});

export const skillsOf = Effect.fn("botSkills.of")(function* (profileId: AgentProfileId) {
  const memory = yield* LogosMemoryService.LogosMemoryService;
  const held = yield* heldSkills(profileId);
  const shown = yield* memory.shownIn(held.map(({ record }) => record.id));
  return held.map(({ record, skill: { before, ...skill } }): BotSkill => {
    return {
      id: record.id,
      ...skill,
      text: record.text,
      revision: record.revision,
      taught: record.evidence.flatMap(({ quote }) => quote ?? []),
      canUndo: before !== undefined,
      usedIn: (shown.get(record.id) ?? []).map((use) => ({
        threadId: ThreadId.make(use.threadId),
        runId: RunId.make(use.turnId),
      })),
      updatedAt: record.updatedAt,
    };
  });
});

type Words = Pick<BotSkillTraits, "name" | "description"> & { readonly text: string };

const write = (
  words: Words,
  change: Pick<BotSkillTraits, "state" | "locked" | "before">,
  by: {
    readonly author: "owner" | "agent";
    readonly evidence: ReadonlyArray<MemoryEvidence>;
  },
): LogosMemoryService.MindWrite => {
  const { text, name, description } = words;
  return {
    text,
    mind: {
      part: "skill",
      skill: {
        name,
        description,
        state: change.state,
        locked: change.locked,
        before: change.before,
      },
    },
    private: false,
    author: by.author,
    actor: by.author === "owner" ? "owner" : "learning",
    evidence: by.evidence,
  };
};

const beforeChange = (
  { record, skill }: HeldSkill,
  { text, description }: Words,
): BotSkillTraits["before"] =>
  text === record.text && description === skill.description
    ? skill.before
    : { text: record.text, description: skill.description };

export const sameName = (left: string, right: string) =>
  agentProfileNameKey(left) === agentProfileNameKey(right);

export const saveSkill = Effect.fn("botSkills.save")(function* (input: BotSkillSaveInput) {
  const { profileId, entryId, name, description, text, state, locked } = input;
  const memory = yield* LogosMemoryService.LogosMemoryService;
  const held = yield* heldSkills(profileId);
  const old = held.find(({ record }) => record.id === entryId);
  if (entryId !== undefined && old === undefined) {
    return yield* new BotMindError({ reason: "not-found" });
  }
  if (held.some((other) => other !== old && sameName(other.skill.name, name))) {
    return yield* new BotMindError({ reason: "name-taken" });
  }
  const others = held.filter((other) => other !== old && other.skill.state !== "away");
  if (state === "on" && others.length >= BOT_RULES_MAX) {
    return yield* new BotMindError({ reason: "full" });
  }
  // Putting one away must always work.
  if (state === "on" && isUnsafeSkill(name, description, text)) {
    return yield* new BotMindError({ reason: "unsafe" });
  }
  const words = { name, description, text };
  if (old === undefined) {
    const evidence = [{ kind: "manual", ref: "Added by the person" }] as const;
    yield* memory.keep(profileId, write(words, { state, locked }, { author: "owner", evidence }));
    return;
  }
  const saved = yield* memory.rewrite(
    old.record,
    write(
      words,
      { state, locked: locked ?? old.skill.locked, before: beforeChange(old, words) },
      { author: "owner", evidence: old.record.evidence },
    ),
  );
  if (saved._tag === "None") return yield* new BotMindError({ reason: "not-found" });
});

export const undoSkill = Effect.fn("botSkills.undo")(function* (
  profileId: AgentProfileId,
  entryId: MemoryId,
) {
  const memory = yield* LogosMemoryService.LogosMemoryService;
  const old = (yield* heldSkills(profileId)).find(({ record }) => record.id === entryId);
  if (old?.skill.before === undefined) return yield* new BotMindError({ reason: "not-found" });
  const words = { name: old.skill.name, ...old.skill.before };
  const saved = yield* memory.rewrite(
    old.record,
    write(
      words,
      { ...old.skill, before: beforeChange(old, words) },
      { author: "owner", evidence: old.record.evidence },
    ),
  );
  if (saved._tag === "None") return yield* new BotMindError({ reason: "not-found" });
});

/** Undefined when there is no such skill in use, or its text is unsafe. */
export const readSkill = Effect.fn("botSkills.read")(function* (input: {
  readonly profileId: AgentProfileId;
  readonly name: string;
  readonly threadId: ThreadId;
  readonly runId: RunId;
}) {
  const { profileId, name, threadId, runId } = input;
  const memory = yield* LogosMemoryService.LogosMemoryService;
  const found = (yield* heldSkills(profileId)).find(
    ({ skill }) => skill.state === "on" && sameName(skill.name, name),
  );
  if (found === undefined) return undefined;
  const { record, skill } = found;
  if (isUnsafeSkill(skill.name, skill.description, record.text)) return undefined;
  yield* memory.markShown({ profileId, memoryIds: [record.id], threadId, turnId: runId });
  return record.text;
});

export type FoundSkill = Words & {
  /** Set when it is a better version of one the bot has. */
  readonly better?: Pick<BotSkill, "id" | "revision"> | undefined;
  readonly evidence: ReadonlyArray<MemoryEvidence>;
};

/** A new one waits for the person. A better version of one they kept is used at once. */
export const keepFoundSkill = Effect.fn("botSkills.keepFound")(function* (
  profileId: AgentProfileId,
  found: FoundSkill,
) {
  const memory = yield* LogosMemoryService.LogosMemoryService;
  const held = yield* heldSkills(profileId);
  if (found.better === undefined) {
    if (held.some(({ skill }) => sameName(skill.name, found.name))) return;
    yield* memory.keep(
      profileId,
      write(found, { state: "proposed" }, { author: "agent", evidence: found.evidence }),
    );
    return;
  }
  const { id, revision } = found.better;
  const old = held.find(({ record }) => record.id === id && record.revision === revision);
  if (old === undefined) return;
  const words = { ...found, name: old.skill.name };
  const taughtBefore = old.record.evidence.slice(0, MEMORY_EVIDENCE_MAX - found.evidence.length);
  yield* memory.rewrite(
    old.record,
    write(
      words,
      { state: old.skill.state, before: beforeChange(old, words) },
      { author: "agent", evidence: [...taughtBefore, ...found.evidence] },
    ),
  );
});

export const putAwayUnused = Effect.fn("botSkills.putAwayUnused")(function* (
  profileId: AgentProfileId,
  now: DateTime.Utc,
) {
  const memory = yield* LogosMemoryService.LogosMemoryService;
  const longAgo = DateTime.subtractDuration(now, PUT_AWAY_AFTER);
  const quiet = (yield* heldSkills(profileId)).filter(
    ({ record, skill }) =>
      skill.state === "on" &&
      skill.locked !== true &&
      DateTime.isLessThan(record.updatedAt, longAgo),
  );
  const shown = yield* memory.shownIn(quiet.map(({ record }) => record.id));
  for (const { record, skill } of quiet) {
    if ((shown.get(record.id) ?? []).some(({ at }) => DateTime.isGreaterThan(at, longAgo)))
      continue;
    yield* memory.rewrite(
      record,
      write(
        { ...skill, text: record.text },
        { ...skill, state: "away" },
        { author: record.author ?? "owner", evidence: record.evidence },
      ),
    );
  }
});
