# Praxis capability gap map

Status: **analysis and plan only.** This document changes no product behavior, adds no
contract, and authorizes no implementation.

Baseline: `main` at `2de1cb9f4d` (post-v0.1.17 sync), read on 2026-12-19. The Rust Praxis
backend is out of scope; this map covers the T3 Code product shell in this repository
(`apps/server`, `apps/web`, `apps/desktop`, `apps/mobile`, `packages/*`).

Companion documents: [Praxis rebaseline](../architecture/praxis-rebaseline/README.md),
[architecture](../internals/01_architecture.md), [providers](../internals/03_providers.md),
[environment auth](../internals/04_environment-auth.md), [remote](../internals/05_remote.md),
[connection runtime](../internals/09_connection-runtime.md), [testing](../internals/15_testing.md).

## 0. How to read this map

- **Maturity** is one of **solid** (shipped, covered by tests, used by real surfaces),
  **partial** (a real substrate exists but does not yet reach the Praxis goal), or **absent**
  (no implementation found on `main`).
- Every row cites the code it describes. When a claim could not be checked from the tree, it
  says **UNVERIFIED** instead of assuming.
- The brief names external products as goal shapes (Skydive, Grok Bot/Dots, Hermes/Logos,
  Paperclip/n8n). Their exact behavior is **UNVERIFIED** here; the map treats each as the
  capability described in the brief itself and does not attribute product-specific features.
- The existing material split is authoritative: Techne/T3 owns interactive conversation,
  Logos owns knowledge and memory, Agora owns workforce state, and Praxis coordinates shared
  identity, transport, providers and scheduling
  ([responsibilities](../architecture/praxis-rebaseline/02-responsibilities.md),
  [owner decisions](../architecture/praxis-rebaseline/00-owner-decisions.md)). A gap is not
  automatically Techne's to fill.

## 1. Capability buckets

### 1.1 Voice / computer use

| Capability                         | What T3 already has (paths)                                                                                                                                                                                                                                                                                                                                                                                                                    | Tests covering it                                                                                                                                                                                                                                              | Maturity | Gap vs the Praxis goal                                                                                                                                                                                                                                                                             |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dictation (speech to text)         | `apps/server/src/speech/SpeechService.ts`, `CloudSpeech.ts`, `SpeechModelStore.ts`, `stream.ts`, `model.ts`, `native.ts`; web capture `apps/web/src/speech/browserVoiceInput.ts`, `browserPcmCapture.ts`, `requestMicrophone.ts`; mobile `apps/mobile/src/features/voice-input/`, `apps/mobile/src/native/voiceTranscription.{ios,android}.ts`; desktop `apps/desktop/src/speech/AppleSpeech.ts`; contracts `packages/contracts/src/speech.ts` | `apps/server/src/speech/*.test.ts` (17 files), `apps/web/src/speech/*.test.ts` and `*.browser.test.ts`, `apps/mobile/src/features/voice-input/*.test.ts`, `apps/mobile/src/native/voiceTranscription.*.test.ts`, `apps/desktop/src/speech/AppleSpeech.test.ts` | solid    | No gap for dictation itself. The goal needs voice as a conversation channel, not only composer input.                                                                                                                                                                                              |
| Read aloud (text to speech)        | `apps/server/src/speech/LocalSpeechSynthesis.ts`, `synthesis.ts`, `synthesisStreams.ts`, `wordAlignment.ts`; web `apps/web/src/speech/readAloud.ts`, `readAloudHighlight.ts`, `apps/web/src/components/chat/ReadAloudButton.tsx`, `ReadAloudBar.tsx`                                                                                                                                                                                           | `LocalSpeechSynthesis.test.ts`, `synthesis*.test.ts`, `readAloudMath.browser.test.ts`, settings browser tests                                                                                                                                                  | solid    | Read-aloud is a UI action. Agent speech inside a live voice session is not modeled.                                                                                                                                                                                                                |
| Raw audio to the agent             | `apps/web/src/speech/useEnvironmentSpeechInput.ts`, `voiceInputSession.ts`; [voice input](../user/voice-input.md)                                                                                                                                                                                                                                                                                                                              | `useEnvironmentSpeechInput.browser.test.tsx`                                                                                                                                                                                                                   | partial  | One-shot audio attachments, not a duplex session.                                                                                                                                                                                                                                                  |
| Hands-free / duplex voice          | none found                                                                                                                                                                                                                                                                                                                                                                                                                                     | none                                                                                                                                                                                                                                                           | absent   | Needs a voice-session model (turn-taking, barge-in, wake or push-to-talk), agent speech output, mobile parity, and cost/usage policy.                                                                                                                                                              |
| Browser computer use               | `apps/server/src/preview/` (`Manager.ts`, `PreviewBrowser.ts`, `ServerBrowser.ts`, `ThreadBrowser.ts`, `SessionControl.ts`, `PreviewTunnel.ts`), `apps/server/src/mcp/PreviewAutomationBroker.ts`, `apps/server/src/mcp/toolkits/preview/`, web `apps/web/src/components/RightPanelTabs.tsx`, desktop `apps/desktop/src/preview/`                                                                                                              | `apps/server/src/preview/*.test.ts` (14 files), `apps/server/src/mcp/PreviewAutomationBroker.test.ts`, `toolkits/preview/{handlers,tools}.test.ts`, `toolkits/previewControls/handlers.test.ts`                                                                | solid    | Strong for the browser. It is not operating-system control.                                                                                                                                                                                                                                        |
| Device computer use                | `apps/server/src/device/` (`DeviceService.ts`, `DeviceHubProxy.ts`, `LocalDeviceHost.ts`, `EasDeviceHost.ts`, `SimlockDeviceHost.ts`, `SshDeviceHost.ts`), `apps/server/src/mcp/toolkits/device/tools.ts`                                                                                                                                                                                                                                      | `apps/server/src/device/*.test.ts`, `apps/server/src/mcp/toolkits/device/handlers.test.ts`, `apps/server/src/mcp/McpDeviceToolkit.test.ts`                                                                                                                     | partial  | iOS Simulator and Android Emulator control (locally or on SSH/EAS device hosts), and it needs the device toolchain. Not desktop apps.                                                                                                                                                              |
| Native desktop app control         | Observation only: `apps/desktop/src/snapShot/` captures a window plus its accessibility tree (`SnapShotAccessibility.ts`, `SnapShotAccessibilityProcess.ts`, `DesktopSnapShot.ts`, `MacSnapShot.ts`, `LinuxSnapShot.ts`). No click/type/key tool exists.                                                                                                                                                                                       | `apps/desktop/src/snapShot/*.test.ts`                                                                                                                                                                                                                          | absent   | The largest computer-use gap: act on arbitrary desktop apps, with a permission model, an audit trail, and an unattended-use policy.                                                                                                                                                                |
| Agent-requested screen observation | SnapShot results become attachments (`packages/contracts/src/chatAttachment.ts`, `SnapShotSource`, `SnapShotAccessibility`), but only the person can trigger a capture.                                                                                                                                                                                                                                                                        | `apps/desktop/src/snapShot/*.test.ts`                                                                                                                                                                                                                          | partial  | An agent cannot ask to see the screen, cannot observe continuously, and the capability is desktop-only.                                                                                                                                                                                            |
| Computer-use permissions           | `ThreadCapabilities.computerUse` (`packages/contracts/src/workspaceContext.ts`) gates preview and device handlers (`apps/server/src/mcp/toolkits/preview/handlers.ts`, `toolkits/device/handlers.ts`); environment scopes in `apps/server/src/auth/RpcAuthorization.ts`; macOS permissions in `apps/desktop/src/permissions/`                                                                                                                  | `apps/server/src/auth/WorkspaceAuthorization.regression.test.ts`, `orchestration-v2/ThreadCapabilitiesService.test.ts`, preview/device handler tests                                                                                                           | partial  | Browser and device are covered, but `computerUse` is derived only for repository workspaces (`deriveThreadCapabilities`), so personal, knowledge and workforce threads cannot drive a browser today. Native computer-use permissions, user consent, audit, and unattended policy are not designed. |

### 1.2 Always-on agents / bot identities / bot-creates-bot

| Capability                     | What T3 already has (paths)                                                                                                                                                                                                                                                                              | Tests covering it                                                                                                       | Maturity | Gap vs the Praxis goal                                                                                |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | -------- | ----------------------------------------------------------------------------------------------------- |
| Durable threads and history    | Event-sourced `apps/server/src/orchestration-v2/` (`Orchestrator.ts`, `EventSink.ts`, `EffectWorker.ts`, `ProjectionStore.ts`, `EventStore.ts`), SQLite `apps/server/src/persistence/`                                                                                                                   | `apps/server/stories/*.story.ts` (13 stories), `Orchestrator.*.test.ts`, `EventSink.test.ts`, `ProjectionStore.test.ts` | solid    | The conversation substrate exists.                                                                    |
| Subagent delegation            | `delegate_task` in `apps/server/src/mcp/toolkits/orchestrator/tools.ts`, `apps/server/src/mcp/OrchestratorMcpService.ts`, `apps/server/src/peer/RemoteDelegation.ts`; [subagents](../user/subagents.md)                                                                                                  | `apps/server/stories/DelegatedTasks.story.ts`, `OrchestratorMcpService.test.ts`, `peer/RemoteDelegation.test.ts`        | solid    | One-shot child tasks, not persistent agents.                                                          |
| Bot creates bot                | Nested children are representable: lineage records parent/root and `subagent` (`packages/contracts/src/orchestrationV2.ts`), projections hold root -> child -> grandchild rows, and a child session receives the same orchestrator MCP tools; modes narrow (`apps/server/src/mcp/delegatedTaskModes.ts`) | `ProjectionStore.test.ts`, `ShellStream.test.ts`, `runtimeLayer.test.ts`, `OrchestratorMcpService.test.ts`              | partial  | There is no bot identity to spawn, no depth or fan-out budget, and no policy for autonomous spawning. |
| Thread provenance and lineage  | `OrchestrationV2AppThreadLineage` (`fork`, `subagent`, side chat, workflow step), `createdBy`/`creationSource` actor fields                                                                                                                                                                              | Contract and projection tests                                                                                           | solid    | Identity of threads, not of agents.                                                                   |
| Autonomous turns on a schedule | `apps/server/src/scheduledTasks/ScheduledTaskService.ts`, `Schedule.ts`, `webhookRoute.ts`; `apps/server/src/scheduling/Scheduler.ts`                                                                                                                                                                    | `ScheduledTaskService*.test.ts`, `Schedule.test.ts`, `Scheduler.test.ts`, webhook tests                                 | solid    | It is prompt-on-timer, project-scoped. There is no agent lifecycle or identity.                       |
| Durable multi-step automation  | `apps/server/src/workflows/` (`WorkflowEngine.ts`, `WorkflowStore.ts`, `WorkflowRuntime.ts`, `WorkflowAgents.ts`, `WorkflowAgentThreads.ts`)                                                                                                                                                             | `workflows/*.test.ts` (5 files, 106 cases in `Workflows.test.ts`)                                                       | solid    | Workflows can run agents, but steps have no agent identity.                                           |
| Background continuation        | `apps/server/src/orchestration-v2/ProviderContinuationService.ts`, `RestartBackgroundNote.ts`, `BackgroundCompactionService.ts`                                                                                                                                                                          | their matching tests                                                                                                    | partial  | Provider-internal continuations, not a user-modeled agent.                                            |
| Host always-on                 | Background service ([background service](../user/background-service.md)), uptime descriptor `apps/server/src/cloud/alwaysOn.ts` (`alwaysOn` on the environment descriptor, `packages/contracts/src/environment.ts`), `apps/server/src/background/KeepAwake.ts`                                           | `cloud/alwaysOn.test.ts`, `background/KeepAwake.test.ts`                                                                | solid    | Solid for host uptime only. It does not give an agent residency.                                      |
| Agent identity / profile       | none. Threads carry title, model selection, runtime mode and tool overrides; no instructions, persona or profile entity. (`packages/contracts/src/orchestrationV2.ts`, `OrchestrationV2ThreadLaunchInput`)                                                                                               | none                                                                                                                    | absent   | Core gap: a named agent that outlives a single thread.                                                |
| Agent roster / lifecycle       | none                                                                                                                                                                                                                                                                                                     | none                                                                                                                    | absent   | No birth, retire, pause, or per-agent state.                                                          |
| Agent inbox / messaging        | Thread send (`t3_thread_send`) and delegated-task completion delivery (`OrchestratorMcpService.ts`, `peer/RemoteDelegation.ts`); milestones `apps/server/src/milestones/MilestoneHub.ts`                                                                                                                 | `OrchestratorMcpService*.test.ts`, `milestones/*.test.ts`                                                               | partial  | No identity-addressed inbox; milestones are an event feed, not an agent.                              |
| Mobile agent awareness         | `apps/mobile/src/features/agent-awareness/` (live activities, notifications)                                                                                                                                                                                                                             | `liveActivityPreferences.test.ts`, `notificationNavigation.test.ts`, `remoteRegistration.test.ts`                       | partial  | Notification surface only.                                                                            |

### 1.3 Persistent memory / knowledge

| Capability                          | What T3 already has (paths)                                                                                                                                                                                                                         | Tests covering it                                                                                                                                                             | Maturity | Gap vs the Praxis goal                                                                                                                         |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Logos pairing and authorization     | `apps/server/src/knowledge/LogosKnowledgeClient.ts`; contracts `packages/contracts/src/knowledge.ts`; `knowledge:read` scope `packages/contracts/src/auth.ts`; local-owner gate `apps/server/src/auth/RpcAuthorization.ts`, `apps/server/src/ws.ts` | `knowledge/LogosKnowledgeClient.test.ts`, `LogosKnowledgeTransport.test.ts`, `LogosKnowledgeParity.test.ts`, `LogosKeychainEvidence.test.ts`, `auth/RpcAuthorization.test.ts` | solid    | Solid only for the `knowledge/1` read contract; nothing else exists.                                                                           |
| Knowledge search and open           | Same client, RPC methods `knowledge.status/pair/search/open/authorization` (`packages/contracts/src/rpc.ts`); web dialog `apps/web/src/knowledge/`                                                                                                  | `apps/web/src/knowledge/knowledgeSurface.test.ts`, `KnowledgeDialog.browser.test.tsx`, `useKnowledgeSurface.browser.test.tsx`                                                 | solid    | Solid but read-only: no collections, graph, import/export, skills, diagnostics, or dedicated Knowledge area.                                   |
| Agent knowledge tools               | none. There is no knowledge toolkit under `apps/server/src/mcp/toolkits/`.                                                                                                                                                                          | none                                                                                                                                                                          | absent   | Agents cannot search or open Logos knowledge unless a separate Logos MCP server is configured (whether Logos ships one is UNVERIFIED).         |
| Citation persistence and revocation | Messages store text; `packages/shared/src/assistantCitations.ts` handles message-to-message quote links, not knowledge citations.                                                                                                                   | `assistantCitations` tests                                                                                                                                                    | absent   | No stored citation records, no revocation/redaction policy, no evidence panel.                                                                 |
| Memory read/write/review            | Only the `memory` capability flag (`packages/contracts/src/workspaceContext.ts`).                                                                                                                                                                   | `packages/contracts/src/workspaceContext.test.ts`                                                                                                                             | absent   | No memory contract, review inbox, correction, deletion, consolidation, or extraction policy.                                                   |
| Conversation history and search     | `apps/server/src/orchestration-v2/ThreadSearch.ts`, projections, web search                                                                                                                                                                         | `ThreadSearch.test.ts`                                                                                                                                                        | solid    | This is thread-bound history, not memory.                                                                                                      |
| Cross-thread recall                 | none                                                                                                                                                                                                                                                | none                                                                                                                                                                          | absent   | An assistant cannot recall across conversations.                                                                                               |
| Governed extraction / learning      | none                                                                                                                                                                                                                                                | none                                                                                                                                                                          | absent   | The owner's propose-only-by-default policy ([owner decisions](../architecture/praxis-rebaseline/00-owner-decisions.md)) has no implementation. |
| Remote knowledge                    | Knowledge RPCs are local-owner only and never reach remote, relay, tunnel, tailnet, guest or MCP callers (`apps/server/src/ws.ts` around the `authorizeKnowledge` guard).                                                                           | `auth/RpcAuthorization.test.ts`                                                                                                                                               | absent   | Refused by design today; a multi-environment Praxis needs a transport and identity decision before knowledge can work remotely.                |

### 1.4 Workflow automation

| Capability                    | What T3 already has (paths)                                                                                                                                                                               | Tests covering it                                                                                                                   | Maturity | Gap vs the Praxis goal                                                        |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | -------- | ----------------------------------------------------------------------------- |
| Durable workflow engine       | `apps/server/src/workflows/WorkflowEngine.ts` (Effect cluster workflow engine with durable deferreds), `WorkflowStore.ts`, `WorkflowRuntime.ts`                                                           | `workflows/Workflows.test.ts`, `WorkflowStore.test.ts`, `WorkflowRuntime.test.ts`                                                   | solid    | Strong existing engine; no need to build another.                             |
| Definitions and versioning    | `apps/server/src/workflows/workflow.ts`, TypeScript definitions on disk ([workflows](../user/workflows.md)), `WorkflowForge.ts`                                                                           | `Workflows.test.ts`, `WorkflowForge.test.ts`                                                                                        | solid    | Definitions are code files. A visual or data-driven builder does not exist.   |
| Triggers                      | `apps/server/src/workflows/triggers.ts` (interval, daily, webhook, issues/PRs), `scheduledTasks/webhookRoute.ts`                                                                                          | `Workflows.test.ts`, webhook tests                                                                                                  | solid    |                                                                               |
| Agent steps                   | `Workflows/WorkflowAgents.ts`, `WorkflowAgentThreads.ts`, `workflowAgent.ts`, `stepServices.ts`                                                                                                           | `Workflows.test.ts`, `WorkflowAgentLinks.test.ts`                                                                                   | solid    | No agent profile/personality on a step.                                       |
| Human approvals and questions | `ask`, `WorkflowQuestion`, web/mobile run screens                                                                                                                                                         | `Workflows.test.ts`, `apps/web/src/components/workflows/WorkflowInbox.browser.test.tsx`                                             | solid    |                                                                               |
| Shared state, signals, pools  | `store`, `signal`, `wait`, `within` in `workflows/workflow.ts`; `WorkflowStore.ts`                                                                                                                        | `Workflows.test.ts`, `WorkflowStore.test.ts`                                                                                        | solid    |                                                                               |
| Surfaces                      | Web `apps/web/src/routes/_chat.workflows.tsx`; mobile `apps/mobile/src/features/workflows/`; CLI `apps/server/src/cli/workflow.ts`; MCP `t3_workflow` in `apps/server/src/mcp/toolkits/workflow/tools.ts` | `toolkits/workflow/handlers.test.ts`, `packages/client-runtime/src/workflows.test.ts`, `apps/web/src/components/workflows/*.test.*` | partial  | Every surface exists, but the mobile run screens have no tests.               |
| Scheduled tasks               | `apps/server/src/scheduledTasks/`, web `_chat.settings.scheduled-tasks.tsx`, MCP `schedule_task`/`list_scheduled_tasks`/`run_scheduled_task_now`                                                          | `ScheduledTaskService*.test.ts`, `Schedule.test.ts`                                                                                 | solid    | Project-scoped (`ScheduledTask.projectId` is required).                       |
| Workspace-scoped automation   | Capability descriptors allow `automations` for personal, knowledge and workforce kinds (`packages/contracts/src/workspaceContext.ts`), but a scheduled task still needs a project.                        | `workspaceContext.test.ts`, `scheduledTask.test.ts`                                                                                 | partial  | Personal automation exists only through a personal project.                   |
| Knowledge/memory steps        | A workflow step can call MCP servers or run an agent, but no typed Logos/Agora step exists.                                                                                                               | `Workflows.test.ts`                                                                                                                 | partial  | No first-class knowledge read, memory proposal, or workforce assignment step. |
| Always-on guarantee           | Runs advance only while the server that started them is online ([workflows](../user/workflows.md)).                                                                                                       | none found                                                                                                                          | partial  | Needs durable worker/residency or an explicit guarantee.                      |

### 1.5 Bucket summary

| Bucket                        | Strongest existing piece                       | Biggest gap                                                           |
| ----------------------------- | ---------------------------------------------- | --------------------------------------------------------------------- |
| Voice / computer use          | Speech pipeline; browser and device automation | Native desktop computer use; duplex voice                             |
| Always-on agents / bots       | Durable threads; delegation; workflows         | No agent identity or lifecycle                                        |
| Persistent memory / knowledge | `knowledge/1` read client                      | No memory, no agent knowledge tools, no citation record               |
| Workflow automation           | Durable workflow engine                        | No bot steps, no workspace-wide automation, no knowledge/memory steps |

## 2. Shared substrate

Each bucket needs the same six platform pieces. The table states what exists and what each bucket still needs.

### 2.1 Provider and model abstraction

**Exists:** the adapter boundary `packages/provider-core/src/server/ProviderAdapter.ts`, `ProviderHost.ts`, `ModelCatalog.ts`, `driver.ts`; instances `apps/server/src/provider/ProviderInstanceRegistry.ts`, `builtInProviderCatalog.ts`, bundled `model-manifest.json`; contracts `packages/contracts/src/modelSelection.ts`; [providers](../internals/03_providers.md). Non-agent text work uses `apps/server/src/textGeneration/TextGeneration.ts`. Speech has its own provider set in `packages/contracts/src/speech.ts` (OpenAI, xAI, OpenRouter, ElevenLabs).

**Bucket needs:**

| Bucket    | Need                                                                      | Status                                    |
| --------- | ------------------------------------------------------------------------- | ----------------------------------------- |
| Voice     | Speech providers separate from agent providers; audio format capabilities | Exists for dictation/read-aloud           |
| Bots      | A profile picks a model/instance; a child never widens its parent's modes | Model part exists; profile part absent    |
| Memory    | Text generation for extraction; Logos is an authority, not a provider     | Text generation exists; extraction absent |
| Workflows | Agent steps already resolve provider instances                            | Exists                                    |

**Gap:** no shared agent-runtime abstraction across interactive, delegated, workflow and voice sessions. Provider ownership for Praxis remains an open platform decision ([providers and platform](../architecture/praxis-rebaseline/06-providers-and-platform.md) §3).

### 2.2 Permissions and capability gates

**Exists:** environment scopes `packages/contracts/src/auth.ts`; per-RPC authorization `apps/server/src/auth/RpcAuthorization.ts`; thread capabilities `packages/contracts/src/workspaceContext.ts` enforced by `apps/server/src/orchestration-v2/ThreadCapabilitiesService.ts`; runtime modes `RuntimeMode` plus `orchestration-v2/RuntimePolicy.ts`; MCP access declarations `apps/server/src/mcp/McpToolAccess.ts`; managed policy `apps/server/src/policy/ManagedPolicy.ts`; link fencing `apps/server/src/mcp/linkOrigin.ts`; dispatch limits `orchestration-v2/DispatchModeLimit.ts`.

**Bucket needs:**

| Bucket    | Need                                                                | Status  |
| --------- | ------------------------------------------------------------------- | ------- |
| Voice     | Microphone consent (client), computer-use capability, audio privacy | Partial |
| Bots      | Spawn budget, autonomy policy, per-agent tool policy                | Absent  |
| Memory    | Knowledge scope, consent, retention, revocation                     | Absent  |
| Workflows | Mode ceilings already apply to runs and MCP callers                 | Solid   |

**Gap:** there is no agent-level policy object, no spawn budget, no native computer-use consent model, and no memory scope. The capability descriptor is the right place to extend, because it already narrows by scopes and runtime mode and fails closed (`hasThreadCapability`).

### 2.3 Durable state

**Exists:** event-sourced orchestration `apps/server/src/orchestration-v2/Orchestrator.ts`, `EventSink.ts`, `EffectWorker.ts`, `ProjectionStore.ts`, `EventStore.ts`; SQLite `apps/server/src/persistence/`; fork migration ledger `apps/server/src/persistence/PraxisMigrations/` with `001_ProjectionProjectsKind.ts`; 16 workflow migrations and the scheduled-task tables under `apps/server/src/persistence/Migrations/`.

**Bucket needs:** a bot/profile table, per-agent activity and inbox projections, memory-proposal references, knowledge-citation records, and voice-session records. The architecture rule stays: one canonical store per kind of data. Memory belongs to Logos and workforce state to Agora; Techne may store only references and display caches ([data and security](../architecture/praxis-rebaseline/08-data-security-and-migration.md)).

**Gap:** no bot, memory, citation or voice-session schema. Fork migrations must keep using the `praxis_sql_migrations` ledger, never upstream's.

### 2.4 MCP tools

**Exists:** gateway `apps/server/src/mcp/McpGateway.ts`, HTTP server `McpHttpServer.ts`, access declarations `McpToolAccess.ts`, per-thread servers `AgentMcpServers.ts`, tool resolution `resolveAgentTools.ts`, OAuth `apps/server/src/auth/McpOAuth.ts`, and 18 toolkits under `apps/server/src/mcp/toolkits/` (including orchestrator, thread, project, worktree, preview, device, workflow, pull requests and issues).

**Bucket needs:**

| Bucket               | Need                                                               | Status  |
| -------------------- | ------------------------------------------------------------------ | ------- |
| Voice / computer use | Preview and device tools already exist                             | Solid   |
| Bots                 | Spawn tools exist (`delegate_task`, `create_threads`); no identity | Partial |
| Memory               | Knowledge search/open, memory propose/review                       | Absent  |
| Workflows            | `t3_workflow` exists                                               | Solid   |

**Gap:** no knowledge or memory toolkit, and no agent-profile toolkit. Any new tool must declare an access level statically and refuse outside callers where it is thread-only ([environment auth](../internals/04_environment-auth.md)).

### 2.5 Client surfaces (web / desktop / mobile)

**Exists:** web `apps/web/src`; desktop Electron `apps/desktop/src`; mobile `apps/mobile/src`; Nitro mobile `apps/mobile-nitro`; shared domain state `packages/client-runtime/src/state/`.

| Bucket       | Web                          | Desktop                               | Mobile                                                           |
| ------------ | ---------------------------- | ------------------------------------- | ---------------------------------------------------------------- |
| Voice        | Dictation + read aloud       | Dictation (Apple Speech) + read aloud | Dictation only                                                   |
| Computer use | Browser and device panels    | Browser, device, SnapShot             | Browser/device via remote environment (UNVERIFIED device parity) |
| Knowledge    | Search/open dialog in chat   | Same web UI                           | Absent                                                           |
| Bots         | Threads only                 | Threads only                          | Threads + agent awareness                                        |
| Workflows    | Runs, questions, definitions | Same web UI                           | Run views (no mobile workflow tests found)                       |

**Gap:** there is no Home, Agents, Knowledge, Memory or Activity area yet; knowledge is a chat dialog and mobile has no knowledge surface.

### 2.6 Remote and multi-environment behavior

**Exists:** peer links and forwarding `apps/server/src/peer/` (`PeerLinks.ts`, `PeerForwarding.ts`, `RemoteDelegation.ts`, `handoff/ThreadHandoff.ts`); cloud linking `apps/server/src/cloud/CloudLink.ts`; SSH `packages/ssh`; Tailscale `packages/tailscale`; relay `infra/relay`; docs [remote](../internals/05_remote.md).

| Bucket       | Remote behavior today                                                          | Gap                                                       |
| ------------ | ------------------------------------------------------------------------------ | --------------------------------------------------------- |
| Voice        | Audio can be transcribed on a connected environment                            | None material                                             |
| Computer use | Preview tunnels loopback for a remote environment                              | Native control of a remote machine is not modeled         |
| Bots         | `delegate_task` can target a linked environment; `RemoteDelegation` follows it | No agent identity across environments                     |
| Memory       | Knowledge is local-owner only                                                  | The main remote gap                                       |
| Workflows    | Agent steps can run in linked environments (`WorkflowStep.environmentId`)      | Shared scheduling authority is still a Praxis #3 decision |

**Gap:** knowledge/memory cannot cross an environment boundary today, and agent identity across environments belongs to Praxis #3, not Techne.

### 2.7 Substrate matrix

`solid` = ready to reuse; `partial` = exists but must be extended; `absent` = must be built.

| Substrate                      | Voice / computer use | Bots                 | Memory / knowledge      | Workflows |
| ------------------------------ | -------------------- | -------------------- | ----------------------- | --------- |
| Provider/model abstraction     | solid (speech)       | partial (no profile) | partial (no extraction) | solid     |
| Permissions / capability gates | partial              | partial              | absent                  | solid     |
| Durable state                  | partial              | partial              | partial                 | solid     |
| MCP tools                      | solid                | partial              | absent                  | solid     |
| Client surfaces                | partial              | partial              | partial                 | solid     |
| Remote / multi-environment     | partial              | partial              | absent                  | partial   |

## 3. Overlap analysis: build once

| Shared primitive                   | Serves                                                  | Why it is the same build                                                                                                                                                                                            |
| ---------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Agent profile / identity**       | Bots, memory scope, workflow agent steps, voice persona | All four need "who is acting": a name, instructions, model preference, tool policy and memory scope. One profile entity can be referenced by a thread, a delegated task, a workflow agent step and a voice session. |
| **Capability descriptor + scopes** | All four                                                | Every bucket needs narrowing (computer use, spawn, knowledge, automation). `ThreadCapabilities` already does this for a thread; an agent-level policy should reuse the same fail-closed functions.                  |
| **Event-sourced durable state**    | Bots, memory, workflows, voice sessions                 | The same command/event/projection/outbox machinery can persist agent activity, memory proposals (references), citations and voice-session lifecycle.                                                                |
| **MCP toolkit pattern**            | All four                                                | Preview/device, orchestrator, workflow and future knowledge/memory/profile tools all use the same declaration, access and handler layer.                                                                            |
| **Milestones / activity feed**     | Bots, memory review, workflow questions, voice sessions | `MilestoneHub` already carries actor, thread, parent and kind; it is the natural feed for "agent needs you" across buckets.                                                                                         |
| **Provider abstraction**           | Bots, workflows, voice, memory extraction               | Agent steps and voice already resolve provider instances; text generation is the non-agent path.                                                                                                                    |
| **Client-runtime state slices**    | All four                                                | One state pattern for profiles, knowledge, workflows and agent activity across web and mobile.                                                                                                                      |
| **Peer forwarding**                | Bots, workflows, computer use                           | Remote delegation and linked-environment execution are the same transport; memory is the exception until Praxis decides its transport.                                                                              |

Ordering implication: **identity first, then knowledge tools, then residency, then automation, then the memory loop.** Each later slice consumes the profile primitive instead of inventing another agent concept.

## 4. Recommended first vertical slice: A1 - Agent profile and spawn contract

### 4.1 Why this is first (dependency and risk)

- **No external dependency.** It is Techne-owned configuration, explicitly allowed by
  [responsibilities](../architecture/praxis-rebaseline/02-responsibilities.md) §4.3. It does not
  need the Logos or Agora contracts (G2) or a Praxis identity decision to be useful.
- **It is the keystone.** Memory scope, workflow agent steps, bot identity and voice persona all
  need the same primitive. Building it first avoids four separate agent concepts.
- **It fits the existing execution path.** `thread.create` already accepts `modelSelection`,
  `runtimeMode`, `interactionMode` and `toolOverrides`
  (`packages/contracts/src/orchestrationV2.ts`), so a profile is expansion of existing fields,
  not a second runtime.
- **Risk is containable and must be contained now.** A profile that could widen a child's tools
  or runtime mode would be a security regression. The slice must resolve through
  `RuntimePolicy`, `ThreadCapabilitiesService` and `McpToolAccess` narrowing from day one.
- **It does not create a competing Praxis registry.** The profile is a local UX/config bundle;
  the cross-component agent identity stays with Praxis #3 (owner decision 15).

Rejected alternatives: a memory-review inbox first is blocked on the Logos management contract;
native computer use first has the highest permission and safety risk with no reusable identity;
duplex voice first rests on an unverified audio matrix.

### 4.2 Scope

In: profile contract, store, service, WS RPC, MCP read/spawn surface, thread launch and delegation
references, workflow agent-step option, web management/picker surface, tests.

Out: always-on residency, a bot roster, personality marketplace, cross-environment identity,
memory reads or writes (the profile may carry an opaque `memoryScope`, but nothing enforces it
until the Logos contract), mobile UI, and provider-native subagent configuration.

### 4.3 Contract shape (proposal)

```ts
AgentProfileId = branded string

AgentProfile = {
  id: AgentProfileId
  name: TrimmedNonEmptyString          // unique per environment
  description?: string                // one line for pickers
  instructions: string                // bounded, e.g. 32k chars, stored locally
  modelSelection?: ModelSelection     // absent = inherit the launching thread
  runtimeModeCeiling?: RuntimeMode    // never above the caller's mode or managed policy
  toolPolicy?: ThreadToolOverrides    // disabled MCP servers and skills only, never additions
  memoryScope?: {                     // opaque to Techne; Logos owns its meaning
    kind: "profile" | "project" | "personal"
    ref?: string
  }
  createdAt: IsoDateTime
  updatedAt: IsoDateTime
}
```

Resolution rule (pure function, tested in contracts):

```text
effective = narrow(
  profile,
  threadCapabilities(project kind, caller scopes, runtime mode),
  managedPolicy,
  parentThread (for delegation)
)
```

A missing or deleted profile fails closed. A profile can only remove tools or lower modes.

### 4.4 Server service

- `apps/server/src/agentProfiles/AgentProfileService.ts` - the domain service (list/get/create/
  update/delete/resolve). One module, errors and schemas first, then `make`, then `layer`, per
  [effect services](../internals/02_effect-services.md).
- `apps/server/src/agentProfiles/AgentProfileStore.ts` - SQLite persistence.
- `apps/server/src/persistence/PraxisMigrations/002_AgentProfiles.ts` - fork migration in the
  `praxis_sql_migrations` ledger; never renumber upstream migrations.
- Consumers: `orchestration-v2/ThreadLaunchService.ts` (launch), `OrchestratorMcpService.ts`
  (delegation), `workflows/WorkflowAgents.ts` (agent steps), `orchestration-v2/RuntimePolicy.ts`
  (narrowing), `ws.ts` (RPC admission).

### 4.5 MCP / tool surface

- New read tools `t3_agent_profile_list`, `t3_agent_profile_read` (thread and outside access
  declared like other thread tools).
- `agentProfileId?: AgentProfileId` on `delegate_task` and `create_threads` in
  `apps/server/src/mcp/toolkits/orchestrator/tools.ts`; the child resolves the profile under the
  parent's mode and tool ceiling.
- The workflow SDK's `T3.agent` step gains an `agentProfileId` option; no new `t3_workflow`
  action is needed.
- No write tool in the first slice: profiles are managed from the authenticated client UI, which
  keeps the MCP surface small.

### 4.6 Client surface

- `packages/client-runtime/src/state/agentProfiles.ts` plus command atoms.
- Web: Settings -> Agents (list, create, edit, delete) and a profile picker in the new-thread /
  delegate composer; a profile chip in the thread header.
- Mobile: deferred. Threads created with a profile still render; no profile management.

### 4.7 TDD plan (tests first)

1. **Contracts** `packages/contracts/src/agentProfile.test.ts`: decode/encode, bounds, unknown
   fields, defaults, and the pure `resolveAgentProfile` narrowing table (profile cannot add a
   tool, raise a mode, or exceed managed policy; deleted profile fails closed).
2. **Store and service** `apps/server/src/agentProfiles/AgentProfileStore.test.ts`,
   `AgentProfileService.test.ts`: CRUD, unique names, soft/hard delete behavior, migration from a
   pre-profile database, and idempotent replay.
3. **Domain story** `apps/server/stories/AgentProfiles.story.ts` using the Story DSL
   (`apps/server/testkit/story/Story.ts`): launch with a profile applies model/tool overrides;
   editing the profile does not mutate a live thread; delegation with a profile cannot exceed
   the parent's mode or tools; an unknown profile is refused.
4. **MCP toolkit** `apps/server/src/mcp/toolkits/orchestrator/tools.test.ts` (extend, do not
   duplicate) plus `apps/server/src/mcp/OrchestratorMcpService.test.ts` where the service is
   involved, using `apps/server/testkit/McpToolkitSupport.ts`: access declarations, outside-client
   refusal, and child mode narrowing.
5. **Workflow step** extend `apps/server/src/workflows/WorkflowRuntime.test.ts`: an agent step
   with a profile resolves it once and a deleted profile pauses the step with a typed error.
6. **Web** `apps/web/src/agentProfiles/agentProfilePicker.logic.test.ts` and
   `AgentProfileSettings.browser.test.tsx` with `apps/web/test/render.tsx`: picker state, empty
   state, save/delete, and no UI-only gating (a denied profile shows the server error).

Harnesses already provided: Story DSL (`apps/server/testkit/story/`), deterministic adapter and
`Replay (dev)` fixtures (`apps/server/testkit/ProviderReplayHarness.ts`,
`packages/provider-testing/src/adapterHarness.ts`), scheduled-task harness where a test needs
timing (`apps/server/testkit/ScheduledTaskHarness.ts`), MCP toolkit support
(`apps/server/testkit/McpToolkitSupport.ts`), and the web render harness (`apps/web/test/render.tsx`).

### 4.8 Files and areas touched

`packages/contracts/src/{agentProfile,index,rpc,orchestrationV2,orchestratorMcp}.ts`;
`apps/server/src/agentProfiles/*`;
`apps/server/src/persistence/{Migrations.ts,PraxisMigrations/002_AgentProfiles.ts}`;
`apps/server/src/orchestration-v2/{ThreadLaunchService,ThreadManagementService,RuntimePolicy,ProjectionStore,Orchestrator}.ts`;
`apps/server/src/mcp/toolkits/orchestrator/{tools,handlers}.ts` and
`apps/server/src/mcp/OrchestratorMcpService.ts`;
`apps/server/src/workflows/{workflowAgent,WorkflowAgents}.ts`;
`apps/server/src/ws.ts`; `packages/client-runtime/src/state/*`;
`apps/web/src/agentProfiles/*` and the settings/composer components that mount it; tests beside
each.

### 4.9 Explicitly deferred

Always-on residency and a bot roster; bot-to-bot messaging beyond delegated tasks; memory
read/write or extraction; cross-environment agent identity; personality or avatar generation;
mobile management UI; provider-native subagent configuration; any Praxis-wide registry.

## 5. Sequenced roadmap

| #   | Slice                                                       | Bucket              | Depends on                                                | Acceptance                                                                                                                                                 |
| --- | ----------------------------------------------------------- | ------------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **A1 Agent profile and spawn contract**                     | Always-on agents    | -                                                         | A thread, delegated task and workflow agent step can use a named profile; modes/tools never widen; web management works.                                   |
| 2   | **M1 Knowledge agent tools and citation records**           | Memory / knowledge  | A1 (profile memory scope), existing `knowledge/1`         | An agent can search/open Logos through a T3 MCP tool; the turn stores citation references and revocation redacts them.                                     |
| 3   | **A2 Always-on agent residency and activity inbox**         | Always-on agents    | A1, M1 (optional), workflows, scheduled tasks, milestones | A profile can be bound to triggers and stay reachable; its activity and pending questions appear in one inbox; restart recovers without duplicate effects. |
| 4   | **W1 Workspace-scoped automations and profile-aware steps** | Workflow automation | A1, A2                                                    | Scheduled tasks and workflows work for personal/knowledge/workforce workspaces, and agent steps can select profiles.                                       |
| 5   | **M2 Governed memory proposal and review**                  | Memory / knowledge  | M1, Logos management contract (G2), A1                    | Configurable propose-only extraction, review/correct/forget, consolidation, and revocation end to end.                                                     |

Parallel experience tracks, not part of the five: **V1 duplex voice session** (needs a hardware
and provider decision) and **C1 native desktop computer use** (needs a permission and safety
model). Both should consume A1 identity and the capability descriptor rather than inventing
their own.

Dependency graph:

```text
A1 ──► M1 ──► A2 ──► W1
 │      │      │
 │      └──────┴──► M2 (also needs G2)
 ├──► V1 (also needs audio matrix)
 └──► C1 (also needs permission model)
```

## 6. Open decisions for the owner

1. **Agent identity authority.** Is an agent profile local Techne configuration, a Praxis-wide identity, or both (local bundle referencing a Praxis identity)? Owner decision 15 points to Praxis #3; A1 assumes a local bundle only.
2. **What a profile contains.** Instructions/personality in the profile, or a reference to a skill / `AGENTS.md` / Logos learning artifact? This decides duplication risk with Logos skills.
3. **Where profiles live.** SQLite projection in this repo (A1's assumption) versus `settings.json` versus a Praxis service. The choice affects sync and multi-environment behavior.
4. **Memory scope semantics.** Who interprets `memoryScope` (Logos), and does Techne ever store memory? The answer decides whether A1's field is a reference or premature.
5. **Knowledge transport and remote access.** Keep `knowledge/1` over HTTP with local-owner-only access, or move to MCP / a Praxis transport? Knowledge currently cannot work remotely at all.
6. **Voice shape.** Duplex provider-native voice versus STT -> agent -> TTS; which providers; wake word or push-to-talk; mobile parity; cost caps.
7. **Computer-use boundary.** Browser and device control only, or native desktop input? Which consent model, audit trail, and unattended policy? Does an agent ever act while the user is away?
8. **Always-on policy.** Background service residency versus on-demand; whether subscription-backed providers may run unattended; concurrency and budget limits on a 16 GB machine.
9. **Bot data model.** Is a bot a profile, a long-lived thread, or a new entity? What happens to its threads when it is retired or deleted?
10. **Workflow definition format.** Keep TypeScript-on-disk, or add a data-driven/visual definition that bots can author? Who may edit definitions?
11. **Mobile scope.** Which of Knowledge, Memory, Agents and Activity must work on a phone in the first release?
12. **Approval authority.** Which subsystem owns each approval record (Agora, workflows, MCP, Techne sessions) so the unified inbox stays a presentation and never a second authority?

## Appendix: verification log

- Read: `docs/internals/{00,01,02,03,04,05,09,15}_*.md`, all twelve `docs/architecture/praxis-rebaseline/*.md`, and `docs/user/{voice-input,browser,workflows,subagents,permission-modes,background-service,snap-shot}.md`.
- Inspected the code paths cited in every table row, including the Praxis-specific delta against upstream (`git diff` from the upstream merge base to `2de1cb9f4d`): `knowledge/`, `packages/contracts/src/knowledge.ts`, `workspaceContext.ts`, `ThreadCapabilitiesService.ts`, `RuntimePolicy.ts`, `apps/web/src/knowledge/`, `PraxisMigrations/`, and `packages/shared/src/praxisIsolation.ts`.
- No tests, builds, installs, or runtime checks were executed; the brief forbids them. Maturity is therefore a code-and-test-coverage judgment, not a runtime result.
- **UNVERIFIED:** runtime behavior of any bucket; mobile device behavior; whether Logos ships an MCP server; the live provider support matrix; exact Skydive/Grok Bot/Hermes/Paperclip behavior; any Praxis #3 identity, transport or provider decision.
