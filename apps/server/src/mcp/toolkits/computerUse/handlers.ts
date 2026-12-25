import {
  type ComputerUseActionKind,
  type ComputerUseApp,
  ComputerUseClickInput,
  ComputerUseDragInput,
  ComputerUseError,
  ComputerUseGetAppStateInput,
  ComputerUseListAppsInput,
  ComputerUseListAppsResult,
  ComputerUsePressKeyInput,
  ComputerUseScrollInput,
  ComputerUseSecondaryActionInput,
  ComputerUseSelectTextInput,
  ComputerUseSetValueInput,
  ComputerUseTypeTextInput,
} from "@t3tools/contracts/computerUse";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as ComputerUse from "../../../computerUse/ComputerUse.ts";
import * as ComputerUseAudit from "../../../computerUse/ComputerUseAudit.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { ComputerUseStandardToolkit, ComputerUseStateToolkit } from "./tools.ts";

const isComputerUseError = Schema.is(ComputerUseError);

const errorCodeOf = (error: unknown): string | undefined => {
  if (isComputerUseError(error)) return error.code;
  if (typeof error === "object" && error !== null && "_tag" in error) {
    return String(error._tag);
  }
  return undefined;
};

const targetOf = (input: object) => ({
  ...("app" in input && typeof input.app === "string" ? { app: input.app } : {}),
  ...("element_index" in input && typeof input.element_index === "string"
    ? { elementIndex: input.element_index }
    : {}),
});

const audited = Effect.fn("ComputerUse.audited")(function* <A, E, R>(
  tool: ComputerUseActionKind,
  input: object,
  effect: Effect.Effect<A, E, R>,
  usedApp?: (value: A) => ComputerUseApp | undefined,
) {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const audit = yield* ComputerUseAudit.ComputerUseAudit;
  const target = targetOf(input);
  const threadId = scope.thread?.threadId;
  return yield* effect.pipe(
    Effect.tap((value) => {
      const app = usedApp?.(value);
      return audit.record({
        tool,
        outcome: "ok",
        ...target,
        ...(threadId === undefined ? {} : { threadId }),
        ...(app === undefined ? {} : { usedApp: app }),
      });
    }),
    Effect.tapError((error) =>
      audit.record({
        tool,
        outcome: "error",
        ...target,
        ...(threadId === undefined ? {} : { threadId }),
        ...(errorCodeOf(error) === undefined ? {} : { errorCode: errorCodeOf(error) }),
      }),
    ),
  );
});

const mergeRecent = (
  result: ComputerUseListAppsResult,
  recent: ReadonlyArray<ComputerUseAudit.ComputerUseRecentApp>,
): ComputerUseListAppsResult => {
  const apps = new Map(result.apps.map((app) => [app.bundleIdentifier, app]));
  for (const entry of recent) {
    const key =
      entry.bundleIdentifier ??
      [...apps.values()].find((app) => app.path === entry.path)?.bundleIdentifier;
    if (key === undefined) continue;
    const known = apps.get(key);
    apps.set(key, {
      ...(known ?? {
        name: entry.name,
        bundleIdentifier: key,
        path: entry.path,
        pid: null,
        running: false,
        active: false,
      }),
      lastUsedAt: entry.lastUsedAt,
      useCount: entry.useCount,
    });
  }
  return {
    apps: [...apps.values()].sort((left, right) => {
      if (left.running !== right.running) return left.running ? -1 : 1;
      if (left.active !== right.active) return left.active ? -1 : 1;
      return left.name.localeCompare(right.name);
    }),
  };
};

/** The bridge call plus the calling thread, which scopes native app sessions. */
const withComputer = Effect.fn("ComputerUse.withComputer")(function* <A, E>(
  use: (
    computer: ComputerUse.ComputerUse["Service"],
    options: ComputerUse.ComputerUseCallOptions,
  ) => Effect.Effect<A, E>,
) {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const computer = yield* ComputerUse.ComputerUse;
  return yield* use(computer, { threadId: scope.thread?.threadId });
});

/** The Labs opt-in is a second gate, checked even for in-process callers that skip discovery. */
const requireComputerUseLabs = McpInvocationContext.McpInvocationContext.pipe(
  Effect.flatMap((scope) =>
    scope.computerUse === true
      ? Effect.void
      : Effect.fail(
          new OrchestratorMcpFailure({
            code: "capability_denied",
            message:
              "Computer use is turned off in Labs on this server. Turn it on in Settings → Labs → Computer use.",
          }),
        ),
  ),
);

/**
 * Desktop computer use acts with OS-user GUI privileges, so every tool (observation and
 * mutation) requires a live local non-bot thread in full-access/default mode holding `computerUse`,
 * and the Labs opt-in.
 */
const desktopAction = <P, A, E, R>(handle: (params: P) => Effect.Effect<A, E, R>) =>
  McpToolAccess.actsAsFullAccessLocalCaller(
    (params: P) => requireComputerUseLabs.pipe(Effect.andThen(handle(params))),
    {
      requiredThreadCapability: "computerUse",
      what: "use desktop computer controls",
    },
  );

const list_apps = desktopAction((_input: ComputerUseListAppsInput) =>
  Effect.gen(function* () {
    const audit = yield* ComputerUseAudit.ComputerUseAudit;
    const result = yield* audited(
      "list_apps",
      {},
      withComputer((computer, options) => computer.listApps(options)),
    );
    return mergeRecent(result, yield* audit.recentApps);
  }),
);

const get_app_state = desktopAction((input: ComputerUseGetAppStateInput) =>
  audited(
    "get_app_state",
    input,
    withComputer((computer, options) => computer.getAppState(input, options)),
    (state) => state.app,
  ),
);

const click = desktopAction((input: ComputerUseClickInput) =>
  audited(
    "click",
    input,
    withComputer((computer, options) => computer.click(input, options)),
  ),
);

const perform_secondary_action = desktopAction((input: ComputerUseSecondaryActionInput) =>
  audited(
    "perform_secondary_action",
    input,
    withComputer((computer, options) => computer.performSecondaryAction(input, options)),
  ),
);

const set_value = desktopAction((input: ComputerUseSetValueInput) =>
  audited(
    "set_value",
    input,
    withComputer((computer, options) => computer.setValue(input, options)),
  ),
);

const select_text = desktopAction((input: ComputerUseSelectTextInput) =>
  audited(
    "select_text",
    input,
    withComputer((computer, options) => computer.selectText(input, options)),
  ),
);

const scroll = desktopAction((input: ComputerUseScrollInput) =>
  audited(
    "scroll",
    input,
    withComputer((computer, options) => computer.scroll(input, options)),
  ),
);

const drag = desktopAction((input: ComputerUseDragInput) =>
  audited(
    "drag",
    input,
    withComputer((computer, options) => computer.drag(input, options)),
  ),
);

const press_key = desktopAction((input: ComputerUsePressKeyInput) =>
  audited(
    "press_key",
    input,
    withComputer((computer, options) => computer.pressKey(input, options)),
  ),
);

const type_text = desktopAction((input: ComputerUseTypeTextInput) =>
  audited(
    "type_text",
    input,
    withComputer((computer, options) => computer.typeText(input, options)),
  ),
);

export const layerStandard = McpToolAccess.toLayer(ComputerUseStandardToolkit, {
  list_apps,
  click,
  perform_secondary_action,
  set_value,
  select_text,
  scroll,
  drag,
  press_key,
  type_text,
});

export const layerState = McpToolAccess.toLayer(ComputerUseStateToolkit, {
  get_app_state,
});
