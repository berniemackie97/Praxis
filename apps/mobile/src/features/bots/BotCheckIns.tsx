import { useAtomValue } from "@effect/atom-react";
import { botCheckIns } from "@t3tools/client-runtime/state/bot-mind";
import {
  atomCommandFailureMessage,
  isAtomCommandInterrupted,
} from "@t3tools/client-runtime/state/runtime";
import type { AgentProfileId } from "@t3tools/contracts/agentProfile";
import type { EnvironmentId, ScheduledTaskId } from "@t3tools/contracts/baseSchemas";
import { T, useGT, useLocale, useMessages } from "gt-react-native";
import { useState } from "react";
import { type ColorValue, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { describeSchedule } from "../settings/scheduledTaskPresentation";
import { ThreadContextDivider } from "../threads/thread-context-divider";
import { BotLinkButton } from "./BotLinkButton";

function StopCheckIn(props: {
  readonly environmentId: EnvironmentId;
  readonly taskId: ScheduledTaskId;
}) {
  const { environmentId, taskId } = props;
  const gt = useGT();
  const m = useMessages();
  const remove = useAtomCommand(serverEnvironment.deleteScheduledTask, { reportFailure: false });
  const allowed = useAtomValue(serverEnvironment.deleteScheduledTask.permissionAtom(environmentId));
  const [busy, setBusy] = useState(false);
  const stop = async () => {
    setBusy(true);
    const result = await remove({ environmentId, input: { id: taskId } });
    setBusy(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      Dialog.alert(gt`Could not stop it`, atomCommandFailureMessage(result, m));
    }
  };
  return (
    <BotLinkButton
      label={gt({ context: "end a bot's check-ins" })`Stop`}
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
  const { data } = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId: bot.environmentId, input: {} }),
  );
  return botCheckIns(data?.tasks ?? [], bot.profileId).map((task) => ({
    id: task.id,
    what: task.title,
    when: describeSchedule(task, data?.timeZone, m, locale),
  }));
}

export function BotCheckInList(props: {
  readonly environmentId: EnvironmentId;
  readonly checkIns: ReturnType<typeof useBotCheckIns>;
}) {
  if (props.checkIns.length === 0) return null;
  return (
    <View>
      <Text
        accessibilityRole="header"
        className="pb-1 font-t3-medium text-xs text-foreground-muted"
      >
        <T>Writes to you first</T>
      </Text>
      {props.checkIns.map(({ id, what, when }) => (
        <View key={id} className="border-t border-border-subtle py-1">
          <View className="flex-row items-start">
            <Text className="min-w-0 flex-1 py-2 text-sm text-foreground">{what}</Text>
            <StopCheckIn environmentId={props.environmentId} taskId={id} />
          </View>
          <Text className="pb-1 text-xs text-foreground-muted">{when}</Text>
        </View>
      ))}
    </View>
  );
}

/** Stands in for the words that asked the bot to write. */
export function CheckInDivider(props: {
  readonly environmentId: EnvironmentId;
  readonly taskId: ScheduledTaskId;
  readonly iconColor: ColorValue;
}) {
  const gt = useGT();
  const { data } = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId: props.environmentId, input: {} }),
  );
  const routine = data?.tasks.find(
    ({ id, nextRunAt }) => id === props.taskId && nextRunAt !== null,
  );
  return (
    <ThreadContextDivider
      icon="bubble.left"
      iconColor={props.iconColor}
      label={gt`Checking in, as you agreed`}
    >
      {routine === undefined ? null : (
        <View className="shrink flex-row items-center">
          <Text numberOfLines={1} className="shrink text-xs text-foreground-muted">
            {routine.title}
          </Text>
          <StopCheckIn environmentId={props.environmentId} taskId={routine.id} />
        </View>
      )}
    </ThreadContextDivider>
  );
}
