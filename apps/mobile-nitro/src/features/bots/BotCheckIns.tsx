import { useAtomValue } from "@effect/atom-react";
import { botCheckIns } from "@t3tools/client-runtime/state/bot-mind";
import {
  atomCommandFailureMessage,
  isAtomCommandInterrupted,
  runAtomCommand,
} from "@t3tools/client-runtime/state/runtime";
import type { AgentProfileId } from "@t3tools/contracts/agentProfile";
import type { EnvironmentId, ScheduledTaskId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg } from "gt-i18n";
import { Text, View } from "nitro-ui-renderer";
import { useState } from "react";

import { useLocale, useMessages } from "../../i18n/messages.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import { useTheme } from "../../ui/theme.ts";
import { alert } from "../../ui/uikit.ts";
import { describeSchedule } from "../settings/scheduledTaskForm.ts";
import { ThreadContextDivider } from "../thread/ThreadHandoffRow.tsx";
import { BotLinkButton } from "./BotLinkButton.tsx";
import { BotNote } from "./BotPage.tsx";

const useTasks = (environmentId: EnvironmentId) =>
  AsyncResult.getOrElse(
    useAtomValue(serverEnvironment.scheduledTasksLive({ environmentId, input: {} })),
    () => null,
  );

function StopCheckIn(props: {
  readonly environmentId: EnvironmentId;
  readonly taskId: ScheduledTaskId;
}) {
  const { environmentId, taskId } = props;
  const m = useMessages();
  const allowed = useAtomValue(serverEnvironment.deleteScheduledTask.permissionAtom(environmentId));
  const [busy, setBusy] = useState(false);
  const stop = async () => {
    setBusy(true);
    const result = await runAtomCommand(
      appAtomRegistry,
      serverEnvironment.deleteScheduledTask,
      { environmentId, input: { id: taskId } },
      { reportFailure: false },
    );
    setBusy(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      alert(m(msg("Could not stop it")), atomCommandFailureMessage(result, m));
    }
  };
  return (
    <BotLinkButton
      label={m(msg({ context: "end a bot's check-ins" })`Stop`)}
      disabled={busy || !allowed}
      onPress={() => void stop()}
    />
  );
}

export function useBotCheckIns(bot: {
  readonly environmentId: EnvironmentId;
  readonly profileId: AgentProfileId;
}) {
  const m = useMessages();
  const locale = useLocale();
  const live = useTasks(bot.environmentId);
  return botCheckIns(live?.tasks ?? [], bot.profileId).map((task) => ({
    id: task.id,
    what: task.title,
    when: describeSchedule(task, live?.timeZone, m, locale),
  }));
}

export function BotCheckInList(props: {
  readonly environmentId: EnvironmentId;
  readonly checkIns: ReturnType<typeof useBotCheckIns>;
}) {
  const m = useMessages();
  const theme = useTheme();
  return (
    <View>
      <Text
        fontSize={12}
        fontWeight="medium"
        color={theme.muted}
        numberOfLines={0}
        layout={{ paddingBottom: 4 }}
      >
        {m(msg("Writes to you first"))}
      </Text>
      {props.checkIns.map(({ id, what, when }) => (
        <View key={id} layout={{ paddingBottom: 4 }}>
          <View layout={{ height: 1, marginBottom: 4 }} style={{ background: theme.separator }} />
          <View layout={{ flexDirection: "row", alignItems: "flex-start" }}>
            <Text
              fontSize={14}
              color={theme.foreground}
              numberOfLines={0}
              layout={{ flex: 1, paddingTop: 10, paddingBottom: 6 }}
            >
              {what}
            </Text>
            <StopCheckIn environmentId={props.environmentId} taskId={id} />
          </View>
          <BotNote>{when}</BotNote>
        </View>
      ))}
    </View>
  );
}

/** Stands in for the words that asked the bot to write. */
export function CheckInDivider(props: {
  readonly environmentId: EnvironmentId;
  readonly taskId: ScheduledTaskId;
}) {
  const m = useMessages();
  const theme = useTheme();
  const routine = useTasks(props.environmentId)?.tasks.find(
    ({ id, nextRunAt }) => id === props.taskId && nextRunAt !== null,
  );
  return (
    <ThreadContextDivider icon="bubble.left" label={m(msg("Checking in, as you agreed"))}>
      {routine === undefined ? undefined : (
        <View layout={{ flexDirection: "row", alignItems: "center" }}>
          <Text fontSize={12} color={theme.muted} numberOfLines={1} layout={{ flexShrink: 1 }}>
            {routine.title}
          </Text>
          <StopCheckIn environmentId={props.environmentId} taskId={routine.id} />
        </View>
      )}
    </ThreadContextDivider>
  );
}
