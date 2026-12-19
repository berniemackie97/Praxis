// oxlint-disable effecttsgo/node-builtin-import -- builds real symlink layouts on disk.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import {
  PraxisIsolationError,
  canonicalizePath,
  checkDesktopIdentity,
  checkIsolatedPath,
  findUpstreamPathCollision,
  type IsolationContext,
  type IsolationFsOps,
} from "./praxisIsolation.ts";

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

describe("praxisIsolation", () => {
  it("resolves symlinks through the deepest existing ancestor for paths that do not exist yet", () => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "praxis-isolation-"));
    try {
      const home = NodePath.join(root, "home");
      const protectedDir = NodePath.join(home, ".t3");
      NodeFS.mkdirSync(protectedDir, { recursive: true });
      const link = NodePath.join(root, "alias-to-t3");
      NodeFS.symlinkSync(protectedDir, link, "dir");

      // oxlint-disable-next-line t3code/no-global-process-runtime -- Plain vitest layout test; platform comes from the host running the suite.
      const context: IsolationContext = { homeDirectory: home, platform: process.platform };
      const candidate = NodePath.join(link, "userdata", "nested");
      expect(canonicalizePath(candidate)).toBe(
        NodePath.join(NodeFS.realpathSync(protectedDir), "userdata", "nested"),
      );
      expect(findUpstreamPathCollision(candidate, context)).toBe(NodePath.join(home, ".t3"));
      expect(
        checkIsolatedPath(candidate, context, { subject: "T3CODE_HOME" }).length,
      ).toBeGreaterThan(0);
      // A sibling directory under the same fake home is not a collision.
      expect(findUpstreamPathCollision(NodePath.join(home, "praxis-dev"), context)).toBeUndefined();
      // The home directory itself is allowed as a T3 home ancestor (state derives below it).
      expect(findUpstreamPathCollision(home, context)).toBeUndefined();
    } finally {
      NodeFS.rmSync(root, { recursive: true, force: true });
    }
  });

  it("folds case on case-insensitive platforms and follows dangling symlinks", () => {
    const links = new Map([["/work/alias", "/Users/Dev/.t3"]]);
    const fs: IsolationFsOps = {
      realpath: missingFs.realpath,
      lstat: (path) => ({ isSymbolicLink: () => links.has(path) }),
      readlink: (path) => {
        const target = links.get(path);
        if (target === undefined) {
          throw new Error(`not a link ${path}`);
        }
        return target;
      },
    };
    const context: IsolationContext = {
      homeDirectory: "/Users/Dev",
      platform: "darwin",
      fs,
    };
    expect(findUpstreamPathCollision("/users/dev/.T3/userdata", context)).toBe("/Users/Dev/.t3");
    expect(findUpstreamPathCollision("/work/alias/state", context)).toBe("/Users/Dev/.t3");
    expect(findUpstreamPathCollision("/Users/Dev/.config/t3code", context)).toBe(
      "/Users/Dev/.config/t3code",
    );
    expect(canonicalizePath("/work/a/b", fs)).toBe("/work/a/b");
  });

  it("rejects upstream desktop runtime names and bundle identifiers", () => {
    expect(
      checkDesktopIdentity(
        { runtimeName: "Praxis Techne Dev", appUserModelId: "dev.praxis.techne" },
        "darwin",
      ),
    ).toEqual([]);
    expect(
      checkDesktopIdentity({ runtimeName: "T3 Code", appUserModelId: undefined }, "darwin").length,
    ).toBe(1);
    expect(
      checkDesktopIdentity({ runtimeName: "t3code-dev", appUserModelId: undefined }, "darwin")
        .length,
    ).toBe(1);
    expect(
      checkDesktopIdentity(
        { runtimeName: undefined, appUserModelId: "com.t3tools.t3code" },
        "darwin",
      ).length,
    ).toBe(1);
    expect(() => {
      throw new PraxisIsolationError([{ subject: "x", detail: "y" }]);
    }).toThrowError("Unsafe Praxis development isolation configuration: x: y");
  });
});
