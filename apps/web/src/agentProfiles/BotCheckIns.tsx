import { useAtomValue } from "@effect/atom-react";
import { botCheckIns } from "@t3tools/client-runtime/state/bot-mind";
import {
  atomCommandFailureMessage,
  isAtomCommandInterrupted,
} from "@t3tools/client-runtime/state/runtime";
import type { AgentProfileId } from "@t3tools/contracts/agentProfile";
import type { EnvironmentId, ScheduledTaskId } from "@t3tools/contracts/baseSchemas";
import { T, useGT, useMessages } from "gt-react";
import { MessageCircleIcon } from "lucide-react";
import { useState } from "react";

import { TimelineSystemDivider } from "../components/chat/TimelineSystemDivider";
import { scheduleLabel } from "../components/settings/scheduledTasksSettings.logic";
import { Button, InlineButton } from "../components/ui/button";
import { toastManager } from "../components/ui/toast";
import { useClientSettings } from "../hooks/useSettings";
import { useEnvironmentQuery } from "../state/query";
import { serverEnvironment } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";
import { textDirection } from "../textDirection";

function useStopCheckIn(environmentId: EnvironmentId) {
  const gt = useGT();
  const m = useMessages();
  const remove = useAtomCommand(serverEnvironment.deleteScheduledTask, { reportFailure: false });
  const allowed = useAtomValue(serverEnvironment.deleteScheduledTask.permissionAtom(environmentId));
  const [busy, setBusy] = useState(false);
  return {
    disabled: busy || !allowed,
    stop: async (id: ScheduledTaskId) => {
      setBusy(true);
      const result = await remove({ environmentId, input: { id } });
      setBusy(false);
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        toastManager.add({
          type: "error",
          title: gt`Could not stop it`,
          description: atomCommandFailureMessage(result, m),
        });
      }
    },
  };
}

export function useBotCheckIns(bot: {
  readonly environmentId: EnvironmentId;
  readonly profileId: AgentProfileId;
}) {
  const m = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const { data } = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId: bot.environmentId, input: {} }),
  );
  return botCheckIns(data?.tasks ?? [], bot.profileId).map(
    ({ id, title, schedule, nextRunAt }) => ({
      id,
      what: title,
      when: scheduleLabel(schedule, timestampFormat, data?.timeZone, nextRunAt, m),
    }),
  );
}

export function BotCheckInList(props: {
  readonly environmentId: EnvironmentId;
  readonly checkIns: ReturnType<typeof useBotCheckIns>;
}) {
  const { disabled, stop } = useStopCheckIn(props.environmentId);
  if (props.checkIns.length === 0) return null;
  return (
    <section className="grid min-w-0 gap-1">
      <h3 className="text-xs font-medium text-muted-foreground">
        <T>Writes to you first</T>
      </h3>
      <ul className="grid min-w-0 divide-y divide-border">
        {props.checkIns.map(({ id, what, when }) => (
          <li key={id} className="grid min-w-0 py-1.5">
            <div className="flex min-w-0 items-start gap-1">
              <span className="min-w-0 flex-1 py-1 wrap-anywhere" dir={textDirection(what)}>
                {what}
              </span>
              <Button
                size="compact"
                variant="ghost-muted"
                disabled={disabled}
                onClick={() => void stop(id)}
              >
                <T context="end a bot's check-ins">Stop</T>
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">{when}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Stands in for the words that asked the bot to write. */
export function CheckInRow(props: {
  readonly environmentId: EnvironmentId;
  readonly taskId: ScheduledTaskId;
}) {
  const gt = useGT();
  const { disabled, stop } = useStopCheckIn(props.environmentId);
  const { data } = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId: props.environmentId, input: {} }),
  );
  const routine = data?.tasks.find(
    ({ id, nextRunAt }) => id === props.taskId && nextRunAt !== null,
  );
  return (
    <TimelineSystemDivider
      icon={MessageCircleIcon}
      label={gt`Checking in, as you agreed`}
      detail={
        routine === undefined ? null : (
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate" dir={textDirection(routine.title)}>
              {routine.title}
            </span>
            <InlineButton tone="muted" disabled={disabled} onClick={() => void stop(routine.id)}>
              <T context="end a bot's check-ins">Stop</T>
            </InlineButton>
          </span>
        )
      }
    />
  );
}
