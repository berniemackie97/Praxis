// @effect-diagnostics nodeBuiltinImport:off - Spawns the macOS `security` CLI for the same-user Keychain evidence check.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";

import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import {
  LogosSecretStoreError,
  makeKeychainLogosSecretStore,
  type LogosSecretStore,
} from "./LogosKnowledgeClient.ts";

/**
 * Manual evidence test (PRAXIS_KEYCHAIN_EVIDENCE=1): writes a disposable synthetic
 * credential, then reads it via a separate `security` process like a spawned terminal.
 * A silent read blocks non-synthetic use pending owner review. Never use real credentials.
 */
const enabled = process.env.PRAXIS_KEYCHAIN_EVIDENCE === "1";

const runSecurity = (args: ReadonlyArray<string>) =>
  Effect.callback<string, never>((resume) => {
    const child = NodeChildProcess.spawn("security", [...args], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.on("error", () => resume(Effect.succeed(`spawn-error:${stdout}`)));
    child.on("close", (code) => resume(Effect.succeed(`exit=${String(code)}:${stdout}`)));
  });

describe("Logos Keychain same-user access evidence", () => {
  it.effect.skipIf(!enabled)(
    "records whether a separate process can silently read the synthetic item",
    () =>
      Effect.gen(function* () {
        const store: LogosSecretStore = makeKeychainLogosSecretStore(
          "/tmp/praxis-keychain-evidence",
        );
        const synthetic = {
          grantId: "a0000001-0000-4000-8000-000000000000",
          renewalSecret: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
          certificate: "synthetic-evidence-only",
        };
        yield* store
          .set(synthetic)
          .pipe(
            Effect.catch((error: LogosSecretStoreError) =>
              Effect.die(`keychain write unavailable (integration disabled): ${error.detail}`),
            ),
          );
        const readBack = yield* store.get;
        expect(readBack?.renewalSecret).toBe(synthetic.renewalSecret);

        const evidenceAccount = `logos-knowledge:${NodeCrypto.createHash("sha256")
          .update("/tmp/praxis-keychain-evidence")
          .digest("hex")}`;
        const cliRead = yield* runSecurity([
          "find-generic-password",
          "-s",
          "dev.praxis.techne.logos-knowledge",
          "-a",
          evidenceAccount,
          "-w",
        ]);
        // Recorded evidence only: exit=0 means a same-user process read the item without
        // this process. The secret itself is never logged.
        yield* Effect.logInfo(`keychain-evidence security-cli: ${cliRead.split(":")[0]}`);
        yield* store.clear.pipe(Effect.ignore);
      }),
  );
});
