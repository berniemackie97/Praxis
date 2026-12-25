import { useAtomValue } from "@effect/atom-react";
import { agentProfileSummariesOf } from "@t3tools/client-runtime/state/agent-profiles";
import { botSpendAnswer, botSpendNotice } from "@t3tools/client-runtime/state/bot-spending";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import type { AgentProfileId } from "@t3tools/contracts/agentProfile";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { agentProfileAtoms, agentProfilesUpdateCommand } from "../../state/agentProfiles";
import { useAtomCommand } from "../../state/use-atom-command";
import { BotLinkButton } from "./BotLinkButton";

export function BotSpendNotice({
  bot: { profileId, name },
  environmentId,
  inChat = false,
}: {
  readonly bot: { readonly profileId: AgentProfileId; readonly name: string };
  readonly environmentId: EnvironmentId;
  readonly inChat?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const live = useAtomValue(agentProfileAtoms.profiles(environmentId));
  const allowed = useAtomValue(agentProfilesUpdateCommand.permissionAtom(environmentId));
  const update = useAtomCommand(agentProfilesUpdateCommand, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const dailySpend = agentProfileSummariesOf(live).find(({ id }) => id === profileId)?.dailySpend;
  const notice = botSpendNotice(name, dailySpend, m);
  if (notice === null || dailySpend === undefined || (inChat && notice.declined)) return null;
  const answer = async (given: "more" | "no") => {
    setBusy(true);
    const result = await update({
      environmentId,
      input: { profileId, dailySpend: botSpendAnswer(dailySpend, given) },
    });
    setBusy(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      Dialog.alert(gt`Couldn’t save this bot.`);
    }
  };
  return (
    <View accessibilityLiveRegion="polite" className="mt-1 flex-row flex-wrap items-center">
      <Text className="shrink py-1 text-xs text-foreground-muted">{notice.text}</Text>
      {allowed ? (
        <>
          <BotLinkButton label={notice.more} disabled={busy} onPress={() => void answer("more")} />
          {notice.declined ? null : (
            <BotLinkButton
              label={gt`Not today`}
              disabled={busy}
              onPress={() => void answer("no")}
            />
          )}
        </>
      ) : null}
    </View>
  );
}
