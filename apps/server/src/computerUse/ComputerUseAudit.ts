import type { ComputerUseActionKind, ComputerUseApp } from "@t3tools/contracts/computerUse";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";

const AUDIT_MAX_BYTES = 5 * 1024 * 1024;
const MAX_RECENT_APPS = 200;
const RECENT_APP_DAYS = 14;

const AuditEntry = Schema.Struct({
  at: Schema.String,
  threadId: Schema.optional(Schema.String),
  tool: Schema.String,
  app: Schema.optional(Schema.String),
  elementIndex: Schema.optional(Schema.String),
  outcome: Schema.Literals(["ok", "error"]),
  errorCode: Schema.optional(Schema.String),
});
type AuditEntry = typeof AuditEntry.Type;

const AppUsage = Schema.Struct({
  name: Schema.String,
  bundleIdentifier: Schema.optional(Schema.String),
  path: Schema.String,
  lastUsedAt: Schema.String,
  useCount: Schema.Int,
});
type AppUsage = typeof AppUsage.Type;

const AppUsageFile = Schema.Struct({
  version: Schema.Literal(1),
  apps: Schema.Record(Schema.String, AppUsage),
});

const encodeAudit = Schema.encodeSync(Schema.fromJsonString(AuditEntry));
const encodeUsage = Schema.encodeSync(Schema.fromJsonString(AppUsageFile));
const decodeUsage = Schema.decodeUnknownOption(Schema.fromJsonString(AppUsageFile));

export interface ComputerUseAuditInput {
  readonly tool: ComputerUseActionKind;
  readonly app?: string | undefined;
  readonly elementIndex?: string | undefined;
  readonly outcome: "ok" | "error";
  readonly errorCode?: string | undefined;
  readonly threadId?: string | undefined;
  /** Present only on a successful get_app_state, which also updates the recent-app catalog. */
  readonly usedApp?: ComputerUseApp | undefined;
}

export interface ComputerUseRecentApp {
  readonly name: string;
  readonly bundleIdentifier?: string | undefined;
  readonly path: string;
  readonly lastUsedAt: string;
  readonly useCount: number;
}

export class ComputerUseAudit extends Context.Service<
  ComputerUseAudit,
  {
    readonly record: (input: ComputerUseAuditInput) => Effect.Effect<void>;
    readonly recentApps: Effect.Effect<ReadonlyArray<ComputerUseRecentApp>>;
  }
>()("t3/computerUse/ComputerUseAudit") {}

const emptyUsage: Readonly<Record<string, AppUsage>> = {};

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = path.join(config.logsDir, "computer-use");
  const auditPath = path.join(directory, "audit.ndjson");
  const rotatedPath = `${auditPath}.1`;
  const usagePath = path.join(config.stateDir, "computer-use", "app-usage.json");
  const lock = Semaphore.makeUnsafe(1);
  const usage = yield* Ref.make<Readonly<Record<string, AppUsage>>>(emptyUsage);

  const ensureDirectory = fileSystem
    .makeDirectory(directory, { recursive: true })
    .pipe(Effect.ignore);

  const rotateIfNeeded = Effect.gen(function* () {
    const info = yield* fileSystem.stat(auditPath).pipe(Effect.orElseSucceed(() => undefined));
    if (info === undefined || Number(info.size) < AUDIT_MAX_BYTES) return;
    yield* fileSystem.remove(rotatedPath).pipe(Effect.ignore);
    yield* fileSystem.rename(auditPath, rotatedPath).pipe(Effect.ignore);
  });

  const readUsage = Effect.gen(function* () {
    const raw = yield* fileSystem
      .readFileString(usagePath)
      .pipe(Effect.orElseSucceed(() => undefined));
    if (raw === undefined) return emptyUsage;
    const decoded = decodeUsage(raw);
    return decoded._tag === "Some" ? decoded.value.apps : emptyUsage;
  });

  const prune = (apps: Readonly<Record<string, AppUsage>>, nowMillis: number) => {
    const cutoff = nowMillis - RECENT_APP_DAYS * 24 * 60 * 60 * 1000;
    const kept = Object.entries(apps)
      .filter(([, entry]) => Date.parse(entry.lastUsedAt) >= cutoff)
      .sort(([, left], [, right]) => Date.parse(right.lastUsedAt) - Date.parse(left.lastUsedAt))
      .slice(0, MAX_RECENT_APPS);
    return Object.fromEntries(kept);
  };

  const writeUsage = (apps: Readonly<Record<string, AppUsage>>) =>
    fileSystem
      .makeDirectory(path.dirname(usagePath), { recursive: true })
      .pipe(
        Effect.andThen(fileSystem.writeFileString(usagePath, encodeUsage({ version: 1, apps }))),
        Effect.ignore,
      );

  yield* Effect.all([readUsage, DateTime.now]).pipe(
    Effect.flatMap(([apps, now]) => Ref.set(usage, prune(apps, DateTime.toEpochMillis(now)))),
  );

  const record = Effect.fn("ComputerUseAudit.record")(function* (input: ComputerUseAuditInput) {
    return yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const now = yield* DateTime.now;
        const at = DateTime.formatIso(now);
        const entry: AuditEntry = {
          at,
          tool: input.tool,
          outcome: input.outcome,
          ...(input.threadId === undefined ? {} : { threadId: input.threadId }),
          ...(input.app === undefined ? {} : { app: input.app }),
          ...(input.elementIndex === undefined ? {} : { elementIndex: input.elementIndex }),
          ...(input.errorCode === undefined ? {} : { errorCode: input.errorCode }),
        };
        yield* ensureDirectory;
        yield* rotateIfNeeded;
        yield* fileSystem
          .writeFileString(auditPath, `${encodeAudit(entry)}\n`, { flag: "a" })
          .pipe(Effect.ignore);

        if (input.usedApp !== undefined) {
          const current = yield* Ref.get(usage);
          const key = input.usedApp.bundleIdentifier || input.usedApp.path;
          const previous = current[key];
          const next = prune(
            {
              ...current,
              [key]: {
                name: input.usedApp.name,
                ...(input.usedApp.bundleIdentifier.length === 0
                  ? {}
                  : { bundleIdentifier: input.usedApp.bundleIdentifier }),
                path: input.usedApp.path,
                lastUsedAt: at,
                useCount: (previous?.useCount ?? 0) + 1,
              },
            },
            DateTime.toEpochMillis(now),
          );
          yield* Ref.set(usage, next);
          yield* writeUsage(next);
        }
      }),
    );
  });

  return ComputerUseAudit.of({
    record,
    recentApps: Ref.get(usage).pipe(
      Effect.map((apps) =>
        Object.values(apps)
          .sort((left, right) => Date.parse(right.lastUsedAt) - Date.parse(left.lastUsedAt))
          .map((entry) => ({
            name: entry.name,
            ...(entry.bundleIdentifier === undefined
              ? {}
              : { bundleIdentifier: entry.bundleIdentifier }),
            path: entry.path,
            lastUsedAt: entry.lastUsedAt,
            useCount: entry.useCount,
          })),
      ),
    ),
  });
});

export const layer = Layer.effect(ComputerUseAudit, make);
