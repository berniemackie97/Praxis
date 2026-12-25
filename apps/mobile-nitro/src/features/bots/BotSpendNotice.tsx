import { useAtomValue } from "@effect/atom-react";
import { agentProfileSummariesOf } from "@t3tools/client-runtime/state/agent-profiles";
import { botSpendAnswer, botSpendNotice } from "@t3tools/client-runtime/state/bot-spending";
import { isAtomCommandInterrupted, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { AgentProfileId } from "@t3tools/contracts/agentProfile";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { msg } from "gt-i18n";
import { Text, View } from "nitro-ui-renderer";
import { useState } from "react";

import { useMessages } from "../../i18n/messages.ts";
import { agentProfileAtoms, agentProfilesUpdateCommand } from "../../state/agentProfiles.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { useTheme } from "../../ui/theme.ts";
import { alert } from "../../ui/uikit.ts";
import { BotLinkButton } from "./BotLinkButton.tsx";

export function BotSpendNotice({
  bot: { profileId, name },
  environmentId,
  inChat = false,
}: {
  readonly bot: { readonly profileId: AgentProfileId; readonly name: string };
  readonly environmentId: EnvironmentId;
  readonly inChat?: boolean;
}) {
  const m = useMessages();
  const theme = useTheme();
  const live = useAtomValue(agentProfileAtoms.profiles(environmentId));
  const allowed = useAtomValue(agentProfilesUpdateCommand.permissionAtom(environmentId));
  const [busy, setBusy] = useState(false);
  const dailySpend = agentProfileSummariesOf(live).find(({ id }) => id === profileId)?.dailySpend;
  const notice = botSpendNotice(name, dailySpend, m);
  if (notice === null || dailySpend === undefined || (inChat && notice.declined)) return null;
  const answer = async (given: "more" | "no") => {
    setBusy(true);
    const result = await runAtomCommand(
      appAtomRegistry,
      agentProfilesUpdateCommand,
      { environmentId, input: { profileId, dailySpend: botSpendAnswer(dailySpend, given) } },
      { reportFailure: false },
    );
    setBusy(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      alert(m(msg("Couldn’t save this bot.")), "");
    }
  };
  return (
    <View layout={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center" }}>
      <Text
        fontSize={12}
        color={theme.muted}
        numberOfLines={0}
        layout={{ flexShrink: 1, paddingTop: 4, paddingBottom: 4 }}
      >
        {notice.text}
      </Text>
      {allowed ? (
        <>
          <BotLinkButton label={notice.more} disabled={busy} onPress={() => void answer("more")} />
          {notice.declined ? null : (
            <BotLinkButton
              label={m(msg("Not today"))}
              disabled={busy}
              onPress={() => void answer("no")}
            />
          )}
        </>
      ) : null}
    </View>
  );
}
