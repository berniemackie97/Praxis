import { describe, expect, it } from "vite-plus/test";

import {
  FORBIDDEN_UPSTREAM_BRAND_PATTERNS,
  PRAXIS_BRAND,
  formatMobileAppName,
  formatProductDisplayName,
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
});
