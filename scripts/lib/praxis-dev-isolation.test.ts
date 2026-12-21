import { describe, expect, it } from "vite-plus/test";

import {
  PraxisIsolationError,
  applyPraxisDevIsolation,
  isUpstreamClerkPublishableKey,
  isUpstreamT3Url,
  type DevIsolationInput,
} from "./praxis-dev-isolation.ts";
import type { IsolationContext, IsolationFsOps } from "@t3tools/shared/praxisIsolation";

const missingFs: IsolationFsOps = {
  realpath: (path) => {
    const error = new Error(`ENOENT ${path}`) as NodeJS.ErrnoException;
    error.code = "ENOENT";
    throw error;
  },
  lstat: (path) => {
    const error = new Error(`ENOENT ${path}`) as NodeJS.ErrnoException;
    error.code = "ENOENT";
    throw error;
  },
  readlink: (path) => path,
};

const context: IsolationContext = {
  homeDirectory: "/home/dev",
  platform: "darwin",
  fs: missingFs,
};

const input: DevIsolationInput = {
  devHome: "/tmp/praxis-dev",
  repoName: "Techne",
  repoRoot: "/work/Techne",
  context,
};

describe("praxis-dev-isolation", () => {
  it("detects upstream t3.codes URLs and Clerk keys without blocking self-hosted endpoints", () => {
    expect(isUpstreamT3Url("https://relay.t3.codes")).toBe(true);
    expect(isUpstreamT3Url("https://ingest.t3.codes")).toBe(true);
    expect(isUpstreamT3Url("https://nightly.app.t3.codes")).toBe(true);
    expect(isUpstreamT3Url("https://t3.codes")).toBe(true);
    expect(isUpstreamT3Url("https://github.com/pingdotgg/t3code/releases")).toBe(true);
    expect(isUpstreamT3Url("https://raw.githubusercontent.com/pingdotgg/t3code/main/x")).toBe(true);
    expect(isUpstreamT3Url("https://relay.example.test")).toBe(false);
    expect(isUpstreamT3Url("http://127.0.0.1:8787")).toBe(false);
    expect(isUpstreamT3Url("https://github.com/example/other")).toBe(false);

    expect(isUpstreamClerkPublishableKey("pk_live_Y2xlcmsudDMuY29kZXMk")).toBe(true);
    expect(isUpstreamClerkPublishableKey("pk_test_ZXhhbXBsZS5jbGVyay5hY2NvdW50cy5kZXYk")).toBe(
      false,
    );
  });

  it("strips upstream T3 endpoints/credentials and sets isolated desktop defaults", () => {
    const isolated = applyPraxisDevIsolation(
      {
        T3CODE_RELAY_URL: "https://relay.t3.codes",
        VITE_T3CODE_RELAY_URL: "https://relay.t3.codes",
        T3CODE_HOSTED_APP_URL: "https://app.t3.codes",
        T3CODE_CLERK_PUBLISHABLE_KEY: "pk_live_Y2xlcmsudDMuY29kZXMk",
        VITE_CLERK_PUBLISHABLE_KEY: "pk_live_Y2xlcmsudDMuY29kZXMk",
        T3CODE_CLERK_JWT_TEMPLATE: "t3-relay",
        T3CODE_CLERK_CLI_OAUTH_CLIENT_ID: "hzxSgY2cH10sDU2r",
        T3CODE_TELEMETRY_HOST: "https://ingest.t3.codes",
        T3CODE_TELEMETRY_KEY: "phc_XOWci4oZP4VvLiEyrFqkFjP4CZn55mjYYBMREK5Wd6m",
        T3CODE_TELEMETRY_ENABLED: "true",
      },
      input,
    );

    expect(isolated.T3CODE_RELAY_URL).toBeUndefined();
    expect(isolated.VITE_T3CODE_RELAY_URL).toBeUndefined();
    expect(isolated.T3CODE_HOSTED_APP_URL).toBeUndefined();
    expect(isolated.T3CODE_CLERK_PUBLISHABLE_KEY).toBeUndefined();
    expect(isolated.VITE_CLERK_PUBLISHABLE_KEY).toBeUndefined();
    expect(isolated.T3CODE_CLERK_JWT_TEMPLATE).toBeUndefined();
    expect(isolated.T3CODE_CLERK_CLI_OAUTH_CLIENT_ID).toBeUndefined();
    expect(isolated.T3CODE_TELEMETRY_HOST).toBeUndefined();
    expect(isolated.T3CODE_TELEMETRY_KEY).toBeUndefined();
    expect(isolated.T3CODE_TELEMETRY_ENABLED).toBe("false");
    expect(isolated.T3CODE_DISABLE_AUTO_UPDATE).toBe("1");
    expect(isolated.T3CODE_DISABLE_REMOTE_MODEL_MANIFEST).toBe("1");
    expect(isolated.T3CODE_SKIP_PROTOCOL_REGISTRATION).toBe("1");
    expect(isolated.PRAXIS_DEV_ISOLATED).toBe("1");
    expect(isolated.T3CODE_DESKTOP_USER_DATA_DIR).toBe("/tmp/praxis-dev/electron-user-data");
    expect(isolated.T3CODE_DESKTOP_APP_USER_MODEL_ID).toBe("dev.praxis.app.dev.techne");
    expect(isolated.T3CODE_DESKTOP_RUNTIME_NAME).toBe("Praxis Techne Dev");
    expect(isolated.T3CODE_DEV_MANAGED_POLICY_PATH).toBe(
      "/work/Techne/scripts/praxis-dev-managed-policy.json",
    );
  });

  it("preserves explicit non-upstream self-hosted overrides", () => {
    const isolated = applyPraxisDevIsolation(
      {
        T3CODE_RELAY_URL: "https://relay.selfhosted.test",
        T3CODE_TELEMETRY_HOST: "http://127.0.0.1:9000",
        T3CODE_TELEMETRY_KEY: "local_key",
        T3CODE_TELEMETRY_ENABLED: "true",
      },
      input,
    );

    expect(isolated.T3CODE_RELAY_URL).toBe("https://relay.selfhosted.test");
    expect(isolated.T3CODE_TELEMETRY_HOST).toBe("http://127.0.0.1:9000");
    expect(isolated.T3CODE_TELEMETRY_KEY).toBe("local_key");
    expect(isolated.T3CODE_TELEMETRY_ENABLED).toBe("true");
  });

  it("keeps telemetry off when only the enable flag is inherited without an endpoint and key", () => {
    const isolated = applyPraxisDevIsolation({ T3CODE_TELEMETRY_ENABLED: "true" }, input);
    expect(isolated.T3CODE_TELEMETRY_ENABLED).toBe("false");
  });

  it("rejects a dev home that overlaps the installed upstream home, including case variants", () => {
    expect(() => applyPraxisDevIsolation({}, { ...input, devHome: "/home/dev/.t3" })).toThrowError(
      PraxisIsolationError,
    );
    expect(() =>
      applyPraxisDevIsolation({}, { ...input, devHome: "/HOME/DEV/.T3/userdata" }),
    ).toThrowError(PraxisIsolationError);
  });

  it("rejects inherited desktop identity and user-data overrides that collide with upstream", () => {
    expect(() =>
      applyPraxisDevIsolation(
        { T3CODE_DESKTOP_USER_DATA_DIR: "/home/dev/Library/Application Support/T3 Code" },
        input,
      ),
    ).toThrowError(PraxisIsolationError);
    expect(() =>
      applyPraxisDevIsolation({ T3CODE_DESKTOP_USER_DATA_DIR: "relative/path" }, input),
    ).toThrowError(PraxisIsolationError);
    expect(() =>
      applyPraxisDevIsolation({ T3CODE_DESKTOP_RUNTIME_NAME: "T3 Code" }, input),
    ).toThrowError(PraxisIsolationError);
    expect(() =>
      applyPraxisDevIsolation({ T3CODE_DESKTOP_RUNTIME_NAME: "t3code" }, input),
    ).toThrowError(PraxisIsolationError);
    expect(() =>
      applyPraxisDevIsolation({ T3CODE_DESKTOP_APP_USER_MODEL_ID: "com.t3tools.t3code" }, input),
    ).toThrowError(PraxisIsolationError);
  });

  it("accepts an inherited desktop user-data directory inside the isolated roots", () => {
    const isolated = applyPraxisDevIsolation(
      { T3CODE_DESKTOP_USER_DATA_DIR: "/tmp/praxis-dev/my-electron" },
      input,
    );
    expect(isolated.T3CODE_DESKTOP_USER_DATA_DIR).toBe("/tmp/praxis-dev/my-electron");
  });
});
