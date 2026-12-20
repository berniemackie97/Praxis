/// <reference types="node" />
/* oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-timers, effecttsgo/global-date, effecttsgo/extends-native-error, t3code/no-global-process-runtime -- standalone macOS conformance driver controls real subprocesses, records a report timestamp, and has no Effect runtime context. */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";
import * as NodeURL from "node:url";

const here = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const helperPath = NodePath.join(here, ".build/release/t3-computer-use");
const fixturePath = NodePath.join(here, ".build/Fixture.app/Contents/MacOS/ComputerUseFixture");
const statePath = NodePath.join(NodeOS.tmpdir(), "t3-computer-use-fixture-state.json");
const bundleIdentifier = "com.t3tools.computer-use-fixture";
const writeReport = process.argv.includes("--write");
const skipBuild = process.argv.includes("--no-build");

interface AXFrame {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface AXNode {
  index: string;
  role: string;
  title?: string;
  description?: string;
  value?: string;
  actions: string[];
  frame?: AXFrame;
}

interface AppInfo {
  name: string;
  bundleIdentifier: string;
  path: string;
  pid: number | null;
  running: boolean;
  active: boolean;
  lastUsedAt: string | null;
  useCount: number;
}

interface AppState {
  app: AppInfo;
  window: { title: string; frame: AXFrame; scaleFactor: number };
  permissions: { accessibility: boolean; screenRecording: boolean };
  rootIndex: string | null;
  nodes: AXNode[];
  truncated: boolean;
  screenshot: { mimeType: string; data: string; width: number; height: number } | null;
}

interface FixtureState {
  buttonPresses: number;
  buttonTitle: string;
  fieldValue: string;
  textViewSelection: { location: number; length: number };
  scrollOriginY: number;
  drags: Array<Record<string, number>>;
}

interface ScenarioResult {
  tool: string;
  scenario: string;
  status: "pass" | "fail";
  observed: Record<string, unknown>;
  error?: string;
}

class HelperError extends Error {
  code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

class HelperClient {
  private readonly child: NodeChildProcess.ChildProcessWithoutNullStreams;
  private readonly pending = new Map<
    number,
    {
      resolve: (value: unknown) => void;
      reject: (error: Error) => void;
      timer: NodeJS.Timeout;
    }
  >();
  private nextId = 1;
  private stderr = "";

  constructor(path: string) {
    this.child = NodeChildProcess.spawn(path, [], { stdio: ["pipe", "pipe", "pipe"] });
    NodeReadline.createInterface({ input: this.child.stdout }).on("line", (line) =>
      this.receive(line),
    );
    this.child.stderr.setEncoding("utf8");
    this.child.stderr.on("data", (chunk: string) => {
      this.stderr = (this.stderr + chunk).slice(-4_000);
    });
    this.child.on("exit", (code) => {
      for (const pending of this.pending.values()) {
        clearTimeout(pending.timer);
        pending.reject(new HelperError("helper_unavailable", `Helper exited with code ${code}.`));
      }
      this.pending.clear();
    });
  }

  get diagnostics(): string {
    return this.stderr.trim();
  }

  call(operation: string, params: Record<string, unknown> = {}): Promise<unknown> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new HelperError("timeout", `${operation} timed out.`));
      }, 30_000);
      this.pending.set(id, { resolve, reject, timer });
      this.child.stdin.write(`${JSON.stringify({ id, op: operation, params })}\n`);
    });
  }

  close(): void {
    this.child.stdin.end();
    this.child.kill("SIGTERM");
  }

  private receive(line: string): void {
    const parsed: unknown = JSON.parse(line);
    if (!isRecord(parsed) || typeof parsed.id !== "number") return;
    const pending = this.pending.get(parsed.id);
    if (pending === undefined) return;
    this.pending.delete(parsed.id);
    clearTimeout(pending.timer);
    if (parsed.ok === true) {
      pending.resolve(parsed.result);
      return;
    }
    const error = isRecord(parsed.error) ? parsed.error : {};
    pending.reject(
      new HelperError(
        typeof error.code === "string" ? error.code : "internal_error",
        typeof error.message === "string" ? error.message : "Helper request failed.",
      ),
    );
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const assert: (condition: unknown, message: string) => asserts condition = (condition, message) => {
  if (!condition) throw new Error(message);
};

const readState = async (): Promise<FixtureState> =>
  JSON.parse(await NodeFSP.readFile(statePath, "utf8")) as FixtureState;

async function waitForState(
  predicate: (state: FixtureState) => boolean,
  timeoutMs = 8_000,
): Promise<FixtureState> {
  const current = await readState().catch(() => undefined);
  if (current !== undefined && predicate(current)) return current;
  return await new Promise((resolve, reject) => {
    let settled = false;
    let watcher: NodeFS.FSWatcher | undefined;
    const finish = (action: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      watcher?.close();
      action();
    };
    const timer = setTimeout(
      () => finish(() => reject(new Error("Timed out waiting for fixture state."))),
      timeoutMs,
    );
    watcher = NodeFS.watch(NodePath.dirname(statePath), (_event, file) => {
      if (file !== NodePath.basename(statePath)) return;
      void readState()
        .then((state) => {
          if (predicate(state)) finish(() => resolve(state));
        })
        .catch(() => undefined);
    });
    // A write may land between the first read and setting up the watcher.
    void readState()
      .then((state) => {
        if (predicate(state)) finish(() => resolve(state));
      })
      .catch(() => undefined);
  });
}

const appState = async (helper: HelperClient): Promise<AppState> =>
  (await helper.call("get_app_state", { app: bundleIdentifier })) as AppState;

const node = (state: AppState, match: (candidate: AXNode) => boolean): AXNode => {
  const found = state.nodes.find(match);
  assert(found !== undefined, "Expected accessibility element was not in the tree.");
  return found;
};

const screenshotPoint = (
  state: AppState,
  screenX: number,
  screenY: number,
): { x: number; y: number } => {
  assert(state.screenshot !== null, "Expected a screenshot.");
  return {
    x: ((screenX - state.window.frame.x) * state.screenshot.width) / state.window.frame.width,
    y: ((screenY - state.window.frame.y) * state.screenshot.height) / state.window.frame.height,
  };
};

const center = (node: AXNode): { x: number; y: number } => {
  assert(node.frame !== undefined, `Element ${node.index} has no frame.`);
  return { x: node.frame.x + node.frame.width / 2, y: node.frame.y + node.frame.height / 2 };
};

const results: ScenarioResult[] = [];

async function scenario(
  tool: string,
  name: string,
  run: () => Promise<Record<string, unknown>>,
): Promise<void> {
  try {
    const observed = await run();
    results.push({ tool, scenario: name, status: "pass", observed });
    process.stdout.write(`PASS ${tool}: ${name}\n`);
  } catch (cause) {
    const error = cause instanceof Error ? cause.message : String(cause);
    results.push({ tool, scenario: name, status: "fail", observed: {}, error });
    process.stdout.write(`FAIL ${tool}: ${name}: ${error}\n`);
    throw cause;
  }
}

interface Reference {
  target: Record<string, unknown>;
  method: Record<string, unknown>;
  tools: Array<{ name: string; inputFields: string[]; required: string[] }>;
  architectureFacts: string[];
}

async function main(): Promise<void> {
  if (process.platform !== "darwin") {
    process.stdout.write("SKIP computer-use conformance: macOS is required.\n");
    return;
  }
  if (!skipBuild) {
    const build = NodeChildProcess.spawnSync(NodePath.join(here, "build.sh"), { stdio: "inherit" });
    if (build.status !== 0) throw new Error("The helper or fixture failed to build.");
  }
  assert(NodeFS.existsSync(helperPath), `Missing helper at ${helperPath}. Run build.sh.`);
  assert(NodeFS.existsSync(fixturePath), `Missing fixture at ${fixturePath}. Run build.sh.`);

  const reference = JSON.parse(
    await NodeFSP.readFile(NodePath.join(here, "reference-surface.json"), "utf8"),
  ) as Reference;
  await NodeFSP.rm(statePath, { force: true });

  const fixture = NodeChildProcess.spawn(fixturePath, [], {
    stdio: ["ignore", "ignore", "pipe"],
    env: { ...process.env, T3_FIXTURE_STATE: statePath },
  });
  let fixtureStderr = "";
  fixture.stderr.setEncoding("utf8");
  fixture.stderr.on("data", (chunk: string) => {
    fixtureStderr = (fixtureStderr + chunk).slice(-2_000);
  });

  const helper = new HelperClient(helperPath);
  try {
    await waitForState(() => true);

    await scenario("list_apps", "fixture is discoverable", async () => {
      const listing = (await helper.call("list_apps")) as { apps: AppInfo[] };
      const fixtureApp = listing.apps.find((app) => app.bundleIdentifier === bundleIdentifier);
      assert(fixtureApp !== undefined, "Fixture app was not listed.");
      return { appCount: listing.apps.length, fixtureRunning: fixtureApp.running };
    });

    let state = await appState(helper);
    await scenario("get_app_state", "AX tree and PNG screenshot", async () => {
      assert(state.permissions.accessibility, "Accessibility permission is missing.");
      assert(state.permissions.screenRecording, "Screen Recording permission is missing.");
      assert(state.screenshot !== null, "No screenshot was returned.");
      assert(state.screenshot.width > 0 && state.screenshot.height > 0, "Empty screenshot.");
      assert(
        state.nodes.some((candidate) => candidate.role === "AXButton"),
        "No button in the AX tree.",
      );
      return {
        nodes: state.nodes.length,
        truncated: state.truncated,
        screenshot: `${state.screenshot.width}x${state.screenshot.height}`,
      };
    });

    await scenario("click", "element press changes app state", async () => {
      const button = node(
        state,
        (candidate) => candidate.role === "AXButton" && candidate.title === "Press Me",
      );
      await helper.call("click", { app: bundleIdentifier, elementIndex: button.index });
      const next = await waitForState((candidate) => candidate.buttonPresses === 1);
      return { elementIndex: button.index, buttonTitle: next.buttonTitle };
    });

    await scenario("set_value", "sets an editable text value", async () => {
      state = await appState(helper);
      const field = node(state, (candidate) => candidate.role === "AXTextField");
      await helper.call("set_value", {
        app: bundleIdentifier,
        elementIndex: field.index,
        value: "Praxis conformance",
      });
      const next = await waitForState((candidate) => candidate.fieldValue === "Praxis conformance");
      return { elementIndex: field.index, fieldValue: next.fieldValue };
    });

    await scenario("press_key + type_text", "super+a replaces the field", async () => {
      state = await appState(helper);
      const field = node(state, (candidate) => candidate.role === "AXTextField");
      await helper.call("click", { app: bundleIdentifier, elementIndex: field.index });
      await helper.call("press_key", { app: bundleIdentifier, key: "super+a" });
      await helper.call("type_text", {
        app: bundleIdentifier,
        text: "typed by Praxis",
      });
      const next = await waitForState((candidate) => candidate.fieldValue === "typed by Praxis");
      return { fieldValue: next.fieldValue };
    });

    await scenario("select_text", "selects a unique substring", async () => {
      state = await appState(helper);
      const textArea = node(state, (candidate) => candidate.role === "AXTextArea");
      await helper.call("select_text", {
        app: bundleIdentifier,
        elementIndex: textArea.index,
        text: "Line 5:",
      });
      const next = await waitForState(
        (candidate) => candidate.textViewSelection.length === "Line 5:".length,
      );
      assert(next.textViewSelection.location > 0, "Selection did not move.");
      return next.textViewSelection;
    });

    await scenario("scroll", "scrolling the text area moves its origin", async () => {
      state = await appState(helper);
      const scrollArea = node(state, (candidate) => candidate.role === "AXScrollArea");
      await helper.call("scroll", {
        app: bundleIdentifier,
        elementIndex: scrollArea.index,
        direction: "down",
        pages: 1,
      });
      const next = await waitForState((candidate) => candidate.scrollOriginY > 0);
      return { scrollOriginY: next.scrollOriginY };
    });

    await scenario("drag", "drag reaches the target view", async () => {
      state = await appState(helper);
      const target = node(
        state,
        (candidate) =>
          candidate.role === "AXGroup" && candidate.description?.startsWith("Drag Target") === true,
      );
      const start = center(target);
      const from = screenshotPoint(state, start.x, start.y);
      const to = { x: from.x + 150, y: from.y + 80 };
      await helper.call("drag", {
        app: bundleIdentifier,
        fromX: from.x,
        fromY: from.y,
        toX: to.x,
        toY: to.y,
      });
      const next = await waitForState((candidate) => candidate.drags.length === 1);
      const refreshed = await appState(helper);
      const updated = node(
        refreshed,
        (candidate) =>
          candidate.role === "AXGroup" &&
          candidate.description?.includes("Drag Target last") === true,
      );
      return { drags: next.drags.length, label: updated.description ?? "" };
    });

    await scenario("click", "pixel-coordinate click", async () => {
      state = await appState(helper);
      const button = node(
        state,
        (candidate) => candidate.role === "AXButton" && candidate.title === "Press Me (1)",
      );
      const point = center(button);
      const shot = screenshotPoint(state, point.x, point.y);
      await helper.call("click", { app: bundleIdentifier, x: shot.x, y: shot.y });
      const next = await waitForState((candidate) => candidate.buttonPresses === 2);
      return { buttonPresses: next.buttonPresses };
    });

    await scenario("perform_secondary_action", "invokes AXShowMenu", async () => {
      state = await appState(helper);
      const menuButton = node(
        state,
        (candidate) => candidate.role === "AXButton" && candidate.actions.includes("AXShowMenu"),
      );
      const result = (await helper.call("perform_secondary_action", {
        app: bundleIdentifier,
        elementIndex: menuButton.index,
        action: "AXShowMenu",
      })) as Record<string, unknown>;
      await helper.call("press_key", { app: bundleIdentifier, key: "Escape" });
      return { elementIndex: menuButton.index, action: "AXShowMenu", dispatch: result.dispatch };
    });

    await scenario("click", "stale element is a typed error", async () => {
      try {
        await helper.call("click", { app: bundleIdentifier, elementIndex: "999.999" });
        throw new Error("Expected a stale element error.");
      } catch (cause) {
        assert(cause instanceof HelperError, "Expected a HelperError.");
        assert(cause.code === "stale_element", `Expected stale_element, got ${cause.code}.`);
        return { code: cause.code };
      }
    });

    const matrix = reference.tools.map((tool) => {
      const mine = results.filter((entry) => entry.tool.split(" + ").includes(tool.name));
      const passed = mine.filter((entry) => entry.status === "pass").length;
      return {
        tool: tool.name,
        reference:
          "MCP tools/list surface captured. Runtime call was not observable outside the host application (sender authentication); no reference action is claimed.",
        ours: mine.some((entry) => entry.status === "fail")
          ? "fail"
          : mine.length === 0
            ? "not covered"
            : "pass",
        scenarios: `${passed}/${mine.length}`,
      };
    });

    const report = {
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      environment: {
        platform: NodeOS.platform(),
        architecture: NodeOS.arch(),
        node: process.version,
      },
      reference,
      conformance: results,
      matrix,
    };
    if (writeReport) {
      const output = NodePath.join(here, "../../docs/praxis/computer-use/conformance.json");
      await NodeFSP.mkdir(NodePath.dirname(output), { recursive: true });
      await NodeFSP.writeFile(output, `${JSON.stringify(report, null, 2)}\n`);
      process.stdout.write(`Wrote ${output}\n`);
    }
    const failed = results.filter((entry) => entry.status === "fail");
    process.stdout.write(
      `Computer-use conformance: ${results.length - failed.length}/${results.length} passed.\n`,
    );
    if (failed.length > 0) process.exitCode = 1;
  } finally {
    helper.close();
    fixture.kill("SIGTERM");
    if (fixtureStderr.trim().length > 0) {
      process.stderr.write(`Fixture stderr: ${fixtureStderr.trim()}\n`);
    }
    if (helper.diagnostics.length > 0) {
      process.stderr.write(`Helper stderr: ${helper.diagnostics}\n`);
    }
  }
}

await main();
