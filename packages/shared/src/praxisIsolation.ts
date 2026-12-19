// oxlint-disable effecttsgo/node-builtin-import -- Isolation guards run synchronously before any Effect runtime exists.
/**
 * Guards that keep a Praxis development run out of the installed upstream T3 Code application's
 * data, credential and runtime namespaces. Every check compares canonical paths (symlinks
 * resolved through the deepest existing ancestor, case folded where the platform is
 * case-insensitive) and rejects an unsafe configuration instead of redirecting it.
 */
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

export interface IsolationFsOps {
  readonly realpath: (path: string) => string;
  readonly lstat: (path: string) => { readonly isSymbolicLink: () => boolean };
  readonly readlink: (path: string) => string;
}

const nodeIsolationFsOps: IsolationFsOps = {
  realpath: (path) => NodeFS.realpathSync.native(path),
  lstat: (path) => NodeFS.lstatSync(path),
  readlink: (path) => NodeFS.readlinkSync(path),
};

export interface IsolationContext {
  readonly homeDirectory: string;
  readonly platform: NodeJS.Platform;
  /** The OS application-data root. Derived from the platform when omitted. */
  readonly appDataDirectory?: string | undefined;
  readonly fs?: IsolationFsOps | undefined;
}

export interface IsolationViolation {
  readonly subject: string;
  readonly detail: string;
}

// oxlint-disable-next-line effecttsgo/extends-native-error -- Isolation guards run before any Effect runtime exists; this is a synchronous throw sentinel.
export class PraxisIsolationError extends Error {
  readonly _tag = "PraxisIsolationError";
  readonly violations: ReadonlyArray<IsolationViolation>;
  constructor(violations: ReadonlyArray<IsolationViolation>) {
    super(
      `Unsafe Praxis development isolation configuration: ${violations
        .map((violation) => `${violation.subject}: ${violation.detail}`)
        .join("; ")}`,
    );
    this.name = "PraxisIsolationError";
    this.violations = violations;
  }
}

const MAX_SYMLINK_DEPTH = 40;

/** The application-data directory names the installed upstream app has used for its Electron profile. */
const UPSTREAM_USER_DATA_DIRECTORY_NAMES = [
  "t3code",
  "t3code-v2",
  "t3code-dev",
  "T3 Code",
  "T3 Code (Alpha)",
  "T3 Code (Beta)",
  "T3 Code (Dev)",
] as const;

/**
 * Electron derives its safe-storage (Keychain) service from the application name, so a development
 * run that reuses one of these names would read and write the installed app's credential item.
 */
const UPSTREAM_RUNTIME_NAMES = [
  "T3 Code",
  "T3 Code (Alpha)",
  "T3 Code (Beta)",
  "T3 Code (Dev)",
  "t3code",
  "t3code-v2",
  "t3code-dev",
  "Electron",
] as const;

const UPSTREAM_BUNDLE_ID_PREFIX = "com.t3tools.";

function isCaseInsensitivePlatform(platform: NodeJS.Platform): boolean {
  return platform === "darwin" || platform === "win32";
}

/** Comparison key: canonical Unicode form, case folded on case-insensitive platforms. */
function pathComparisonKey(path: string, platform: NodeJS.Platform): string {
  const normalized = path.normalize("NFC");
  return isCaseInsensitivePlatform(platform) ? normalized.toLowerCase() : normalized;
}

function errorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error
    ? String((error as { readonly code: unknown }).code)
    : undefined;
}

/**
 * Resolves symlinks through the deepest existing ancestor and re-appends the not-yet-created tail,
 * so a directory that does not exist yet is judged by where it would actually be created. A
 * dangling symlink is followed to its target rather than treated as a missing directory.
 */
export function canonicalizePath(
  input: string,
  fs: IsolationFsOps = nodeIsolationFsOps,
  depth = 0,
): string {
  if (depth > MAX_SYMLINK_DEPTH) {
    throw new PraxisIsolationError([
      { subject: input, detail: "too many levels of symbolic links" },
    ]);
  }
  const absolute = NodePath.resolve(input);
  const tail: Array<string> = [];
  let current = absolute;
  for (;;) {
    try {
      const real = fs.realpath(current);
      return tail.length === 0 ? real : NodePath.join(real, ...[...tail].reverse());
    } catch (error) {
      const code = errorCode(error);
      if (code !== "ENOENT" && code !== "ENOTDIR") {
        throw new PraxisIsolationError([
          { subject: input, detail: `cannot be resolved (${code ?? "unknown error"})` },
        ]);
      }
    }
    let isLink = false;
    try {
      isLink = fs.lstat(current).isSymbolicLink();
    } catch {
      isLink = false;
    }
    if (isLink) {
      const target = NodePath.resolve(NodePath.dirname(current), fs.readlink(current));
      const resolvedTarget = canonicalizePath(target, fs, depth + 1);
      return tail.length === 0
        ? resolvedTarget
        : NodePath.join(resolvedTarget, ...[...tail].reverse());
    }
    const parent = NodePath.dirname(current);
    if (parent === current) {
      return absolute;
    }
    tail.push(NodePath.basename(current));
    current = parent;
  }
}

function appDataDirectories(context: IsolationContext): ReadonlyArray<string> {
  const home = context.homeDirectory;
  const candidates = new Set<string>([
    NodePath.join(home, "Library", "Application Support"),
    NodePath.join(home, ".config"),
    NodePath.join(home, "AppData", "Roaming"),
  ]);
  if (context.appDataDirectory !== undefined && context.appDataDirectory.trim().length > 0) {
    candidates.add(context.appDataDirectory);
  }
  return [...candidates];
}

/** Every location that holds the installed upstream application's data or Electron profile. */
function upstreamProtectedPaths(context: IsolationContext): ReadonlyArray<string> {
  const roots = [NodePath.join(context.homeDirectory, ".t3")];
  for (const appData of appDataDirectories(context)) {
    for (const name of UPSTREAM_USER_DATA_DIRECTORY_NAMES) {
      roots.push(NodePath.join(appData, name));
    }
  }
  return roots;
}

function isWithin(parentKey: string, childKey: string): boolean {
  return childKey === parentKey || childKey.startsWith(`${parentKey}${NodePath.sep}`);
}

/**
 * A path is unsafe when it is, sits inside, or contains an upstream-owned location after both
 * sides are canonicalized. Containing one counts: a profile rooted above the upstream data would
 * share it with whatever the run writes there.
 */
export function findUpstreamPathCollision(
  path: string,
  context: IsolationContext,
): string | undefined {
  const fs = context.fs ?? nodeIsolationFsOps;
  const candidate = pathComparisonKey(canonicalizePath(path, fs), context.platform);
  const homeKey = pathComparisonKey(canonicalizePath(context.homeDirectory, fs), context.platform);
  for (const protectedRoot of upstreamProtectedPaths(context)) {
    const protectedKey = pathComparisonKey(canonicalizePath(protectedRoot, fs), context.platform);
    // Being an ancestor of a protected root counts, except for the home directory itself:
    // a T3 home of `~` derives `userdata`/`dev` beneath it and never touches `~/.t3`.
    const containsProtected = candidate !== homeKey && isWithin(candidate, protectedKey);
    if (isWithin(protectedKey, candidate) || containsProtected) {
      return protectedRoot;
    }
  }
  return undefined;
}

export function resolveIsolationContext(
  env: Readonly<Record<string, string | undefined>>,
  overrides: Partial<IsolationContext> = {},
): IsolationContext {
  return {
    homeDirectory: overrides.homeDirectory ?? env.HOME?.trim() ?? NodeOS.homedir(),
    // oxlint-disable-next-line t3code/no-global-process-runtime -- Isolation guards run before any Effect runtime exists.
    platform: overrides.platform ?? process.platform,
    appDataDirectory: overrides.appDataDirectory ?? env.APPDATA?.trim() ?? undefined,
    fs: overrides.fs,
  };
}

export interface IsolationPathOptions {
  readonly subject: string;
  /** When set, the path must also resolve inside one of these roots. */
  readonly mustBeWithin?: ReadonlyArray<string> | undefined;
}

export function checkIsolatedPath(
  path: string,
  context: IsolationContext,
  options: IsolationPathOptions,
): ReadonlyArray<IsolationViolation> {
  const fs = context.fs ?? nodeIsolationFsOps;
  let collision: string | undefined;
  try {
    collision = findUpstreamPathCollision(path, context);
  } catch (error) {
    if (error instanceof PraxisIsolationError) {
      return error.violations.map((violation) => ({
        subject: options.subject,
        detail: violation.detail,
      }));
    }
    throw error;
  }
  if (collision !== undefined) {
    return [
      {
        subject: options.subject,
        detail: `${path} resolves to or overlaps the installed upstream location ${collision}`,
      },
    ];
  }
  if (options.mustBeWithin !== undefined) {
    const candidate = pathComparisonKey(canonicalizePath(path, fs), context.platform);
    const allowed = options.mustBeWithin.some((root) =>
      isWithin(pathComparisonKey(canonicalizePath(root, fs), context.platform), candidate),
    );
    if (!allowed) {
      return [
        {
          subject: options.subject,
          detail: `${path} must resolve inside the isolated development root (${options.mustBeWithin.join(", ")})`,
        },
      ];
    }
  }
  return [];
}

export function checkDesktopIdentity(
  identity: {
    readonly runtimeName: string | undefined;
    readonly appUserModelId: string | undefined;
  },
  platform: NodeJS.Platform,
): ReadonlyArray<IsolationViolation> {
  const violations: Array<IsolationViolation> = [];
  const runtimeName = identity.runtimeName?.trim();
  if (runtimeName !== undefined && runtimeName.length > 0) {
    const key = pathComparisonKey(runtimeName, "darwin");
    if (UPSTREAM_RUNTIME_NAMES.some((name) => pathComparisonKey(name, "darwin") === key)) {
      violations.push({
        subject: "T3CODE_DESKTOP_RUNTIME_NAME",
        detail: `"${runtimeName}" is an upstream application name; Electron derives the Keychain safe-storage item from it`,
      });
    }
  }
  const appUserModelId = identity.appUserModelId?.trim();
  if (appUserModelId !== undefined && appUserModelId.length > 0) {
    if (pathComparisonKey(appUserModelId, platform).startsWith(UPSTREAM_BUNDLE_ID_PREFIX)) {
      violations.push({
        subject: "T3CODE_DESKTOP_APP_USER_MODEL_ID",
        detail: `"${appUserModelId}" is inside the upstream ${UPSTREAM_BUNDLE_ID_PREFIX}* identifier namespace`,
      });
    }
  }
  return violations;
}

export function assertNoViolations(violations: ReadonlyArray<IsolationViolation>): void {
  if (violations.length > 0) {
    throw new PraxisIsolationError(violations);
  }
}

/**
 * The Electron user-data directory an isolated run uses. An isolated run must name its own
 * directory: falling back to the platform default would be the installed app's profile.
 */
export function checkIsolatedUserDataDirectory(
  userDataDir: string | undefined,
  context: IsolationContext,
  allowedRoots: ReadonlyArray<string>,
): ReadonlyArray<IsolationViolation> {
  if (userDataDir === undefined || userDataDir.trim().length === 0) {
    return [
      {
        subject: "T3CODE_DESKTOP_USER_DATA_DIR",
        detail:
          "an isolated development run must name its own Electron user-data directory; the platform default is the installed application's profile",
      },
    ];
  }
  return checkIsolatedPath(userDataDir, context, {
    subject: "T3CODE_DESKTOP_USER_DATA_DIR",
    mustBeWithin: allowedRoots,
  });
}
