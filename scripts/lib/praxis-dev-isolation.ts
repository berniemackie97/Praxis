// oxlint-disable effecttsgo/node-builtin-import -- Dev/build isolation runs synchronously before an Effect runtime exists.
import * as NodePath from "node:path";

import { PRAXIS_BRAND } from "@t3tools/shared/brand";
import {
  PraxisIsolationError,
  assertNoViolations,
  checkDesktopIdentity,
  checkIsolatedPath,
  checkIsolatedUserDataDirectory,
  type IsolationContext,
  type IsolationViolation,
} from "@t3tools/shared/praxisIsolation";

const UPSTREAM_T3_HOST_SUFFIX = "t3.codes";
const UPSTREAM_TELEMETRY_KEYS = new Set(["phc_XOWci4oZP4VvLiEyrFqkFjP4CZn55mjYYBMREK5Wd6m"]);
const UPSTREAM_CLERK_PUBLISHABLE_KEYS = new Set(["pk_live_Y2xlcmsudDMuY29kZXMk"]);
const UPSTREAM_CLERK_OAUTH_CLIENT_IDS = new Set(["hzxSgY2cH10sDU2r"]);

const URL_ENV_KEYS = [
  "T3CODE_RELAY_URL",
  "VITE_T3CODE_RELAY_URL",
  "T3CODE_HOSTED_APP_URL",
  "T3CODE_TELEMETRY_HOST",
  "T3CODE_OTLP_TRACES_URL",
  "T3CODE_OTLP_METRICS_URL",
  "T3CODE_OTLP_LOGS_URL",
  "T3CODE_MOBILE_OTLP_TRACES_URL",
  "EXPO_PUBLIC_OTLP_TRACES_URL",
  "T3CODE_RELAY_CLIENT_OTLP_TRACES_URL",
  "VITE_RELAY_OTLP_TRACES_URL",
] as const;

const CLERK_PUBLISHABLE_KEY_ENV_KEYS = [
  "T3CODE_CLERK_PUBLISHABLE_KEY",
  "VITE_CLERK_PUBLISHABLE_KEY",
  "EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY",
] as const;

const CLERK_OAUTH_CLIENT_ID_ENV_KEYS = [
  "T3CODE_CLERK_CLI_OAUTH_CLIENT_ID",
  "VITE_CLERK_CLI_OAUTH_CLIENT_ID",
] as const;

const CLERK_JWT_TEMPLATE_ENV_KEYS = [
  "T3CODE_CLERK_JWT_TEMPLATE",
  "VITE_CLERK_JWT_TEMPLATE",
  "EXPO_PUBLIC_CLERK_JWT_TEMPLATE",
] as const;

export function isUpstreamT3Url(value: string | undefined): boolean {
  const trimmed = value?.trim();
  if (!trimmed) {
    return false;
  }
  try {
    const url = new URL(trimmed);
    const hostname = url.hostname.toLowerCase();
    if (hostname === UPSTREAM_T3_HOST_SUFFIX || hostname.endsWith(`.${UPSTREAM_T3_HOST_SUFFIX}`)) {
      return true;
    }
    // Release, update-feed and model-manifest locations of the upstream repository.
    const isGitHubHost = hostname === "github.com" || hostname === "raw.githubusercontent.com";
    return isGitHubHost && url.pathname.toLowerCase().startsWith("/pingdotgg/");
  } catch {
    return false;
  }
}

export function isUpstreamClerkPublishableKey(value: string | undefined): boolean {
  const trimmed = value?.trim();
  if (!trimmed) {
    return false;
  }
  if (UPSTREAM_CLERK_PUBLISHABLE_KEYS.has(trimmed)) {
    return true;
  }
  const encoded = trimmed.replace(/^pk_(?:live|test)_/, "");
  if (encoded === trimmed || encoded.length === 0) {
    return false;
  }
  try {
    const decoded = Buffer.from(encoded, "base64")
      .toString("utf8")
      .replace(/\$$/, "")
      .toLowerCase();
    return decoded === UPSTREAM_T3_HOST_SUFFIX || decoded.endsWith(`.${UPSTREAM_T3_HOST_SUFFIX}`);
  } catch {
    return false;
  }
}

export function sanitizeDevSlug(value: string): string {
  const slug = value.toLowerCase().replaceAll(/[^a-z0-9]+/g, "");
  return slug.length > 0 ? slug : "local";
}

export interface DevIsolationInput {
  readonly devHome: string;
  readonly repoName: string;
  readonly repoRoot: string;
  readonly context: IsolationContext;
}

export { PraxisIsolationError };

export type EnvRecord = Readonly<Record<string, string | undefined>>;

export function stripUpstreamServiceEnv(env: EnvRecord): Record<string, string | undefined> {
  const output: Record<string, string | undefined> = { ...env };

  for (const key of URL_ENV_KEYS) {
    if (isUpstreamT3Url(output[key])) {
      delete output[key];
    }
  }

  let strippedUpstreamClerk = false;
  for (const key of CLERK_PUBLISHABLE_KEY_ENV_KEYS) {
    if (isUpstreamClerkPublishableKey(output[key])) {
      delete output[key];
      strippedUpstreamClerk = true;
    }
  }
  for (const key of CLERK_OAUTH_CLIENT_ID_ENV_KEYS) {
    if (output[key] && UPSTREAM_CLERK_OAUTH_CLIENT_IDS.has(output[key].trim())) {
      delete output[key];
      strippedUpstreamClerk = true;
    }
  }
  if (strippedUpstreamClerk) {
    for (const key of CLERK_JWT_TEMPLATE_ENV_KEYS) {
      if (output[key]?.trim() === "t3-relay") {
        delete output[key];
      }
    }
  }

  if (
    output.T3CODE_TELEMETRY_KEY &&
    UPSTREAM_TELEMETRY_KEYS.has(output.T3CODE_TELEMETRY_KEY.trim())
  ) {
    delete output.T3CODE_TELEMETRY_KEY;
  }

  return output;
}

export function applyPraxisDevIsolation(
  env: EnvRecord,
  input: DevIsolationInput,
): Record<string, string | undefined> {
  const output = stripUpstreamServiceEnv(env);
  const violations: Array<IsolationViolation> = [];

  violations.push(...checkIsolatedPath(input.devHome, input.context, { subject: "T3CODE_HOME" }));

  // The environment that wins here is the final merge of the host, .env.local and .env, so an
  // inherited or file-provided value is judged exactly like an explicit one.
  const configuredUserData = output.T3CODE_DESKTOP_USER_DATA_DIR?.trim();
  if (configuredUserData && !NodePath.isAbsolute(configuredUserData)) {
    violations.push({
      subject: "T3CODE_DESKTOP_USER_DATA_DIR",
      detail: `${configuredUserData} must be an absolute path`,
    });
  }
  const userDataDir = configuredUserData || NodePath.join(input.devHome, "electron-user-data");
  const allowedRoots = [input.devHome, NodePath.join(input.repoRoot, ".praxis-dev")];
  violations.push(...checkIsolatedUserDataDirectory(userDataDir, input.context, allowedRoots));

  const runtimeName = output.T3CODE_DESKTOP_RUNTIME_NAME?.trim() || "Praxis Techne Dev";
  const appUserModelId =
    output.T3CODE_DESKTOP_APP_USER_MODEL_ID?.trim() ||
    `${PRAXIS_BRAND.identifiers.desktopDevAppId}.${sanitizeDevSlug(input.repoName)}`;
  violations.push(...checkDesktopIdentity({ runtimeName, appUserModelId }, input.context.platform));

  assertNoViolations(violations);

  // Telemetry stays off unless the owner supplied both a non-upstream endpoint and a key
  // (upstream values were stripped above) and explicitly enabled it.
  const explicitOptIn =
    output.T3CODE_TELEMETRY_ENABLED === "true" &&
    Boolean(output.T3CODE_TELEMETRY_HOST?.trim()) &&
    Boolean(output.T3CODE_TELEMETRY_KEY?.trim());
  output.T3CODE_TELEMETRY_ENABLED = explicitOptIn ? "true" : "false";

  output.PRAXIS_DEV_ISOLATED = "1";
  output.T3CODE_DISABLE_AUTO_UPDATE = "1";
  output.T3CODE_DISABLE_REMOTE_MODEL_MANIFEST = "1";
  output.T3CODE_SKIP_PROTOCOL_REGISTRATION = "1";
  // Upstream enables linked environments unless a managed policy denies them. The dev runtime
  // keeps Praxis's off default through this policy; an explicit developer path still wins.
  output.T3CODE_DEV_MANAGED_POLICY_PATH ??= NodePath.join(
    input.repoRoot,
    "scripts",
    "praxis-dev-managed-policy.json",
  );
  output.T3CODE_DESKTOP_USER_DATA_DIR = userDataDir;
  output.T3CODE_DESKTOP_APP_USER_MODEL_ID = appUserModelId;
  output.T3CODE_DESKTOP_RUNTIME_NAME = runtimeName;

  return output;
}
