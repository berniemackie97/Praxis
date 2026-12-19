/** Single source of truth for Praxis user-facing identity, distinct from internal pillar names. */
export type MobileAppVariant = "development" | "preview" | "production";

export const PRAXIS_BRAND = {
  productName: "Praxis",
  shortName: "Praxis",
  wordmark: "Praxis",
  clientLabels: {
    web: "Praxis Web",
    desktop: "Praxis Desktop",
    mobile: "Praxis Mobile",
  },
  pillars: {
    ui: "Techne",
    memory: "Logos",
    workforce: "Argos",
  },
  urls: {
    // Non-routable RFC 6761 `.invalid` placeholders until self-hosted endpoints are configured.
    download: "https://praxis.invalid/download",
    mobile: "https://praxis.invalid/mobile",
  },
  identifiers: {
    desktopAppId: "dev.praxis.app",
    desktopDevAppId: "dev.praxis.app.dev",
    iosBundleId: "dev.praxis.mobile",
    androidPackage: "dev.praxis.mobile",
    urlScheme: "praxis",
    urlSchemeDev: "praxis-dev",
    urlSchemePreview: "praxis-preview",
    userDataDirName: ".praxis",
    devUserDataDirName: ".praxis-dev",
  },
  i18n: {
    appNameParam: "appName",
  },
} as const;

export const FORBIDDEN_UPSTREAM_BRAND_PATTERNS = [
  /\bT3 Code\b/i,
  /\bt3\.codes\b/i,
  /\bt3\.chat\b/i,
  /\bcom\.t3tools\b/i,
  /\bpingdotgg\b/i,
  /\bphc_[A-Za-z0-9]+/,
  /\bpk_live_[A-Za-z0-9]+/,
] as const;

export function formatProductDisplayName(input: {
  readonly baseName?: string;
  readonly stageLabel: string;
}): string {
  const baseName = input.baseName ?? PRAXIS_BRAND.productName;
  if (input.stageLabel.trim().toLowerCase() === "latest") {
    return baseName;
  }
  return `${baseName} (${input.stageLabel})`;
}

export function formatMobileAppName(variant: MobileAppVariant): string {
  switch (variant) {
    case "development":
      return `${PRAXIS_BRAND.productName} Dev`;
    case "preview":
      return `${PRAXIS_BRAND.productName} Preview`;
    case "production":
      return PRAXIS_BRAND.productName;
  }
}
