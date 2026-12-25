import {
  BOT_ALLOW_QUESTION_ID,
  BOT_ASK_NO,
  BOT_ASK_YES,
  BOT_CHECK_IN_QUESTION_ID,
  type BotAsk,
  type BotHandoverAsk,
  readBotAskAnswer,
} from "@t3tools/contracts/botAsk";
import type { OrchestrationV2UserInputQuestion } from "@t3tools/contracts/orchestrationV2";

/** Sent as the task text once the person has agreed. */
const APPROVED = "approved:";

const TASK_SHORT_LENGTH = 160;

const taskInShort = (task: string): string => {
  const line = task.replaceAll(/\s+/gu, " ").trim();
  return line.length <= TASK_SHORT_LENGTH ? line : `${line.slice(0, TASK_SHORT_LENGTH).trimEnd()}…`;
};

/** What other bots, agents and guests see of the card. */
export const askInShort = (ask: BotAsk): string => {
  switch (ask.type) {
    case "allow":
      return `Asked the person about something ${ask.bot.name} may do. Only they can answer.`;
    case "checkIn":
      return `Asked the person whether ${ask.bot.name} may check in. Only they can answer.`;
    case "handover":
      return `Asked the person about giving ${ask.to.name} a task. Only they can answer.`;
  }
};

/** Undefined for a plain task. */
export const approvedRequestIn = (task: string): string | undefined => {
  const text = task.trim();
  return text.startsWith(APPROVED) && !/\s/u.test(text) ? text.slice(APPROVED.length) : undefined;
};

export function questionsOf(ask: BotAsk): ReadonlyArray<OrchestrationV2UserInputQuestion> {
  if (ask.type === "allow") {
    return [
      {
        id: BOT_ALLOW_QUESTION_ID,
        header: ask.bot.name,
        question: `Let ${ask.bot.name} do this without asking you? “${ask.what}”`,
        options: [
          {
            label: "Yes",
            description: `You can take this back under “What ${ask.bot.name} knows”.`,
            value: BOT_ASK_YES,
          },
          {
            label: "No",
            description: `${ask.bot.name} keeps asking you first.`,
            value: BOT_ASK_NO,
          },
        ],
        allowCustomAnswer: false,
      },
    ];
  }
  if (ask.type === "checkIn") {
    return [
      {
        id: BOT_CHECK_IN_QUESTION_ID,
        header: ask.bot.name,
        question: `Shall ${ask.bot.name} write to you first, ${ask.words}? “${ask.what}”`,
        options: [
          {
            label: "Yes",
            description: `You can stop it any time under “What ${ask.bot.name} knows”.`,
            value: BOT_ASK_YES,
          },
          {
            label: "No",
            description: `${ask.bot.name} will not ask again this week.`,
            value: BOT_ASK_NO,
          },
        ],
        allowCustomAnswer: false,
      },
    ];
  }
  const { from, to } = ask;
  const keep = {
    label: `Keep with ${from.name}`,
    description: `${from.name} does it alone. ${to.name} is told nothing.`,
    value: BOT_ASK_NO,
  };
  const header = `${from.name} → ${to.name}`;
  return ask.points.map((point) => {
    const about = `${from.name} wants ${to.name} to do this: “${point.kind === "medicine" ? ask.task : taskInShort(ask.task)}”`;
    if (point.kind === "medicine") {
      return {
        id: point.id,
        header,
        question: `${about}\n\nIt is about medicine, so you decide. You can also type what ${to.name} has to know.`,
        options: [
          {
            label: "Hand it over",
            description: `${to.name} gets the task as it is written here.`,
            value: BOT_ASK_YES,
          },
          keep,
        ],
        allowCustomAnswer: true,
      };
    }
    if (point.line === undefined) {
      return {
        id: point.id,
        header,
        question: `${about}\n\nSomething private may matter for it. Type what ${to.name} may know, without names or reasons, or keep it with ${from.name}.`,
        options: [keep],
        allowCustomAnswer: true,
      };
    }
    return {
      id: point.id,
      header,
      question: `${about}\n\n${from.name} will tell ${to.name}: “${point.line}” You can also type other words for it.`,
      options: [
        {
          label: "OK",
          description: `${to.name} hears only this, now and for tasks like it.`,
          value: BOT_ASK_YES,
        },
        keep,
      ],
      allowCustomAnswer: true,
    };
  });
}

export function handoverReply(
  ask: BotHandoverAsk,
  requestId: string,
  answers: Readonly<Record<string, unknown>>,
): { readonly text: string; readonly summary: string } {
  const task = taskInShort(ask.task);
  const isKept = ask.points.some(({ id }) => readBotAskAnswer(answers[id])?.type === "no");
  return isKept
    ? {
        text: `The person wants you to do this yourself instead of handing it to ${ask.to.name}: "${task}". Nothing was sent. Do it now.`,
        summary: `Stays with ${ask.from.name}`,
      }
    : {
        text: `The person said yes to handing this to ${ask.to.name}: "${task}". Send it now with the same tool to the same bot, and put exactly ${APPROVED}${requestId} where the task text goes. The approved task, its limits and what the person added are filled in for you.`,
        summary: `Can go to ${ask.to.name}`,
      };
}
