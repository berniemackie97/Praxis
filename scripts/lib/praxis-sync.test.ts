// oxlint-disable effecttsgo/node-builtin-import -- runs the repository check as a plain child process.
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import {
  PRAXIS_ISOLATION_RULES,
  PRAXIS_SYNC_WORKFLOWS,
  checkPraxisSync,
  findBlacksmithRunners,
  rewriteWorkflowRunners,
} from "./praxis-sync.ts";

describe("workflow runner rewriting", () => {
  it("maps upstream Blacksmith runners to standard GitHub-hosted runners", () => {
    const input = [
      "  changes:",
      "    runs-on: blacksmith-2vcpu-ubuntu-2404",
      "  lint:",
      "    runs-on: blacksmith-8vcpu-ubuntu-2404",
      "  mobile_native:",
      "    runs-on: blacksmith-6vcpu-macos-27",
      "  win:",
      "    runs-on: blacksmith-8vcpu-windows-2025",
      "  ghostty:",
      "    runs-on: ubuntu-24.04",
    ].join("\n");

    const output = rewriteWorkflowRunners(input);
    expect(output).toBe(
      [
        "  changes:",
        "    runs-on: ubuntu-24.04",
        "  lint:",
        "    runs-on: ubuntu-24.04",
        "  mobile_native:",
        "    runs-on: macos-15",
        "  win:",
        "    runs-on: windows-2025",
        "  ghostty:",
        "    runs-on: ubuntu-24.04",
      ].join("\n"),
    );
    expect(findBlacksmithRunners(output)).toEqual([]);
  });
});

describe("checkPraxisSync", () => {
  const validFiles = (): Map<string, string> => {
    const files = new Map<string, string>();
    for (const rule of PRAXIS_ISOLATION_RULES) {
      const existing = files.get(rule.file) ?? "";
      if (rule.kind === "require" && typeof rule.pattern === "string") {
        files.set(rule.file, `${existing}\n${rule.pattern}`);
      } else if (!files.has(rule.file)) {
        files.set(rule.file, "");
      }
    }
    for (const workflow of PRAXIS_SYNC_WORKFLOWS) {
      files.set(workflow, "jobs:\n  lint:\n    runs-on: ubuntu-24.04\n");
    }
    return files;
  };

  it("passes when isolation guards and GitHub-hosted runners are intact", () => {
    const files = validFiles();
    expect(checkPraxisSync((file) => files.get(file))).toEqual([]);
  });

  it("flags leaked telemetry keys, missing ws capability gates, and Blacksmith runners", () => {
    const files = validFiles();
    files.set(
      "apps/server/src/telemetry/AnalyticsService.ts",
      'const key = "phc_leaked"; const host = "https://ingest.t3.codes";',
    );
    files.set("apps/server/src/ws.ts", "export const ws = {};");
    files.set(
      ".github/workflows/ci.yml",
      "jobs:\n  lint:\n    runs-on: blacksmith-8vcpu-ubuntu-2404\n",
    );

    const violations = checkPraxisSync((file) => files.get(file));
    expect(violations.map((v) => v.file)).toContain(
      "apps/server/src/telemetry/AnalyticsService.ts",
    );
    expect(violations.map((v) => v.file)).toContain("apps/server/src/ws.ts");
    expect(violations.map((v) => v.file)).toContain(".github/workflows/ci.yml");
  });
});

describe("the repository", () => {
  it("passes Praxis sync isolation, branding, and CI runner checks", () => {
    const check = NodeChildProcess.spawnSync(
      process.execPath,
      [NodePath.resolve(import.meta.dirname, "../praxis-sync.ts"), "--check"],
      { encoding: "utf8" },
    );
    expect(check.stderr, "run `vp run sync:fix`").toBe("");
    expect(check.status).toBe(0);
  });
});
