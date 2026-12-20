import {
  ComputerUseActionKind,
  ComputerUseActionResult,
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
  ComputerUseStateSnapshot,
  ComputerUseTypeTextInput,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as ComputerUse from "../../../computerUse/ComputerUse.ts";
import * as ComputerUseAudit from "../../../computerUse/ComputerUseAudit.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { ComputerUseStandardToolkit, ComputerUseStateToolkit } from "./tools.ts";

const decode = <A>(
  schema: Schema.Codec<A, unknown, never, never>,
  raw: unknown,
  operation: string,
): Effect.Effect<A, ComputerUseError> =>
  Schema.decodeUnknownEffect(schema)(raw).pipe(
    Effect.tapError((cause) =>
      Effect.logWarning("invalid computer-use helper result", { operation, cause }),
    ),
    Effect.mapError(
      () =>
        new ComputerUseError({
          code: "internal_error",
          message: `The computer-use helper returned an invalid ${operation} result.`,
        }),
    ),
  );

const NATIVE_FIELD: Readonly<Record<string, string>> = {
  element_index: "elementIndex",
  click_count: "clickCount",
  mouse_button: "mouseButton",
  from_x: "fromX",
  from_y: "fromY",
  to_x: "toX",
  to_y: "toY",
};

const params = (input: object): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(input).map(([key, value]) => [NATIVE_FIELD[key] ?? key, value]),
  );

const call = (
  operation: string,
  input: object,
): Effect.Effect<unknown, ComputerUseError, ComputerUse.ComputerUse> =>
  Effect.flatMap(ComputerUse.ComputerUse, (computer) => computer.call(operation, params(input)));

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

/**
 * Desktop computer use acts with OS-user GUI privileges, so every tool (observation and
 * mutation) requires a live local non-bot thread in full-access/default mode holding `computerUse`.
 */
const desktopAction = <P, A, E, R>(handle: (params: P) => Effect.Effect<A, E, R>) =>
  McpToolAccess.actsAsFullAccessLocalCaller(handle, {
    requiredThreadCapability: "computerUse",
    what: "use desktop computer controls",
  });

const list_apps = desktopAction((_input: ComputerUseListAppsInput) =>
  Effect.gen(function* () {
    const audit = yield* ComputerUseAudit.ComputerUseAudit;
    const result = yield* audited(
      "list_apps",
      {},
      call("list_apps", {}).pipe(
        Effect.flatMap((raw) => decode(ComputerUseListAppsResult, raw, "list_apps")),
      ),
    );
    return mergeRecent(result, yield* audit.recentApps);
  }),
);

const get_app_state = desktopAction((input: ComputerUseGetAppStateInput) =>
  audited(
    "get_app_state",
    input,
    call("get_app_state", input).pipe(
      Effect.flatMap((raw) => decode(ComputerUseStateSnapshot, raw, "get_app_state")),
    ),
    (state) => state.app,
  ),
);

const action =
  <Input extends object>(operation: ComputerUseActionKind) =>
  (input: Input) =>
    audited(
      operation,
      input,
      call(operation, input).pipe(
        Effect.flatMap((raw) => decode(ComputerUseActionResult, raw, operation)),
      ),
    );

const click = desktopAction(action<ComputerUseClickInput>("click"));

const perform_secondary_action = desktopAction(
  action<ComputerUseSecondaryActionInput>("perform_secondary_action"),
);

const set_value = desktopAction(action<ComputerUseSetValueInput>("set_value"));

const select_text = desktopAction(action<ComputerUseSelectTextInput>("select_text"));

const scroll = desktopAction(action<ComputerUseScrollInput>("scroll"));

const drag = desktopAction(action<ComputerUseDragInput>("drag"));

const press_key = desktopAction(action<ComputerUsePressKeyInput>("press_key"));

const type_text = desktopAction(action<ComputerUseTypeTextInput>("type_text"));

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
