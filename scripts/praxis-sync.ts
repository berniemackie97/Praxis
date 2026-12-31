#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- A one-shot repository maintenance tool; synchronous Node APIs keep it small.
// Automates Praxis post-upstream-sync normalization and guard checks.
// Usage:
//   node scripts/praxis-sync.ts --check     Verify Praxis isolation, branding, and CI runners.
//   node scripts/praxis-sync.ts [--icons]   Rewrite CI runners, rebrand, regen mobile theme, and check.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  PRAXIS_SYNC_WORKFLOWS,
  checkPraxisSync,
  rewriteWorkflowRunners,
} from "./lib/praxis-sync.ts";

const root = NodePath.resolve(import.meta.dirname, "..");
const checkOnly = process.argv.includes("--check");
const includeIcons = process.argv.includes("--icons");

const readIfPresent = (relativePath: string): string | undefined => {
  const absolutePath = NodePath.join(root, relativePath);
  if (!NodeFS.existsSync(absolutePath)) return undefined;
  return NodeFS.readFileSync(absolutePath, "utf8");
};

const run = (command: string, args: ReadonlyArray<string>, cwd = root) =>
  NodeChildProcess.execFileSync(command, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 1 << 28,
    stdio: "inherit",
  });

function runChecks(): boolean {
  const violations = checkPraxisSync(readIfPresent);
  for (const violation of violations) {
    console.error(`${violation.file}: ${violation.message}`);
  }

  const rebrand = NodeChildProcess.spawnSync(
    process.execPath,
    [NodePath.join(root, "scripts/rebrand.ts"), "--check"],
    { cwd: root, encoding: "utf8" },
  );
  if (rebrand.status !== 0) {
    const output = `${rebrand.stdout ?? ""}${rebrand.stderr ?? ""}`.trim();
    if (output) console.error(output);
    console.error("rebrand check failed (run `vp run sync:fix` or `vp run rebrand`).");
  }

  return violations.length === 0 && rebrand.status === 0;
}

function compileMacOsAssetCatalogs(): void {
  const probe = NodeChildProcess.spawnSync("xcrun", ["--find", "actool"], { encoding: "utf8" });
  if (probe.status !== 0) {
    console.warn("Skipping Assets.car rebuild: xcrun actool not found.");
    return;
  }
  for (const channel of ["nightly", "prod"]) {
    run("xcrun", [
      "actool",
      `assets/${channel}/app-icon.icon`,
      "--compile",
      `assets/${channel}`,
      "--app-icon",
      "app-icon",
      "--output-partial-info-plist",
      "/dev/null",
      "--target-device",
      "mac",
      "--platform",
      "macosx",
      "--minimum-deployment-target",
      "26.0",
    ]);
    NodeFS.rmSync(NodePath.join(root, `assets/${channel}/app-icon.icns`), { force: true });
  }
}

if (checkOnly) {
  if (!runChecks()) process.exitCode = 1;
} else {
  let rewrittenWorkflows = 0;
  for (const workflow of PRAXIS_SYNC_WORKFLOWS) {
    const before = readIfPresent(workflow);
    if (before === undefined) continue;
    const after = rewriteWorkflowRunners(before);
    if (after !== before) {
      NodeFS.writeFileSync(NodePath.join(root, workflow), after);
      rewrittenWorkflows++;
    }
  }

  run(process.execPath, [NodePath.join(root, "scripts/rebrand.ts")]);
  run("vp", ["run", "--filter", "@t3tools/mobile", "generate"]);

  if (includeIcons) {
    run("vp", ["run", "icons:render"]);
    compileMacOsAssetCatalogs();
  }

  if (!runChecks()) {
    process.exitCode = 1;
  } else {
    console.log(
      `Praxis sync fix complete (${rewrittenWorkflows} workflow${rewrittenWorkflows === 1 ? "" : "s"} updated).`,
    );
  }
}
