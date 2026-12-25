import { useAtomValue } from "@effect/atom-react";
import { botSpendAnswer, botSpendNotice } from "@t3tools/client-runtime/state/bot-spending";
import type { AgentProfileSummary, EnvironmentId } from "@t3tools/contracts";
import { T, useMessages } from "gt-react";
import { useState } from "react";
import { Button } from "../components/ui/button";
import { agentProfilesUpdateCommand } from "../state/agentProfiles";
import { useAgentProfiles } from "./useAgentProfiles";

export function BotSpendNotice(props: {
  readonly bot: Pick<AgentProfileSummary, "id" | "name" | "dailySpend">;
  readonly environmentId: EnvironmentId;
  readonly inChat?: boolean;
}) {
  const { bot, environmentId, inChat = false } = props;
  const { dailySpend } = bot;
  const m = useMessages();
  const allowed = useAtomValue(agentProfilesUpdateCommand.permissionAtom(environmentId));
  const { update, error } = useAgentProfiles(environmentId);
  const [busy, setBusy] = useState(false);
  const notice = botSpendNotice(bot.name, dailySpend, m);
  if (notice === null || dailySpend === undefined || (inChat && notice.declined)) return null;
  const answer = async (given: "more" | "no") => {
    setBusy(true);
    await update({ profileId: bot.id, dailySpend: botSpendAnswer(dailySpend, given) });
    setBusy(false);
  };
  return (
    <div role="status" className="mt-2 flex flex-wrap items-center text-xs text-muted-foreground">
      <span className="min-w-0 py-1 pe-1 wrap-anywhere">{notice.text}</span>
      {allowed ? (
        <>
          <Button
            size="compact"
            variant="ghost-muted"
            disabled={busy}
            onClick={() => void answer("more")}
          >
            {notice.more}
          </Button>
          {notice.declined ? null : (
            <Button
              size="compact"
              variant="ghost-muted"
              disabled={busy}
              onClick={() => void answer("no")}
            >
              <T>Not today</T>
            </Button>
          )}
        </>
      ) : null}
      {error === null ? null : (
        <span role="alert" className="text-destructive">
          {error}
        </span>
      )}
    </div>
  );
}
