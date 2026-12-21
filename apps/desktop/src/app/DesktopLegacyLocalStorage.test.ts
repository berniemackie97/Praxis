import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as DesktopEnvironment from "./DesktopEnvironment.ts";
import * as DesktopLegacyLocalStorage from "./DesktopLegacyLocalStorage.ts";

it.effect("never imports Local Storage from upstream V1 T3 Code profiles", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const appDataDirectory = yield* fs.makeTempDirectoryScoped({ prefix: "praxis-legacy-ls-" });
    const userDataPath = path.join(appDataDirectory, "praxis");
    yield* fs.makeDirectory(userDataPath, { recursive: true });

    for (const profileName of ["T3 Code (Alpha)", "t3code"]) {
      const leveldbDir = path.join(appDataDirectory, profileName, "Local Storage", "leveldb");
      yield* fs.makeDirectory(leveldbDir, { recursive: true });
      yield* fs.writeFileString(path.join(leveldbDir, "000001.log"), "upstream-storage-data");
    }

    const service = yield* DesktopLegacyLocalStorage.DesktopLegacyLocalStorage.pipe(
      Effect.provide(
        DesktopLegacyLocalStorage.layer.pipe(
          Layer.provide(
            Layer.succeed(DesktopEnvironment.DesktopEnvironment, {
              isDevelopment: false,
              appDataDirectory,
            } as unknown as DesktopEnvironment.DesktopEnvironment["Service"]),
          ),
        ),
      ),
    );

    yield* service.load(userDataPath);
    assert.isTrue(Option.isNone(yield* service.take));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
