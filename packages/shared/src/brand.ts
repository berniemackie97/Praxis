/** Single source of truth for Praxis user-facing identity, distinct from internal pillar names. */
export type MobileAppVariant = "development" | "preview" | "production";

/** Where Praxis releases, issues and docs live. Nothing in the app may send users to upstream's. */
const REPOSITORY = "berniemackie97/Praxis";
const REPOSITORY_URL = `https://github.com/${REPOSITORY}`;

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
  repository: REPOSITORY,
  urls: {
    repository: REPOSITORY_URL,
    releases: `${REPOSITORY_URL}/releases`,
    download: `${REPOSITORY_URL}/releases`,
    issues: `${REPOSITORY_URL}/issues`,
    userDocs: `${REPOSITORY_URL}/blob/main/docs/user`,
    legal: `${REPOSITORY_URL}/blob/main/docs/praxis/legal.md`,
    installScript: `https://raw.githubusercontent.com/${REPOSITORY}/main/scripts/install.sh`,
    installPowerShell: `https://raw.githubusercontent.com/${REPOSITORY}/main/scripts/install.ps1`,
    // Non-routable RFC 6761 `.invalid` placeholder until there is a mobile release.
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
    /** The Praxis home directory (the `T3CODE_HOME` equivalent), never upstream's `~/.t3`. */
    userDataDirName: ".praxis",
    devUserDataDirName: ".praxis-dev",
    /** Electron's own Chromium profile directory under the OS application-data root. */
    electronProfileDirName: "praxis",
    electronDevProfileDirName: "praxis-dev",
    linuxDesktopEntryName: "dev.praxis.app.desktop",
    linuxDevDesktopEntryName: "dev.praxis.app.dev.desktop",
    /**
     * Keeps Praxis's default server port clear of upstream T3 Code's 3773, so the two
     * applications never contend for one port even before the availability scan runs.
     */
    serverPortOffset: 1000,
  },
  i18n: {
    appNameParam: "appName",
  },
} as const;

/**
 * For the plain-text "unofficial fork" notice only. TRADEMARK.md allows naming upstream there, and
 * nowhere else in the product.
 */
export const UPSTREAM_ATTRIBUTION = {
  productName: "T3 Code",
  owner: "T3 Tools, Inc.",
} as const;

/** Upstream T3 Code's default server port, kept here only to stay clear of it. */
const UPSTREAM_DEFAULT_SERVER_PORT = 3773;

/** The port Praxis starts from; the desktop scans upward when it is taken. */
export const PRAXIS_DEFAULT_SERVER_PORT =
  UPSTREAM_DEFAULT_SERVER_PORT + PRAXIS_BRAND.identifiers.serverPortOffset;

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

/** Electron's Chromium profile directory, separate from every upstream profile. */
export function resolveElectronProfileDirName(isDevelopment: boolean): string {
  return isDevelopment
    ? PRAXIS_BRAND.identifiers.electronDevProfileDirName
    : PRAXIS_BRAND.identifiers.electronProfileDirName;
}

/**
 * Electron's macOS safeStorage Keychain item is named after the runtime application name.
 * A Praxis-named runtime therefore owns a Praxis-only item instead of upstream's.
 */
export function resolveMacSafeStorageServiceName(runtimeName: string): string {
  return `${runtimeName} Safe Storage`;
}
