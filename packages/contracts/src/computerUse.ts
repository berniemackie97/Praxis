import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

/** Bounds are shared by the MCP schema, the TypeScript bridge and the native helper. */
export const COMPUTER_USE_LIMITS = {
  appQueryChars: 512,
  actionChars: 256,
  keyChars: 128,
  textChars: 4_000,
  valueChars: 16_000,
  selectionChars: 2_000,
  maxClicks: 3,
  maxPages: 20,
  maxTreeNodes: 2_500,
  maxTreeDepth: 20,
  maxTreeBytes: 524_288,
  maxScreenshotBytes: 8_388_608,
  maxSessions: 4,
  requestTimeoutMs: 30_000,
} as const;

export const ComputerUseAppQuery = TrimmedNonEmptyString.check(
  Schema.isMaxLength(COMPUTER_USE_LIMITS.appQueryChars),
);
export type ComputerUseAppQuery = typeof ComputerUseAppQuery.Type;

export const ComputerUseElementIndex = TrimmedNonEmptyString.check(
  Schema.isMaxLength(128),
  Schema.isPattern(/^[0-9]+(?:\.[0-9]+)*$/),
);
export type ComputerUseElementIndex = typeof ComputerUseElementIndex.Type;

export const ComputerUsePermissions = Schema.Struct({
  accessibility: Schema.Boolean,
  screenRecording: Schema.Boolean,
});
export type ComputerUsePermissions = typeof ComputerUsePermissions.Type;

export const ComputerUseApp = Schema.Struct({
  name: Schema.String,
  bundleIdentifier: Schema.String,
  path: Schema.String,
  pid: Schema.NullOr(Schema.Int),
  running: Schema.Boolean,
  active: Schema.Boolean,
  lastUsedAt: Schema.NullOr(Schema.String),
  useCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});
export type ComputerUseApp = typeof ComputerUseApp.Type;

export const ComputerUseWindow = Schema.Struct({
  title: Schema.String,
  frame: Schema.Struct({
    x: Schema.Finite,
    y: Schema.Finite,
    width: Schema.Finite,
    height: Schema.Finite,
  }),
  scaleFactor: Schema.Finite,
});
export type ComputerUseWindow = typeof ComputerUseWindow.Type;

export const ComputerUseAXNode = Schema.Struct({
  index: Schema.String,
  role: Schema.String,
  subrole: Schema.optional(Schema.String),
  title: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
  value: Schema.optional(Schema.String),
  placeholder: Schema.optional(Schema.String),
  enabled: Schema.optional(Schema.Boolean),
  focused: Schema.optional(Schema.Boolean),
  selected: Schema.optional(Schema.Boolean),
  actions: Schema.Array(Schema.String),
  children: Schema.Array(Schema.String),
  frame: Schema.optional(
    Schema.Struct({
      x: Schema.Finite,
      y: Schema.Finite,
      width: Schema.Finite,
      height: Schema.Finite,
    }),
  ),
});
export type ComputerUseAXNode = typeof ComputerUseAXNode.Type;

export const ComputerUseScreenshot = Schema.Struct({
  mimeType: Schema.Literal("image/png"),
  /** Base64 PNG. The MCP transport moves it to image content and keeps it out of metadata. */
  data: Schema.String,
  width: Schema.Int,
  height: Schema.Int,
});
export type ComputerUseScreenshot = typeof ComputerUseScreenshot.Type;

export const ComputerUseScreenshotMetadata = Schema.Struct({
  mimeType: Schema.Literal("image/png"),
  width: Schema.Int,
  height: Schema.Int,
});
export type ComputerUseScreenshotMetadata = typeof ComputerUseScreenshotMetadata.Type;

export const ComputerUseListAppsInput = Schema.Record(Schema.String, Schema.Never);
export type ComputerUseListAppsInput = typeof ComputerUseListAppsInput.Type;

export const ComputerUseListAppsResult = Schema.Struct({
  apps: Schema.Array(ComputerUseApp),
});
export type ComputerUseListAppsResult = typeof ComputerUseListAppsResult.Type;

export const ComputerUseGetAppStateInput = Schema.Struct({
  app: ComputerUseAppQuery,
});
export type ComputerUseGetAppStateInput = typeof ComputerUseGetAppStateInput.Type;

export const ComputerUseGetAppStateResult = Schema.Struct({
  app: ComputerUseApp,
  window: ComputerUseWindow,
  permissions: ComputerUsePermissions,
  rootIndex: Schema.NullOr(Schema.String),
  nodes: Schema.Array(ComputerUseAXNode),
  truncated: Schema.Boolean,
  screenshot: Schema.NullOr(ComputerUseScreenshotMetadata),
});
export type ComputerUseGetAppStateResult = typeof ComputerUseGetAppStateResult.Type;

/** The bridge's shape before the MCP transport moves the PNG into image content. */
export const ComputerUseStateSnapshot = Schema.Struct({
  ...ComputerUseGetAppStateResult.fields,
  screenshot: Schema.NullOr(ComputerUseScreenshot),
});
export type ComputerUseStateSnapshot = typeof ComputerUseStateSnapshot.Type;

export const ComputerUseMouseButton = Schema.Literals(["left", "right", "middle"]);
export type ComputerUseMouseButton = typeof ComputerUseMouseButton.Type;

const ComputerUseClickFields = {
  app: ComputerUseAppQuery,
  element_index: Schema.optional(ComputerUseElementIndex),
  x: Schema.optional(Schema.Finite),
  y: Schema.optional(Schema.Finite),
  click_count: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: COMPUTER_USE_LIMITS.maxClicks })),
  ),
  mouse_button: Schema.optional(ComputerUseMouseButton),
};

export const ComputerUseClickInput = Schema.Struct(ComputerUseClickFields).check(
  Schema.makeFilter((input: Schema.Struct.Type<typeof ComputerUseClickFields>) => {
    const hasElement = input.element_index !== undefined;
    const hasX = input.x !== undefined;
    const hasY = input.y !== undefined;
    if (hasElement && (hasX || hasY)) return "Pass element_index or x and y, not both.";
    if (!hasElement && !(hasX && hasY)) return "Pass element_index, or both x and y.";
    return undefined;
  }),
);
export type ComputerUseClickInput = typeof ComputerUseClickInput.Type;

export const ComputerUseSecondaryActionInput = Schema.Struct({
  app: ComputerUseAppQuery,
  element_index: ComputerUseElementIndex,
  action: TrimmedNonEmptyString.check(Schema.isMaxLength(COMPUTER_USE_LIMITS.actionChars)),
});
export type ComputerUseSecondaryActionInput = typeof ComputerUseSecondaryActionInput.Type;

export const ComputerUseSetValueInput = Schema.Struct({
  app: ComputerUseAppQuery,
  element_index: ComputerUseElementIndex,
  value: Schema.String.check(Schema.isMaxLength(COMPUTER_USE_LIMITS.valueChars)),
});
export type ComputerUseSetValueInput = typeof ComputerUseSetValueInput.Type;

export const ComputerUseSelectionMode = Schema.Literals(["text", "cursor_before", "cursor_after"]);
export type ComputerUseSelectionMode = typeof ComputerUseSelectionMode.Type;

export const ComputerUseSelectTextInput = Schema.Struct({
  app: ComputerUseAppQuery,
  element_index: ComputerUseElementIndex,
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(COMPUTER_USE_LIMITS.selectionChars)),
  prefix: Schema.optional(
    Schema.String.check(Schema.isMaxLength(COMPUTER_USE_LIMITS.selectionChars)),
  ),
  suffix: Schema.optional(
    Schema.String.check(Schema.isMaxLength(COMPUTER_USE_LIMITS.selectionChars)),
  ),
  selection: Schema.optional(ComputerUseSelectionMode),
});
export type ComputerUseSelectTextInput = typeof ComputerUseSelectTextInput.Type;

export const ComputerUseScrollDirection = Schema.Literals(["up", "down", "left", "right"]);
export type ComputerUseScrollDirection = typeof ComputerUseScrollDirection.Type;

export const ComputerUseScrollInput = Schema.Struct({
  app: ComputerUseAppQuery,
  element_index: ComputerUseElementIndex,
  direction: ComputerUseScrollDirection,
  pages: Schema.optional(
    Schema.Number.check(Schema.isBetween({ minimum: 0.01, maximum: COMPUTER_USE_LIMITS.maxPages })),
  ),
});
export type ComputerUseScrollInput = typeof ComputerUseScrollInput.Type;

const coordinate = Schema.Finite.check(
  Schema.isBetween({ minimum: -1_000_000, maximum: 1_000_000 }),
);

export const ComputerUseDragInput = Schema.Struct({
  app: ComputerUseAppQuery,
  from_x: coordinate,
  from_y: coordinate,
  to_x: coordinate,
  to_y: coordinate,
});
export type ComputerUseDragInput = typeof ComputerUseDragInput.Type;

export const ComputerUsePressKeyInput = Schema.Struct({
  app: ComputerUseAppQuery,
  key: TrimmedNonEmptyString.check(Schema.isMaxLength(COMPUTER_USE_LIMITS.keyChars)),
});
export type ComputerUsePressKeyInput = typeof ComputerUsePressKeyInput.Type;

export const ComputerUseTypeTextInput = Schema.Struct({
  app: ComputerUseAppQuery,
  text: Schema.String.check(Schema.isMaxLength(COMPUTER_USE_LIMITS.textChars)),
});
export type ComputerUseTypeTextInput = typeof ComputerUseTypeTextInput.Type;

export const ComputerUseActionKind = Schema.Literals([
  "list_apps",
  "get_app_state",
  "click",
  "perform_secondary_action",
  "set_value",
  "select_text",
  "scroll",
  "drag",
  "press_key",
  "type_text",
]);
export type ComputerUseActionKind = typeof ComputerUseActionKind.Type;

export const ComputerUseActionResult = Schema.Struct({
  app: Schema.NullOr(ComputerUseApp),
  action: ComputerUseActionKind,
  elementIndex: Schema.optional(Schema.String),
  dispatch: Schema.optional(Schema.Literals(["accessibility", "mouse", "keyboard"])),
  characters: Schema.optional(Schema.Int),
  message: Schema.String,
});
export type ComputerUseActionResult = typeof ComputerUseActionResult.Type;

/**
 * One entry per operation the native helper and the MCP toolkit share. The bridge
 * exposes a typed method for each, so a handler cannot pair an operation with
 * another tool's fields.
 */
export interface ComputerUseOperationMap {
  readonly list_apps: {
    readonly params: ComputerUseListAppsInput;
    readonly result: ComputerUseListAppsResult;
  };
  readonly get_app_state: {
    readonly params: ComputerUseGetAppStateInput;
    readonly result: ComputerUseStateSnapshot;
  };
  readonly click: {
    readonly params: ComputerUseClickInput;
    readonly result: ComputerUseActionResult;
  };
  readonly perform_secondary_action: {
    readonly params: ComputerUseSecondaryActionInput;
    readonly result: ComputerUseActionResult;
  };
  readonly set_value: {
    readonly params: ComputerUseSetValueInput;
    readonly result: ComputerUseActionResult;
  };
  readonly select_text: {
    readonly params: ComputerUseSelectTextInput;
    readonly result: ComputerUseActionResult;
  };
  readonly scroll: {
    readonly params: ComputerUseScrollInput;
    readonly result: ComputerUseActionResult;
  };
  readonly drag: {
    readonly params: ComputerUseDragInput;
    readonly result: ComputerUseActionResult;
  };
  readonly press_key: {
    readonly params: ComputerUsePressKeyInput;
    readonly result: ComputerUseActionResult;
  };
  readonly type_text: {
    readonly params: ComputerUseTypeTextInput;
    readonly result: ComputerUseActionResult;
  };
}

export type ComputerUseOperation = keyof ComputerUseOperationMap;
export type ComputerUseOperationParams<Operation extends ComputerUseOperation> =
  ComputerUseOperationMap[Operation]["params"];
export type ComputerUseOperationResult<Operation extends ComputerUseOperation> =
  ComputerUseOperationMap[Operation]["result"];

export const ComputerUseErrorCode = Schema.Literals([
  "invalid_argument",
  "unsupported_platform",
  "helper_unavailable",
  "permission_denied",
  "screen_locked",
  "app_not_found",
  "app_ambiguous",
  "app_not_running",
  "app_launch_failed",
  "window_unavailable",
  "element_not_found",
  "stale_element",
  "action_not_supported",
  "value_not_settable",
  "text_not_found",
  "ambiguous_text",
  "invalid_coordinates",
  "capture_failed",
  "timeout",
  "resource_limit",
  "internal_error",
]);
export type ComputerUseErrorCode = typeof ComputerUseErrorCode.Type;

export class ComputerUseError extends Schema.TaggedError<ComputerUseError>()("ComputerUseError", {
  code: ComputerUseErrorCode,
  message: Schema.String,
  app: Schema.optional(Schema.String),
  elementIndex: Schema.optional(Schema.String),
  remediation: Schema.optional(Schema.String),
}) {}
