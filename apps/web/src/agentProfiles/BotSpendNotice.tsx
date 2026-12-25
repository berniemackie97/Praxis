import { useAtomValue } from "@effect/atom-react";
import { botSpendAnswer, botSpendNotice } from "@t3tools/client-runtime/state/bot-spending";
import type { AgentProfileId } from "@t3tools/contracts/agentProfile";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useMessages } from "gt-react";
import { useState } from "react";
import { Button } from "../components/ui/button";
import { agentProfilesUpdateCommand } from "../state/agentProfiles";
import { useAgentProfiles } from "./useAgentProfiles";

export function BotSpendNotice(props: {
  readonly bot: { readonly profileId: AgentProfileId; readonly name: string };
  readonly environmentId: EnvironmentId;
  readonly inChat?: boolean;
}) {
  const {
    bot: { profileId, name },
    environmentId,
    inChat = false,
  } = props;
  const m = useMessages();
  const allowed = useAtomValue(agentProfilesUpdateCommand.permissionAtom(environmentId));
  const { profiles, update, error } = useAgentProfiles(environmentId);
  const [busy, setBusy] = useState(false);
  const dailySpend = profiles.find(({ id }) => id === profileId)?.dailySpend;
  const notice = botSpendNotice(name, dailySpend, m);
  if (notice === null || dailySpend === undefined || (inChat && notice.declined)) return null;
  const answer = async (given: "more" | "no") => {
    setBusy(true);
    await update({ profileId, dailySpend: botSpendAnswer(dailySpend, given) });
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
