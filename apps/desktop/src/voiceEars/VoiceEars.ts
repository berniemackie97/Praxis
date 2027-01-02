// oxlint-disable effecttsgo/node-builtin-import -- The listening worker is a Node child process with an IPC channel.
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";

import type {
  DesktopVoiceEarsAccess,
  DesktopVoiceEarsCommand,
  DesktopVoiceEarsEvent,
  DesktopVoiceEarsSetup,
  DesktopVoiceEarsStartInput,
} from "@t3tools/contracts/ipc";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as ElectronPowerMonitor from "../electron/ElectronPowerMonitor.ts";
import * as ElectronShell from "../electron/ElectronShell.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import { VOICE_EARS_EVENT_CHANNEL } from "../ipc/channels.ts";
import { appleSpeechHelper } from "../speech/AppleSpeech.ts";
import { holdBackgroundThrottlingOff } from "../window/backgroundThrottling.ts";
import { VOICE_PRINT_FILE, type VoiceEarsWorkerRequest } from "./voiceEarsMessages.ts";

/**
 * Listens for voice mode, only between `start` and `stop`. What it hears reaches the page that
 * started it and nobody else, and it ends with that page. It also ends when the Mac locks or
 * sleeps, and the page hears when the Mac is in use again.
 */
export class VoiceEars extends Context.Service<
  VoiceEars,
  {
    readonly supported: Effect.Effect<boolean>;
    /** What is in place, without asking the person for anything. */
    readonly setup: Effect.Effect<DesktopVoiceEarsSetup>;
    /** Has macOS ask, or opens System Settings where it was turned down. */
    readonly allow: (access: DesktopVoiceEarsAccess) => Effect.Effect<void>;
    readonly start: (input: DesktopVoiceEarsStartInput) => Effect.Effect<void>;
    readonly command: (command: DesktopVoiceEarsCommand) => Effect.Effect<void>;
    readonly stop: Effect.Effect<void>;
    /** Deletes what it knows of the person's voice. */
    readonly forget: Effect.Effect<void>;
  }
>()("@t3tools/desktop/voiceEars/VoiceEars") {}

interface Session {
  readonly page: Electron.WebContents;
  readonly tell: (request: VoiceEarsWorkerRequest) => void;
  readonly end: () => void;
}

const decodeAccess = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ value: Schema.String })),
);

const workerPath = NodePath.join(__dirname, "voiceEars", "VoiceEarsWorker.cjs");

function openSession(page: Electron.WebContents, onEnd: (session: Session) => void): Session {
  const worker = NodeChildProcess.fork(workerPath, [], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    execArgv: [],
    stdio: ["ignore", "ignore", "inherit", "ipc"],
  });
  const send = (event: DesktopVoiceEarsEvent) => {
    if (!ended && !page.isDestroyed()) page.send(VOICE_EARS_EVENT_CHANNEL, event);
  };
  let ended = false;
  const onNavigation = (
    event: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>,
  ) => {
    if (event.isMainFrame && !event.isSameDocument) end();
  };
  const end = () => {
    if (ended) return;
    ended = true;
    page.removeListener("did-start-navigation", onNavigation);
    page.removeListener("render-process-gone", end);
    page.removeListener("destroyed", end);
    worker.kill();
    holdBackgroundThrottlingOff(page, "voice-mode", false);
    onEnd(session);
  };
  const fail = (detail: string) => {
    send({ type: "stopped", reason: "failed", detail });
    end();
  };
  const session: Session = {
    page,
    tell: (request) => {
      if (worker.connected) worker.send(request, () => undefined);
    },
    end,
  };
  worker.on("message", (event) => {
    const heard = event as DesktopVoiceEarsEvent;
    send(heard);
    if (heard.type === "stopped") end();
  });
  worker.once("error", (cause) => fail(cause.message));
  worker.once("exit", () => fail("Listening stopped."));
  // The conversation runs in the page, which usually sits behind what its owner is working on.
  holdBackgroundThrottlingOff(page, "voice-mode", true);
  page.on("did-start-navigation", onNavigation);
  page.on("render-process-gone", end);
  page.once("destroyed", end);
  return session;
}

export const layer = Layer.effect(
  VoiceEars,
  Effect.gen(function* () {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    const fileSystem = yield* FileSystem.FileSystem;
    const powerMonitor = yield* ElectronPowerMonitor.ElectronPowerMonitor;
    const electronWindow = yield* ElectronWindow.ElectronWindow;
    const shell = yield* ElectronShell.ElectronShell;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const helper = yield* appleSpeechHelper;
    const directory = environment.path.join(environment.stateDir, "voice-ears");
    const printPath = environment.path.join(directory, VOICE_PRINT_FILE);

    /** The helper reads it, since Electron cannot for the sound of other apps. */
    const readAccess = Effect.fn("VoiceEars.readAccess")(function* (...args: readonly string[]) {
      if (helper === undefined) return { microphone: "denied", "mac-sound": "denied" };
      const output = yield* spawner.string(
        ChildProcess.make(helper, args, { stdin: "ignore", stderr: "ignore" }),
      );
      const [microphone, macSound] = (yield* decodeAccess(output)).value.split(",");
      return { microphone, "mac-sound": macSound };
    });
    let current: Session | undefined;
    /** The page that asked to listen, until its session is open. */
    let starting: Electron.WebContents | undefined;
    /** Counts starts and stops, so a start that was overtaken while it prepared gives up. */
    let latest = 0;

    const stop = Effect.sync(() => {
      latest += 1;
      starting = undefined;
      current?.end();
    });
    yield* Effect.addFinalizer(() => stop);
    let locked = false;
    let paused: Electron.WebContents | undefined;
    const tell = (page: Electron.WebContents, event: DesktopVoiceEarsEvent) => {
      if (!page.isDestroyed()) page.send(VOICE_EARS_EVENT_CHANNEL, event);
    };
    const pause = () => {
      latest += 1;
      const page = current?.page ?? starting;
      starting = undefined;
      if (page === undefined) return;
      paused = page;
      current?.end();
      tell(page, { type: "stopped", reason: "paused" });
    };
    const unpause = () => {
      if (locked || paused === undefined) return;
      tell(paused, { type: "unpaused" });
      paused = undefined;
    };
    yield* powerMonitor.onSimpleEvent("lock-screen", () => {
      locked = true;
      pause();
    });
    yield* powerMonitor.onSimpleEvent("unlock-screen", () => {
      locked = false;
      unpause();
    });
    yield* powerMonitor.onSimpleEvent("suspend", pause);
    yield* powerMonitor.onSimpleEvent("resume", unpause);

    return VoiceEars.of({
      supported: Effect.succeed(helper !== undefined),
      setup: Effect.gen(function* () {
        const access = yield* readAccess("access");
        return {
          microphone: access.microphone === "granted",
          macSound: access["mac-sound"] === "granted",
          knowsVoice: yield* fileSystem.exists(printPath),
        };
      }).pipe(Effect.orDie),
      allow: Effect.fn("VoiceEars.allow")(function* (access) {
        // macOS asks once; after a no, only System Settings can change it.
        if ((yield* readAccess("access"))[access] === "denied")
          yield* shell.openSystemSettings(access);
        else yield* readAccess("allow", access);
      }, Effect.orDie),
      start: Effect.fn("VoiceEars.start")(function* (input) {
        yield* stop;
        paused = undefined;
        const own = latest;
        const window = yield* electronWindow.main;
        if (helper === undefined || Option.isNone(window)) return;
        starting = window.value.webContents;
        if (locked) return pause();
        yield* fileSystem.makeDirectory(directory, { recursive: true }).pipe(Effect.ignore);
        if (own !== latest || window.value.isDestroyed()) return;
        starting = undefined;
        current = openSession(window.value.webContents, (ended) => {
          if (current === ended) current = undefined;
        });
        current.tell({ type: "start", ...input, helper, directory, appPid: process.pid });
      }),
      command: Effect.fn("VoiceEars.command")((command) =>
        Effect.sync(() => current?.tell(command)),
      ),
      stop,
      forget: stop.pipe(
        Effect.andThen(fileSystem.remove(printPath, { force: true })),
        Effect.orDie,
      ),
    });
  }),
);
