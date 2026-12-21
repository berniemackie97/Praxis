// oxlint-disable effecttsgo/node-builtin-import -- Pure path-resolution assertions; no filesystem is touched.
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";
import * as Option from "effect/Option";

import { resolveDesktopBaseDir, resolveDesktopStateDir } from "./DesktopStatePaths.ts";

const home = "/Users/alice";
const joinPath = NodePath.join;

describe("DesktopStatePaths", () => {
  it("defaults the packaged home to Praxis's own ~/.praxis, never upstream's ~/.t3", () => {
    const baseDir = resolveDesktopBaseDir({
      homeDirectory: home,
      joinPath,
      t3Home: Option.none(),
    });
    expect(baseDir).toBe(NodePath.join(home, ".praxis"));
    expect(
      resolveDesktopStateDir({
        baseDir,
        isDevelopment: false,
        joinPath,
        t3Home: Option.none(),
      }),
    ).toBe(NodePath.join(home, ".praxis", "userdata"));
  });

  it("keeps development state under the Praxis dev root", () => {
    const baseDir = resolveDesktopBaseDir({
      homeDirectory: home,
      joinPath,
      t3Home: Option.none(),
    });
    expect(
      resolveDesktopStateDir({
        baseDir,
        isDevelopment: true,
        joinPath,
        t3Home: Option.none(),
      }),
    ).toBe(NodePath.join(home, ".praxis", "dev"));
  });

  it("honors an explicit home and never rewrites it into upstream's", () => {
    const configured = "/work/praxis-home";
    const baseDir = resolveDesktopBaseDir({
      homeDirectory: home,
      joinPath,
      t3Home: Option.some(configured),
    });
    expect(baseDir).toBe(configured);
    expect(
      resolveDesktopStateDir({
        baseDir,
        isDevelopment: true,
        joinPath,
        t3Home: Option.some(configured),
      }),
    ).toBe(NodePath.join(configured, "userdata"));
    expect(
      resolveDesktopStateDir({
        baseDir,
        isDevelopment: false,
        joinPath,
        t3Home: Option.some(configured),
      }),
    ).toBe(NodePath.join(configured, "userdata"));
  });

  it("treats a blank home as unset instead of writing to the process home", () => {
    expect(
      resolveDesktopBaseDir({
        homeDirectory: home,
        joinPath,
        t3Home: Option.some("   "),
      }),
    ).toBe(NodePath.join(home, ".praxis"));
  });
});
