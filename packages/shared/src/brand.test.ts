import { describe, expect, it } from "vite-plus/test";

import {
  FORBIDDEN_UPSTREAM_BRAND_PATTERNS,
  PRAXIS_BRAND,
  PRAXIS_DEFAULT_SERVER_PORT,
  formatMobileAppName,
  formatProductDisplayName,
  resolveElectronProfileDirName,
  resolveMacSafeStorageServiceName,
} from "./brand.ts";

describe("PRAXIS_BRAND", () => {
  it("defines Praxis as the user-facing product identity and keeps internal pillar names distinct", () => {
    expect(PRAXIS_BRAND.productName).toBe("Praxis");
    expect(PRAXIS_BRAND.shortName).toBe("Praxis");
    expect(PRAXIS_BRAND.wordmark).toBe("Praxis");
    expect(PRAXIS_BRAND.pillars).toEqual({
      ui: "Techne",
      memory: "Logos",
      workforce: "Argos",
    });
    expect(PRAXIS_BRAND.clientLabels).toEqual({
      web: "Praxis Web",
      desktop: "Praxis Desktop",
      mobile: "Praxis Mobile",
    });
  });

  it("formats display names for stage labels and mobile variants", () => {
    expect(formatProductDisplayName({ stageLabel: "Dev" })).toBe("Praxis (Dev)");
    expect(formatProductDisplayName({ stageLabel: "Beta" })).toBe("Praxis (Beta)");
    expect(formatProductDisplayName({ stageLabel: "Nightly" })).toBe("Praxis (Nightly)");
    expect(formatProductDisplayName({ stageLabel: "Latest" })).toBe("Praxis");
    expect(formatProductDisplayName({ baseName: "Custom", stageLabel: "Dev" })).toBe(
      "Custom (Dev)",
    );

    expect(formatMobileAppName("production")).toBe("Praxis");
    expect(formatMobileAppName("development")).toBe("Praxis Dev");
    expect(formatMobileAppName("preview")).toBe("Praxis Preview");
  });

  it("never contains upstream T3 identity or service endpoints", () => {
    const serialized = JSON.stringify(PRAXIS_BRAND);
    for (const pattern of FORBIDDEN_UPSTREAM_BRAND_PATTERNS) {
      expect(serialized).not.toMatch(pattern);
    }
  });

  it("owns a distinct desktop bundle, profile, scheme and port namespace", () => {
    const { identifiers } = PRAXIS_BRAND;
    expect(identifiers.desktopAppId).toBe("dev.praxis.app");
    expect(identifiers.desktopDevAppId).toBe("dev.praxis.app.dev");
    expect(identifiers.urlScheme).toBe("praxis");
    expect(identifiers.urlSchemeDev).toBe("praxis-dev");
    expect(identifiers.userDataDirName).toBe(".praxis");
    expect(identifiers.devUserDataDirName).toBe(".praxis-dev");
    expect(resolveElectronProfileDirName(false)).toBe("praxis");
    expect(resolveElectronProfileDirName(true)).toBe("praxis-dev");
    expect(PRAXIS_DEFAULT_SERVER_PORT).toBe(4773);
    expect(PRAXIS_DEFAULT_SERVER_PORT).not.toBe(3773);
  });

  it("derives a safe-storage service from the Praxis runtime name, never an upstream one", () => {
    expect(resolveMacSafeStorageServiceName("Praxis (Beta)")).toBe("Praxis (Beta) Safe Storage");
    expect(resolveMacSafeStorageServiceName("Praxis (Dev)")).toBe("Praxis (Dev) Safe Storage");
    expect(resolveMacSafeStorageServiceName("Praxis (Beta)")).not.toBe(
      resolveMacSafeStorageServiceName("T3 Code (Beta)"),
    );
  });
});
