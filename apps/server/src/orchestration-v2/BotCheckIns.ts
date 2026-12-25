import type { AgentProfileId } from "@t3tools/contracts/agentProfile";
import type { BotCheckInWhen } from "@t3tools/contracts/botAsk";
import { checkInTaskId, type ScheduledTaskError } from "@t3tools/contracts/scheduledTask";
import type { ScheduledTaskId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { checkInSchedule } from "../scheduledTasks/checkIns.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import type { OrchestratorV2Error } from "./Orchestrator.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";

/** The default lets the orchestration graph run without a scheduler. */
export class BotCheckIns extends Context.Reference<{
  /** Safe to run twice for one `uniqueId`. */
  readonly start: (input: {
    readonly threadId: ThreadId;
    readonly bot: AgentProfileId;
    readonly uniqueId: string;
    readonly what: string;
    readonly when: BotCheckInWhen;
  }) => Effect.Effect<void, ScheduledTaskError | OrchestratorV2Error>;
  readonly stop: (id: ScheduledTaskId) => Effect.Effect<void, ScheduledTaskError>;
}>("t3/orchestration-v2/BotCheckIns", {
  defaultValue: () => ({ start: () => Effect.void, stop: () => Effect.void }),
}) {}

export const layer = Layer.effect(
  BotCheckIns,
  Effect.gen(function* () {
    const scheduledTasks = yield* ScheduledTaskService.ScheduledTaskService;
    const threads = yield* ThreadManagementService.ThreadManagementService;
    return {
      start: Effect.fn("BotCheckIns.start")(function* (input) {
        const now = yield* DateTime.now;
        const agreed = checkInSchedule(input.when, DateTime.zoneMakeLocal());
        const thread = yield* threads.getThreadShell(input.threadId);
        if (agreed === undefined || thread === null) return;
        if (thread.deletedAt !== null || thread.archivedAt !== null) return;
        // They may say yes after the time. The bot then writes right away.
        const schedule =
          agreed.type === "once" && Date.parse(agreed.runAt) <= DateTime.toEpochMillis(now)
            ? { ...agreed, runAt: DateTime.formatIso(DateTime.add(now, { seconds: 1 })) }
            : agreed;
        yield* scheduledTasks.upsert({
          id: checkInTaskId(input.bot, input.uniqueId),
          title: input.what,
          prompt: input.what,
          enabled: true,
          schedule,
          projectId: thread.projectId,
          threadId: thread.id,
          threadMode: "continue",
          workspaceStrategy: { type: "root" },
          modelSelection: thread.modelSelection,
          runtimeMode: thread.runtimeMode,
          interactionMode: thread.interactionMode,
          createdBy: "user",
          creationSource: "server",
        });
      }),
      stop: Effect.fn("BotCheckIns.stop")(function* (id) {
        yield* scheduledTasks.delete({ id });
      }),
    };
  }),
);
