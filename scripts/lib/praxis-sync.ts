export interface PraxisSyncRule {
  readonly file: string;
  readonly kind: "require" | "forbid";
  readonly pattern: string | RegExp;
  readonly reason: string;
}

export interface PraxisSyncViolation {
  readonly file: string;
  readonly message: string;
}

export const PRAXIS_SYNC_WORKFLOWS = [
  ".github/workflows/ci.yml",
  ".github/workflows/windows-tests.yml",
] as const;

export const PRAXIS_ISOLATION_RULES: ReadonlyArray<PraxisSyncRule> = [
  {
    file: "apps/server/src/telemetry/AnalyticsService.ts",
    kind: "forbid",
    pattern: /phc_|ingest\.t3\.codes/,
    reason: "upstream telemetry key or ingest endpoint leaked back",
  },
  {
    file: "apps/server/src/telemetry/AnalyticsService.ts",
    kind: "require",
    pattern: "hasConfiguredEndpoint",
    reason: "opt-in telemetry guard missing",
  },
  {
    file: ".env.example",
    kind: "forbid",
    pattern: /^[A-Z0-9_]+=.*(pk_live_|t3\.codes)/m,
    reason: "live upstream credentials or hosts in .env.example",
  },
  {
    file: "apps/server/src/provider/ModelManifest.ts",
    kind: "require",
    pattern: "PRAXIS_DEV_ISOLATED",
    reason: "remote model manifest dev-isolation guard missing",
  },
  {
    file: "scripts/dev-runner.ts",
    kind: "require",
    pattern: "applyPraxisDevIsolation(",
    reason: "Praxis dev isolation wiring missing",
  },
  {
    file: "scripts/dev-runner.ts",
    kind: "require",
    pattern: "DEFAULT_PRAXIS_DEV_HOME",
    reason: "Praxis isolated dev data root missing",
  },
  {
    file: "scripts/lib/public-config.ts",
    kind: "require",
    pattern: "stripUpstreamServiceEnv",
    reason: "upstream service env stripping missing",
  },
  {
    file: "apps/desktop/src/app/DesktopUserData.ts",
    kind: "require",
    pattern: "userDataDir",
    reason: "isolated desktop user data directory override missing",
  },
  {
    file: "apps/desktop/src/app/DesktopAppIdentity.ts",
    kind: "require",
    pattern: "runtimeNameOverride",
    reason: "Praxis desktop runtime identity override missing",
  },
  {
    file: "apps/desktop/src/app/DesktopConfig.ts",
    kind: "require",
    pattern: "T3CODE_DESKTOP_RUNTIME_NAME",
    reason: "Praxis desktop runtime name config missing",
  },
  {
    file: "apps/desktop/scripts/electron-launcher.mjs",
    kind: "require",
    pattern: "T3CODE_SKIP_PROTOCOL_REGISTRATION",
    reason: "dev protocol registration guard missing",
  },
  {
    file: "apps/server/src/persistence/Migrations.ts",
    kind: "require",
    pattern: "ProjectionProjectsKind",
    reason: "Praxis project-kind migration missing",
  },
  {
    file: "packages/provider-acp/src/server/clientPolicy.ts",
    kind: "require",
    pattern: "isAcpNoAccessPolicy",
    reason: "ACP restricted workspace noAccess policy missing",
  },
  {
    file: "apps/server/src/orchestration-v2/RuntimePolicy.ts",
    kind: "require",
    pattern: '"noAccess"',
    reason: "restricted workspace noAccess runtime policy missing",
  },
  {
    file: "apps/server/src/ws.ts",
    kind: "require",
    pattern: "requireThreadCapability(",
    reason: "thread capability gate missing in ws.ts",
  },
  {
    file: "apps/server/src/ws.ts",
    kind: "require",
    pattern: "isKnowledgeAuthorizedSession",
    reason: "local-owner knowledge RPC boundary missing in ws.ts",
  },
];

const BLACKSMITH_RUNNER_LINE = /^(\s*runs-on:\s*)(blacksmith-\S+)(.*)$/gm;

function mapBlacksmithRunner(runner: string): string {
  if (runner.includes("ubuntu-2404")) return "ubuntu-24.04";
  if (runner.includes("ubuntu-2204")) return "ubuntu-22.04";
  if (runner.includes("ubuntu")) return "ubuntu-latest";
  if (runner.includes("macos")) return "macos-15";
  if (runner.includes("windows-2025")) return "windows-2025";
  if (runner.includes("windows")) return "windows-latest";
  return runner;
}

export function rewriteWorkflowRunners(source: string): string {
  return source.replace(
    BLACKSMITH_RUNNER_LINE,
    (_line, prefix: string, runner: string, suffix: string) =>
      `${prefix}${mapBlacksmithRunner(runner)}${suffix}`,
  );
}

export function findBlacksmithRunners(source: string): ReadonlyArray<string> {
  const found: Array<string> = [];
  for (const match of source.matchAll(BLACKSMITH_RUNNER_LINE)) {
    const runner = match[2];
    if (runner) found.push(runner);
  }
  return found;
}

export function hasConflictMarkers(source: string): boolean {
  return /^(<{7}|>{7}) /m.test(source);
}

export function checkPraxisSync(
  read: (path: string) => string | undefined,
): ReadonlyArray<PraxisSyncViolation> {
  const violations: Array<PraxisSyncViolation> = [];
  const cache = new Map<string, string | undefined>();
  const get = (path: string) => {
    if (!cache.has(path)) cache.set(path, read(path));
    return cache.get(path);
  };

  for (const rule of PRAXIS_ISOLATION_RULES) {
    const content = get(rule.file);
    if (content === undefined) {
      violations.push({ file: rule.file, message: `missing file (${rule.reason})` });
      continue;
    }
    const matched =
      typeof rule.pattern === "string"
        ? content.includes(rule.pattern)
        : rule.pattern.test(content);
    if (rule.kind === "require" && !matched) {
      violations.push({
        file: rule.file,
        message: `missing ${String(rule.pattern)}: ${rule.reason}`,
      });
    }
    if (rule.kind === "forbid" && matched) {
      violations.push({
        file: rule.file,
        message: `regressed ${String(rule.pattern)}: ${rule.reason}`,
      });
    }
  }

  for (const workflow of PRAXIS_SYNC_WORKFLOWS) {
    const content = get(workflow);
    if (content === undefined) continue;
    const runners = [...new Set(findBlacksmithRunners(content))];
    if (runners.length > 0) {
      violations.push({
        file: workflow,
        message: `uses unavailable Blacksmith runners: ${runners.join(", ")} (run \`vp run sync:fix\`)`,
      });
    }
  }

  for (const [file, content] of cache) {
    if (content !== undefined && hasConflictMarkers(content)) {
      violations.push({ file, message: "contains unresolved Git conflict markers" });
    }
  }

  return violations;
}
