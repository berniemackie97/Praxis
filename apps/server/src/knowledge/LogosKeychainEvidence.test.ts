// oxlint-disable effecttsgo/node-builtin-import -- PTY child-process boundary with its own kill timer.
// oxlint-disable effecttsgo/global-timers-in-effect -- PTY child-process boundary with its own kill timer.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Pty from "node-pty";

import {
  LogosSecretStoreError,
  makeKeychainLogosSecretStore,
  type LogosSecretStore,
} from "./LogosKnowledgeClient.ts";

/**
 * Manual evidence test (PRAXIS_KEYCHAIN_EVIDENCE=1, macOS only): writes a disposable
 * synthetic credential through the client's Keychain store, then reads it from a fresh
 * PTY process — the same boundary a Techne-spawned terminal gets. A silent read blocks
 * non-synthetic use pending owner review. Never use real credentials.
 */
const enabled =
  process.env.PRAXIS_KEYCHAIN_EVIDENCE === "1" && HostProcess.Platform.defaultValue() === "darwin";

const KEYCHAIN_SERVICE = "dev.praxis.techne.logos-knowledge";

const readViaTerminal = (account: string, syntheticSecret: string) =>
  Effect.callback<string, never>((resume) => {
    const terminal = Pty.spawn(
      "/bin/zsh",
      ["-lc", `security find-generic-password -s ${KEYCHAIN_SERVICE} -a ${account} -w`],
      {
        cols: 120,
        rows: 24,
        cwd: NodeOS.tmpdir(),
        env: { ...process.env, TERM: "xterm-256color" },
      },
    );
    let output = "";
    const timer = setTimeout(() => {
      terminal.kill("SIGKILL");
      resume(Effect.succeed("timeout"));
    }, 20_000);
    terminal.onData((data) => {
      output += data;
      if (output.includes(syntheticSecret)) {
        clearTimeout(timer);
        terminal.kill("SIGKILL");
        resume(Effect.succeed("silent-read"));
      }
    });
    terminal.onExit(({ exitCode }) => {
      clearTimeout(timer);
      resume(Effect.succeed(exitCode === 0 ? "read-without-secret-in-output" : "denied"));
    });
  });

describe("Logos Keychain same-user access evidence", () => {
  it.effect.skipIf(!enabled)(
    "records whether a Techne-terminal process can silently read the synthetic item",
    () =>
      Effect.gen(function* () {
        // Unique disposable fixture identity per run: unique state dir => unique account.
        const stateDir = NodeFS.mkdtempSync(
          NodePath.join(NodeOS.tmpdir(), "praxis-keychain-evidence-"),
        );
        const account = `logos-knowledge:${NodeCrypto.createHash("sha256").update(stateDir).digest("hex")}`;
        const synthetic = {
          grantId: NodeCrypto.randomUUID(),
          renewalSecret: NodeCrypto.randomBytes(32).toString("base64url"),
          certificate: "synthetic-evidence-only",
        };
        const store: LogosSecretStore = makeKeychainLogosSecretStore(stateDir);
        let outcome = "not-run";
        let cleanupStatus = "not-run";
        const run = Effect.gen(function* () {
          yield* store
            .set(synthetic)
            .pipe(
              Effect.catch((error: LogosSecretStoreError) =>
                Effect.die(`keychain write unavailable (integration disabled): ${error.detail}`),
              ),
            );
          const readBack = yield* store.get;
          expect(readBack?.renewalSecret).toBe(synthetic.renewalSecret);

          outcome = yield* readViaTerminal(account, synthetic.renewalSecret);
        });
        const cleanup = Effect.gen(function* () {
          const cleared = yield* store.clear.pipe(Effect.exit);
          cleanupStatus = cleared._tag === "Success" ? "cleared" : "clear-failed";
          yield* Effect.sync(() => NodeFS.rmSync(stateDir, { recursive: true, force: true }));
          // Evidence artifact: outcome class only, never credential material.
          yield* Effect.sync(() =>
            NodeFS.writeFileSync(
              NodePath.join(NodeOS.tmpdir(), "praxis-keychain-evidence-result.txt"),
              `terminal-read: ${outcome}\ncleanup: ${cleanupStatus}\n`,
            ),
          );
        });
        yield* run.pipe(Effect.ensuring(cleanup));
      }),
  );
});
