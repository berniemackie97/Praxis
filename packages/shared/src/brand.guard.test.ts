// oxlint-disable effecttsgo/node-builtin-import -- reads migrated user-facing files from the repository root.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { PRAXIS_BRAND } from "./brand.ts";

const REPO_ROOT = NodePath.resolve(import.meta.dirname, "../../..");

interface GuardedSurface {
  readonly path: string;
  readonly forbiddenPatterns: ReadonlyArray<RegExp>;
  readonly requiredSubstrings?: ReadonlyArray<string>;
}

const HARDCODED_T3_PRODUCT_NAME = /\bT3 Code\b/i;
const UPSTREAM_T3_URLS = /\b(?:t3\.codes|t3\.chat)\b/i;

/**
 * Ratchet of user-facing surfaces migrated to `@t3tools/shared/brand`.
 * Add each newly migrated surface here so upstream merges cannot silently
 * reintroduce hardcoded T3 branding.
 */
const GUARDED_USER_FACING_SURFACES: ReadonlyArray<GuardedSurface> = [
  {
    path: "apps/web/index.html",
    forbiddenPatterns: [HARDCODED_T3_PRODUCT_NAME, UPSTREAM_T3_URLS],
    requiredSubstrings: [`<title>${PRAXIS_BRAND.productName}</title>`],
  },
  {
    path: "apps/web/public/manifest.webmanifest",
    forbiddenPatterns: [HARDCODED_T3_PRODUCT_NAME, UPSTREAM_T3_URLS],
    requiredSubstrings: [`"name": "${PRAXIS_BRAND.productName}"`],
  },
  {
    path: "apps/web/src/branding.ts",
    forbiddenPatterns: [HARDCODED_T3_PRODUCT_NAME, UPSTREAM_T3_URLS],
    requiredSubstrings: ["@t3tools/shared/brand"],
  },
  {
    path: "apps/web/vite.config.ts",
    forbiddenPatterns: [HARDCODED_T3_PRODUCT_NAME],
    requiredSubstrings: ["@t3tools/shared/brand"],
  },
  {
    path: "apps/desktop/src/app/DesktopEnvironment.ts",
    forbiddenPatterns: [HARDCODED_T3_PRODUCT_NAME],
    requiredSubstrings: ["@t3tools/shared/brand"],
  },
  {
    path: "apps/desktop/src/window/DesktopApplicationMenu.ts",
    forbiddenPatterns: [HARDCODED_T3_PRODUCT_NAME],
    requiredSubstrings: ["@t3tools/shared/brand"],
  },
  {
    path: "apps/mobile/app.config.ts",
    forbiddenPatterns: [HARDCODED_T3_PRODUCT_NAME],
    requiredSubstrings: ["formatMobileAppName"],
  },
  {
    path: "apps/mobile/src/components/CompactBrandTitle.tsx",
    forbiddenPatterns: [HARDCODED_T3_PRODUCT_NAME],
    requiredSubstrings: ["@t3tools/shared/brand"],
  },
  {
    path: "apps/mobile/src/lib/authClientMetadata.ts",
    forbiddenPatterns: [HARDCODED_T3_PRODUCT_NAME],
    requiredSubstrings: ["@t3tools/shared/brand"],
  },
];

describe("user-facing brand guard", () => {
  it.each(GUARDED_USER_FACING_SURFACES)(
    "$path does not hardcode upstream T3 identity",
    (surface) => {
      const content = NodeFS.readFileSync(NodePath.join(REPO_ROOT, surface.path), "utf8");
      for (const pattern of surface.forbiddenPatterns) {
        expect(content, `${surface.path} matched forbidden pattern ${pattern}`).not.toMatch(
          pattern,
        );
      }
      for (const required of surface.requiredSubstrings ?? []) {
        expect(content, `${surface.path} is missing required brand wiring "${required}"`).toContain(
          required,
        );
      }
    },
  );
});
