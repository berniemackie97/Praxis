import {
  ComputerUseActionResult,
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
} from "@t3tools/contracts/computerUse";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as ComputerUse from "../../../computerUse/ComputerUse.ts";
import * as ComputerUseAudit from "../../../computerUse/ComputerUseAudit.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";

const ComputerUseToolFailure = Schema.Union([ComputerUseError, OrchestratorMcpFailure]);

const dependencies = [
  ComputerUse.ComputerUse,
  ComputerUseAudit.ComputerUseAudit,
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService.ThreadManagementService,
];

const threadOnly = McpInvocationContext.hiddenDesktopTools;

const ListAppsTool = Tool.make("list_apps", {
  description:
    "List running macOS apps and apps used recently here. Each entry has a name, bundle identifier, path, pid, activity and use counts.",
  parameters: ComputerUseListAppsInput,
  success: ComputerUseListAppsResult,
  failure: ComputerUseToolFailure,
  dependencies,
})
  .annotate(Tool.Title, "List apps")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, threadOnly);

export const GetAppStateTool = Tool.make("get_app_state", {
  description:
    "Start or focus a macOS app, then return its key window's accessibility tree and a PNG screenshot. Element indices are valid until the next call.",
  parameters: ComputerUseGetAppStateInput,
  success: ComputerUseStateSnapshot,
  failure: ComputerUseToolFailure,
  dependencies,
})
  .annotate(Tool.Title, "Read app state")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, threadOnly);

const ClickTool = Tool.make("click", {
  description:
    "Click an element by index, or a point in the last screenshot's pixel coordinates. Left element clicks prefer the accessibility press action. Count is 1-3; the button is left, right or middle.",
  parameters: ComputerUseClickInput,
  success: ComputerUseActionResult,
  failure: ComputerUseToolFailure,
  dependencies,
})
  .annotate(Tool.Title, "Click")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, threadOnly);

const PerformSecondaryActionTool = Tool.make("perform_secondary_action", {
  description:
    "Invoke a secondary accessibility action that an element exposes, such as showing its menu or incrementing it. Read the action names from the element's state first.",
  parameters: ComputerUseSecondaryActionInput,
  success: ComputerUseActionResult,
  failure: ComputerUseToolFailure,
  dependencies,
})
  .annotate(Tool.Title, "Perform secondary action")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, threadOnly);

const SetValueTool = Tool.make("set_value", {
  description:
    "Assign a string value to a settable accessibility element. Fails when the element rejects value writes; use type_text for ordinary text entry.",
  parameters: ComputerUseSetValueInput,
  success: ComputerUseActionResult,
  failure: ComputerUseToolFailure,
  dependencies,
})
  .annotate(Tool.Title, "Set value")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, threadOnly);

const SelectTextTool = Tool.make("select_text", {
  description:
    "Select a substring in a text element, or place the cursor before or after it. Text must match the accessibility value exactly; prefix and suffix disambiguate repeats.",
  parameters: ComputerUseSelectTextInput,
  success: ComputerUseActionResult,
  failure: ComputerUseToolFailure,
  dependencies,
})
  .annotate(Tool.Title, "Select text")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, threadOnly);

const ScrollTool = Tool.make("scroll", {
  description:
    "Scroll an element up, down, left or right by a fractional number of pages, using its on-screen size. Pages are 0.01-20.",
  parameters: ComputerUseScrollInput,
  success: ComputerUseActionResult,
  failure: ComputerUseToolFailure,
  dependencies,
})
  .annotate(Tool.Title, "Scroll")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, threadOnly);

const DragTool = Tool.make("drag", {
  description:
    "Drag with the left mouse button between two points in the last screenshot's pixel coordinates. The helper interpolates the path and rejects drags longer than 4000 points.",
  parameters: ComputerUseDragInput,
  success: ComputerUseActionResult,
  failure: ComputerUseToolFailure,
  dependencies,
})
  .annotate(Tool.Title, "Drag")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, threadOnly);

const PressKeyTool = Tool.make("press_key", {
  description:
    "Press one key or chord using xdotool-style names, such as a, Return, Up, KP_0, super+c, ctrl+shift+t. Modifiers are ctrl, shift, alt and super.",
  parameters: ComputerUsePressKeyInput,
  success: ComputerUseActionResult,
  failure: ComputerUseToolFailure,
  dependencies,
})
  .annotate(Tool.Title, "Press key")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, threadOnly);

const TypeTextTool = Tool.make("type_text", {
  description:
    "Type literal text into the active app with keyboard events. Newlines and tabs become Return and Tab. At most 4000 characters per call.",
  parameters: ComputerUseTypeTextInput,
  success: ComputerUseActionResult,
  failure: ComputerUseToolFailure,
  dependencies,
})
  .annotate(Tool.Title, "Type text")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, threadOnly);

export const ComputerUseStandardToolkit = Toolkit.make(
  ListAppsTool,
  ClickTool,
  PerformSecondaryActionTool,
  SetValueTool,
  SelectTextTool,
  ScrollTool,
  DragTool,
  PressKeyTool,
  TypeTextTool,
);

export const ComputerUseStateToolkit = Toolkit.make(GetAppStateTool);
