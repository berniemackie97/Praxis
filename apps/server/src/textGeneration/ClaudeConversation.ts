import { TextGenerationError } from "@t3tools/contracts/git";
import type { ClaudeSettings } from "@t3tools/contracts/settings";
import type { OpenProviderConversation } from "@t3tools/provider-core/server/conversation";
import { normalizeCliError } from "@t3tools/provider-core/server/textGenerationUtils";
import { getModelSelectionStringOptionValue } from "@t3tools/shared/model";
import { resolveSpawnCommand } from "@t3tools/shared/shell";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerConfig from "../config.ts";
import {
  type ClaudeModelCatalog,
  normalizeClaudeCatalogEffort,
  resolveClaudeCatalogApiModelId,
  resolveClaudeCatalogEffort,
  resolveClaudeModelSlug,
  scopeClaudeModelCatalog,
} from "../provider/ClaudeModelCatalog.ts";
import {
  hasClaudeManagedMcpConfig,
  makeClaudeEnvironment,
} from "../provider/Drivers/ClaudeHome.ts";
import { readClaudeLaunchArgSettings } from "../provider/Drivers/ClaudeSkills.ts";

const OPERATION = "generateObject";

const ClaudeLine = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("stream_event"),
    event: Schema.Struct({
      delta: Schema.optional(Schema.Struct({ text: Schema.optional(Schema.String) })),
    }),
  }),
  Schema.Struct({
    type: Schema.Literal("result"),
    is_error: Schema.optional(Schema.Boolean),
    result: Schema.optional(Schema.String),
  }),
]);
// Claude prints many other lines, such as its init message, which carry nothing to say.
const decodeLine = Schema.decodeUnknownOption(Schema.fromJsonString(ClaudeLine));
const closed = (detail: string) => new TextGenerationError({ operation: OPERATION, detail });
const encodeLine = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/**
 * A `claude -p` process that stays open and answers one message after another. It loads no tools,
 * settings files, MCP servers or project files, which keeps its context near a thousand tokens.
 */
export const makeClaudeConversation = Effect.fn("makeClaudeConversation")(function* (
  claudeSettings: ClaudeSettings,
  environment: NodeJS.ProcessEnv,
  modelCatalog: Effect.Effect<ClaudeModelCatalog>,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const serverConfig = yield* ServerConfig.ServerConfig;
  const claudeEnvironment = yield* makeClaudeEnvironment(claudeSettings, environment);

  const open: OpenProviderConversation = Effect.fn("ClaudeConversation.open")(
    function* ({ systemPrompt, modelSelection }) {
      // One fixed folder: Claude Code keeps a ~/.claude/projects entry for every cwd it runs in.
      const cwd = path.join(serverConfig.providerStatusCacheDir, "claude-voice");
      yield* fileSystem.makeDirectory(cwd, { recursive: true });
      // A file, because other programs can read a process's arguments and this one holds memories.
      const promptFile = path.join(
        yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-claude-voice-" }),
        "system-prompt.md",
      );
      yield* fileSystem.writeFileString(promptFile, systemPrompt, { mode: 0o600 });
      const catalog = scopeClaudeModelCatalog(yield* modelCatalog, claudeSettings.customModels);
      const model = resolveClaudeModelSlug(catalog, modelSelection.model);
      const effort = normalizeClaudeCatalogEffort(
        catalog,
        resolveClaudeCatalogEffort(
          catalog,
          model,
          getModelSelectionStringOptionValue(modelSelection, "effort"),
        ),
        model,
      );
      const launchArgSettings = yield* readClaudeLaunchArgSettings({
        settings: claudeSettings,
        cwd,
        fileSystem,
        path,
      });
      const spawnCommand = yield* resolveSpawnCommand(
        claudeSettings.binaryPath || "claude",
        [
          "-p",
          "--input-format",
          "stream-json",
          "--output-format",
          "stream-json",
          "--include-partial-messages",
          "--verbose",
          "--model",
          resolveClaudeCatalogApiModelId(catalog, { ...modelSelection, model }),
          ...(effort ? ["--effort", effort] : []),
          "--system-prompt-file",
          promptFile,
          "--settings",
          encodeLine({ ...launchArgSettings, disableAllHooks: true }),
          "--setting-sources",
          "",
          "--tools",
          "",
          "--disable-slash-commands",
          "--no-session-persistence",
          // managed-mcp.json already isolates servers and makes Claude reject this flag.
          ...((yield* hasClaudeManagedMcpConfig()) ? [] : ["--strict-mcp-config"]),
          "--permission-mode",
          "dontAsk",
        ],
        { env: claudeEnvironment },
      );
      const input = yield* Queue.make<string, Cause.Done>();
      yield* Effect.addFinalizer(() => Queue.end(input));
      const child = yield* spawner.spawn(
        ChildProcess.make(spawnCommand.command, spawnCommand.args, {
          env: claudeEnvironment,
          cwd,
          shell: spawnCommand.shell,
          stdin: { stream: Stream.encodeText(Stream.fromQueue(input)) },
          forceKillAfter: "1 second",
        }),
      );

      let stderr = "";
      yield* child.stderr.pipe(
        Stream.decodeText(),
        Stream.runForEach((text) =>
          Effect.sync(() => {
            stderr = (stderr + text).slice(-2_000);
          }),
        ),
        Effect.ignore,
        Effect.forkScoped,
      );
      const replies = yield* Queue.make<typeof ClaudeLine.Type, TextGenerationError>();
      yield* child.stdout.pipe(
        Stream.decodeText(),
        Stream.splitLines,
        Stream.runForEach((line) => {
          const decoded = decodeLine(line);
          return decoded._tag === "Some" ? Queue.offer(replies, decoded.value) : Effect.void;
        }),
        Effect.ignore,
        Effect.andThen(
          Effect.suspend(() =>
            Queue.fail(replies, closed(stderr.trim() || "Claude closed the conversation.")),
          ),
        ),
        Effect.forkScoped,
      );

      const turn = yield* Semaphore.make(1);
      let requests = 0;
      const say = (text: string) =>
        Stream.unwrap(
          Effect.gen(function* () {
            // Released after an interrupted reply has fully drained, so the next one starts clean.
            yield* Effect.acquireRelease(
              Semaphore.take(turn, 1),
              () => Semaphore.release(turn, 1),
              { interruptible: true },
            );
            let finished = false;
            yield* Effect.acquireRelease(
              Queue.offer(
                input,
                `${encodeLine({ type: "user", message: { role: "user", content: text } })}\n`,
              ),
              () =>
                Effect.gen(function* () {
                  if (finished) return;
                  yield* Queue.offer(
                    input,
                    `${encodeLine({
                      type: "control_request",
                      request_id: `voice-${++requests}`,
                      request: { subtype: "interrupt" },
                    })}\n`,
                  );
                  while ((yield* Queue.take(replies)).type !== "result");
                }).pipe(
                  Effect.timeout("5 seconds"),
                  // What still comes would be taken for the next answer, so the session is over.
                  Effect.catch(() =>
                    Queue.fail(replies, closed("Claude did not stop.")).pipe(
                      Effect.andThen(Queue.end(input)),
                    ),
                  ),
                ),
            );
            return Stream.fromQueue(replies).pipe(
              Stream.takeUntil((line) => {
                finished ||= line.type === "result";
                return finished;
              }),
              Stream.mapEffect((line) =>
                line.type === "result"
                  ? line.is_error
                    ? Effect.fail(closed(line.result || "Claude could not answer."))
                    : Effect.succeed("")
                  : Effect.succeed(line.event.delta?.text ?? ""),
              ),
              Stream.filter((delta) => delta !== ""),
            );
          }),
        );
      return { say };
    },
    Effect.mapError((cause) =>
      normalizeCliError("claude", OPERATION, cause, "Could not open a Claude conversation"),
    ),
    Effect.provideService(FileSystem.FileSystem, fileSystem),
  );
  return open;
});
