import type { AgentProfileId } from "@t3tools/contracts/agentProfile";
import {
  BOT_SKILL_NAME_MAX_LENGTH,
  BOT_SKILL_USE_MAX_LENGTH,
} from "@t3tools/contracts/logosMemory";
import {
  BOT_SKILL_TEXT_MAX_LENGTH,
  type BotSkill,
  type BotSkillSaveInput,
} from "@t3tools/contracts/botMind";
import { type M, msg } from "gt-i18n";

export type BotSkillDraft = Required<
  Pick<BotSkillSaveInput, "name" | "description" | "text" | "locked">
>;

/** What the person adds is theirs until they say otherwise. */
export const botSkillDraft = (skill: BotSkill | null): BotSkillDraft =>
  skill === null
    ? { name: "", description: "", text: "", locked: true }
    : {
        name: skill.name,
        description: skill.description,
        text: skill.text,
        locked: skill.locked === true,
      };

const FILE = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/u;

const fileField = (front: string, key: string): string => {
  const value = new RegExp(`^${key}:[ \\t]*(.*(?:\\r?\\n[ \\t]+.*)*)`, "mu").exec(front)?.[1] ?? "";
  return value
    .replace(/^[>|][+-]?/u, "")
    .replaceAll(/\s+/gu, " ")
    .trim()
    .replace(/^(["'])(.*)\1$/u, "$2");
};

/** The draft with these steps. A pasted SKILL.md fills in its name and use as well. */
export function withSkillText(draft: BotSkillDraft, text: string): BotSkillDraft {
  const [, front, steps] = FILE.exec(text) ?? [];
  if (front === undefined || steps === undefined) return { ...draft, text };
  const name = fileField(front, "name").replaceAll("-", " ").slice(0, BOT_SKILL_NAME_MAX_LENGTH);
  const description = fileField(front, "description").slice(0, BOT_SKILL_USE_MAX_LENGTH);
  return {
    ...draft,
    name: name.trim() || draft.name,
    description: description.trim() || draft.description,
    text: steps.trim(),
  };
}

/** As a SKILL.md, which other agents read too. */
export const botSkillFile = ({ name, description, text }: BotSkillDraft): string =>
  [
    "---",
    `name: ${name
      .toLowerCase()
      .replaceAll(/[^\p{L}\p{N}]+/gu, "-")
      .replaceAll(/^-|-$/gu, "")}`,
    `description: "${description.replaceAll(/["\\]/gu, "'")}"`,
    "---",
    "",
    text,
    "",
  ].join("\n");

export const isBotSkillReady = ({ name, description, text }: BotSkillDraft): boolean =>
  [name, description, text].every((words) => words.trim() !== "");

export const botSkillTooLong = ({ text }: BotSkillDraft, resolve: M): string | null =>
  text.trim().length <= BOT_SKILL_TEXT_MAX_LENGTH
    ? null
    : resolve(
        msg`The steps are too long. Keep them under ${{ count: BOT_SKILL_TEXT_MAX_LENGTH }} characters.`,
      );

export const botSkillSave = (
  profileId: AgentProfileId,
  skill: BotSkill | null,
  draft: BotSkillDraft,
  state: BotSkillSaveInput["state"],
): BotSkillSaveInput => ({
  profileId,
  ...(skill === null ? {} : { entryId: skill.id }),
  name: draft.name.trim(),
  description: draft.description.trim(),
  text: draft.text.trim(),
  locked: draft.locked,
  state,
});

export function botSkillNote({ state, locked }: BotSkill, resolve: M): string | null {
  if (state === "proposed") return resolve(msg("New. Keep it?"));
  if (state === "away") return resolve(msg("Not in use"));
  return locked === true ? resolve(msg("Only you change this")) : null;
}

export const botSkillTaught = ({ taught }: BotSkill, resolve: M): string | null =>
  taught.length === 0
    ? null
    : resolve(msg`Learned from: ${{ quotes: taught.map((quote) => `“${quote}”`).join(" ") }}`);

export const botSkillForgetQuestion = ({ name }: BotSkill, resolve: M): string =>
  resolve(msg`Forget how to do “${{ name }}”? You cannot undo this.`);
