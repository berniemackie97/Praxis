import { AgentProfileId, type AgentProfileSummary } from "@t3tools/contracts/agentProfile";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it } from "vite-plus/test";

import { openVoiceBotChat, type VoiceChatCommands } from "./voiceChat.ts";

const projectId = ProjectId.make("project:work");
const modelSelection = { instanceId: ProviderInstanceId.make("claude"), model: "haiku" };

/** The permissions of the chat that voice mode starts with a bot nobody wrote to yet. */
async function startedWith(input: {
  readonly ceiling: RuntimeMode;
  readonly picked?: RuntimeMode;
  readonly projectDefault: RuntimeMode;
}) {
  const at = DateTime.makeUnsafe(0);
  const bot: AgentProfileSummary = {
    id: AgentProfileId.make("profile:milo"),
    name: "Milo",
    depth: 0,
    spawnPolicy: "never",
    runtimeModeCeiling: input.ceiling,
    projectIds: [],
    createdAt: at,
    updatedAt: at,
  } as unknown as AgentProfileSummary;
  const started: RuntimeMode[] = [];
  const unused = { label: "unused", run: () => Effect.die("not asked for") };
  const startChat = {
    label: "start",
    run: (
      _registry: unknown,
      { input: chat }: { readonly input: { runtimeMode: RuntimeMode; threadId: ThreadId } },
    ) =>
      Effect.sync(() => {
        started.push(chat.runtimeMode);
        return { threadId: chat.threadId };
      }),
  } as unknown as VoiceChatCommands["startChat"];
  const registry = AtomRegistry.make();
  await openVoiceBotChat(
    registry,
    {
      meet: unused,
      openScratch: unused,
      startChat,
      botChats: { resolve: () => Promise.resolve({ status: "missing" } as never) },
    },
    {
      environmentId: EnvironmentId.make("environment"),
      profileId: bot.id,
      profiles: [bot],
      draft: {
        threadId: ThreadId.make("bot-chat-milo"),
        projectId,
        ...(input.picked === undefined ? {} : { runtimeMode: input.picked }),
      },
      newChatDefaults: (project) => ({
        modelSelection,
        runtimeMode: project === projectId ? input.projectDefault : "full-access",
      }),
      uniqueId: () => "one",
    },
  );
  registry.dispose();
  return started;
}

describe("openVoiceBotChat", () => {
  it.each([
    [
      "the draft's",
      { ceiling: "full-access", picked: "approval-required", projectDefault: "full-access" },
      "approval-required",
    ],
    [
      "the project's",
      { ceiling: "full-access", projectDefault: "approval-required" },
      "approval-required",
    ],
    [
      "no more than the bot's",
      { ceiling: "approval-required", picked: "full-access", projectDefault: "full-access" },
      "approval-required",
    ],
  ] as const)("starts a chat with %s permissions", async (_, input, expected) => {
    expect(await startedWith(input)).toEqual([expected]);
  });
});
