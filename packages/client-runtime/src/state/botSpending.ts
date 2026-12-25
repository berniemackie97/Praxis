import type { BotDailySpend } from "@t3tools/contracts/agentProfile";
import { formatUsd } from "@t3tools/shared/usageFormat";
import * as DateTime from "effect/DateTime";
import { type M, msg } from "gt-i18n";

/** A new limit starts the day over, so an old notice goes away with it. */
export function readBotLimit(text: string): BotDailySpend | null | "invalid" {
  if (text.trim() === "") return null;
  // "1,000" is refused: it is a thousand to some people and one to others.
  const typed = /^\$?(\d+(?:[.,]\d{1,2})?)$/.exec(text.trim())?.[1];
  const limitUsd = Number(typed?.replace(",", "."));
  return limitUsd > 0 ? { limitUsd } : "invalid";
}

/** While the limit stops the bot. After "Not today" its chat stays quiet, and editing the bot still offers more. */
export function botSpendNotice(
  name: string,
  dailySpend: BotDailySpend | undefined,
  resolve: M,
): { readonly text: string; readonly more: string; readonly declined: boolean } | null {
  const stopped = dailySpend?.stopped;
  if (dailySpend === undefined || stopped === undefined || stopped.answer === "more") return null;
  // oxlint-disable-next-line effecttsgo/global-date -- The clients call this while they draw.
  if (DateTime.toEpochMillis(stopped.until) <= Date.now()) return null;
  const [used, limit] = [formatUsd(stopped.usedUsd), formatUsd(stopped.limitUsd)];
  return {
    text: stopped.guessed
      ? resolve(
          msg`${{ name }} starts nothing more by itself today. By a rough guess ${{ used }} of ${{ limit }} is used or under way, and the next job would go over.`,
        )
      : resolve(
          msg`${{ name }} starts nothing more by itself today. About ${{ used }} of ${{ limit }} is used or under way, and the next job would go over.`,
        ),
    more: resolve(msg`Allow ${{ amount: formatUsd(dailySpend.limitUsd) }} more today`),
    declined: stopped.answer === "no",
  };
}

export const botSpendAnswer = (
  { limitUsd, stopped }: BotDailySpend,
  answer: "more" | "no",
): BotDailySpend => ({
  limitUsd,
  ...(stopped === undefined
    ? {}
    : {
        stopped: {
          ...stopped,
          limitUsd: stopped.limitUsd + (answer === "more" ? limitUsd : 0),
          answer,
        },
      }),
});

export const botLimitNote = (limit: string, resolve: M): string =>
  resolve(
    readBotLimit(limit) === "invalid"
      ? msg`Type an amount such as 5 or 2.50, or leave it empty for no limit.`
      : msg`Counted at list prices, even if you pay a flat fee. At the limit it starts nothing by itself until tomorrow. You can always chat, and check-ins you said yes to still come.`,
  );
