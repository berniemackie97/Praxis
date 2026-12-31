import { BOT_MIND_TEXT_MAX_LENGTH, BotMindError, BotMindText } from "@t3tools/contracts/botMind";
import { BotCheckInWhen } from "@t3tools/contracts/botAsk";
import { clampedPositiveInt, OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import {
  MEMORY_SEARCH_LIMIT_DEFAULT,
  MEMORY_SEARCH_LIMIT_MAX,
  MemoryCorrectInput,
  MemoryOperationError,
  MemoryProposal,
  MemoryProposeInput,
  MemoryRecord,
  MemorySearchInput,
  MemorySearchResult,
} from "@t3tools/contracts/logosMemory";
import { TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as BotMind from "../../../logos/BotMind.ts";
import * as LogosMemoryService from "../../../logos/LogosMemoryService.ts";
import * as BotAskService from "../../../orchestration-v2/BotAskService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ThreadSearch from "../../../orchestration-v2/ThreadSearch.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

/** The memory failure, plus the access wrapper's own refusal when a capability is missing. */
const MemoryToolFailure = Schema.Union([MemoryOperationError, OrchestratorMcpFailure]);

const dependencies = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService.ThreadManagementService,
  LogosMemoryService.LogosMemoryService,
  BotMind.BotMind,
];

const MemorySearchTool = Tool.make("memory_search", {
  description:
    "Search this thread's Praxis memory: its project's notes, plus a bot's own or, outside a bot, the owner's personal ones. Returns only active, evidence-backed records, with ids, and never a pending proposal or a forgotten one. Results are scoped to what this thread may read. For a bot answering its person, `pastMessages` holds what the two of you wrote in earlier chats, word for word. When they bring up something from before that you cannot see, call this before you say you do not know it, with the one or two words they would have used then.",
  parameters: MemorySearchInput.mapFields((fields) => ({
    ...fields,
    limit: clampedPositiveInt(MEMORY_SEARCH_LIMIT_MAX).pipe(
      Schema.withDecodingDefault(Effect.succeed(MEMORY_SEARCH_LIMIT_DEFAULT)),
    ),
  })),
  success: MemorySearchResult,
  failure: MemoryToolFailure,
  failureMode: "return",
  dependencies: [...dependencies, ThreadSearch.ThreadSearch],
})
  .annotate(Tool.Title, "Search Praxis memory")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWithoutMemory);

const MemoryProposeTool = Tool.make("memory_propose", {
  description:
    "Propose one memory for review, with evidence: a message/thread id, knowledge citation, tool call, URL, or a short manual note. It stays pending, outside recall, until the owner accepts it in the memory inbox. Use for a durable fact or rule, not a passing detail.",
  parameters: MemoryProposeInput,
  success: MemoryProposal,
  failure: MemoryToolFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Propose a memory")
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWithoutMemory);

const MemoryCorrectTool = Tool.make("memory_correct", {
  description:
    "Correct a memory this caller owns (a bot only its own bot memory), appending an immutable revision. The old text stays in history. Owner-only memory is refused here; it is corrected from the memory inbox.",
  parameters: MemoryCorrectInput.mapFields(Struct.omit(["actor"])),
  success: MemoryRecord,
  failure: MemoryToolFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Correct a memory")
  .annotate(Tool.Destructive, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWithoutMemory);

const RememberRuleTool = Tool.make("remember_rule", {
  description:
    'Use it the moment the person asks for a lasting change in how you or a bot below you behaves or works. It is not for facts or for a request about right now only. Never use it for what you may do without asking, such as approve, publish, delete, send or spend, even when they say it is for good: call ask_setting instead. Write the rule as exactly what to do in the very next reply, keeping their meaning: not "ask fewer questions" but "do not end replies with a question; ask only when you cannot help without the answer".',
  parameters: Schema.Struct({
    rule: BotMindText.annotate({
      description: `One line, at most ${BOT_MIND_TEXT_MAX_LENGTH} characters.`,
    }),
    for: Schema.optionalKey(Schema.String).annotate({
      description:
        "Whose rule it is: `me` (the default), `everyone below me`, or the name of one bot or group below you.",
    }),
  }),
  success: Schema.Struct({
    saved: Schema.Literal(true),
    rule: Schema.String,
    for: Schema.String,
  }),
  failure: Schema.Union([BotMindError, OrchestratorMcpFailure]),
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    BotMind.BotMind,
  ],
})
  .annotate(Tool.Title, "Remember a rule")
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromNonBots)
  // Claude Code defers MCP tools behind ToolSearch, and a bot that has to search for this one never
  // saves.
  .annotate(Tool.Meta, { "anthropic/alwaysLoad": true });

const AskSettingTool = Tool.make("ask_setting", {
  description:
    "Use it when the person says you or a bot below you may from now on approve, publish, delete, spend, book or send something without asking. It shows them a Yes / No question and changes nothing by itself. Files and commands are not set here but under Permissions in this chat's menu.",
  parameters: Schema.Struct({
    what: TrimmedNonEmptyString.check(Schema.isMaxLength(200)).annotate({
      description:
        "What it may do without asking, no wider than they said: `approve designs`, `book restaurants under $50`.",
    }),
    for: Schema.optionalKey(Schema.String).annotate({
      description: "`me` (the default) or the name of one bot below you.",
    }),
    stop: Schema.optionalKey(Schema.Boolean).annotate({
      description:
        "true when they want to be asked again. Copy `what` from your standing requests. Done at once, without a question.",
    }),
  }),
  success: Schema.Struct({
    status: Schema.Literals(["asked", "already", "stopped"]),
    next: Schema.String,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    BotAskService.BotAskService,
  ],
})
  .annotate(Tool.Title, "Ask the person about a setting")
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromNonBots)
  .annotate(Tool.Meta, { "anthropic/alwaysLoad": true });

const OfferCheckInTool = Tool.make("offer_check_in", {
  description:
    "Offer to write to the person first, at one time or as a routine. Use it when they ask for that, or once when they tell you about something coming up that matters to them, like an interview or a result. It shows them a Yes / No question, so call it instead of asking or promising in words: a promise alone sends nothing. Pick a fitting `time` if they gave none. schedule_task is only for work to be done at a time, never for writing to them.",
  parameters: Schema.Struct({
    what: TrimmedNonEmptyString.check(Schema.isMaxLength(200)).annotate({
      description:
        "What you will write about, in words they may read: `how the interview went`, `a short plan for the day`.",
    }),
    ...BotCheckInWhen.fields,
    time: Schema.optionalKey(BotCheckInWhen.fields.time),
    asked: Schema.optionalKey(Schema.Boolean).annotate({
      description: "true only when they asked for this themselves.",
    }),
    stop: Schema.optionalKey(Schema.Boolean).annotate({
      description: "true to end one. Copy `what` from your list. Done at once, without a question.",
    }),
  }),
  success: Schema.Struct({
    status: Schema.Literals(["asked", "already", "stopped"]),
    next: Schema.String,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    BotAskService.BotAskService,
  ],
})
  .annotate(Tool.Title, "Offer to check in")
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromNonBots)
  .annotate(Tool.Meta, { "anthropic/alwaysLoad": true });

const UseSkillTool = Tool.make("use_skill", {
  description:
    "Read the steps of one of your own skills, by its name from your list. Call it first when they want such a job done, before you say anything about it, then follow the steps.",
  parameters: Schema.Struct({ name: TrimmedNonEmptyString }),
  success: Schema.Struct({ steps: Schema.String }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    LogosMemoryService.LogosMemoryService,
  ],
})
  .annotate(Tool.Title, "Use a skill")
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromNonBots)
  .annotate(Tool.Meta, { "anthropic/alwaysLoad": true });

export const MemoryToolkit = Toolkit.make(
  MemorySearchTool,
  MemoryProposeTool,
  MemoryCorrectTool,
  RememberRuleTool,
  AskSettingTool,
  OfferCheckInTool,
  UseSkillTool,
);
