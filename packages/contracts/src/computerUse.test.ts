import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import {
  COMPUTER_USE_LIMITS,
  ComputerUseClickInput,
  ComputerUseError,
  ComputerUseScrollInput,
  ComputerUseStateSnapshot,
} from "./computerUse.ts";

const decodeClick = Schema.decodeUnknownSync(ComputerUseClickInput);
const decodeScroll = Schema.decodeUnknownSync(ComputerUseScrollInput);
const decodeState = Schema.decodeUnknownSync(ComputerUseStateSnapshot);

describe("computer-use tool contracts", () => {
  it("accepts an element target or a coordinate pair, never both", () => {
    expect(decodeClick({ app: "Finder", element_index: "0.4" }).element_index).toBe("0.4");
    expect(decodeClick({ app: "Finder", x: 10, y: 20 })).toMatchObject({ x: 10, y: 20 });
    expect(() => decodeClick({ app: "Finder" })).toThrow();
    expect(() => decodeClick({ app: "Finder", element_index: "0.4", x: 1, y: 2 })).toThrow();
    expect(() => decodeClick({ app: "Finder", x: 1 })).toThrow();
  });

  it("keeps click and scroll work bounded", () => {
    expect(() =>
      decodeClick({
        app: "Finder",
        element_index: "0",
        click_count: COMPUTER_USE_LIMITS.maxClicks + 1,
      }),
    ).toThrow();
    expect(() =>
      decodeScroll({
        app: "Finder",
        element_index: "0",
        direction: "down",
        pages: COMPUTER_USE_LIMITS.maxPages + 1,
      }),
    ).toThrow();
    expect(() =>
      decodeScroll({ app: "Finder", element_index: "0", direction: "sideways" }),
    ).toThrow();
  });

  it("carries the screenshot through the native state and metadata shapes", () => {
    const state = decodeState({
      app: {
        name: "Fixture",
        bundleIdentifier: "com.example.fixture",
        path: "/tmp/Fixture.app",
        pid: 12,
        running: true,
        active: true,
        lastUsedAt: null,
        useCount: 0,
      },
      window: { title: "Fixture", frame: { x: 0, y: 0, width: 100, height: 80 }, scaleFactor: 2 },
      permissions: { accessibility: true, screenRecording: true },
      rootIndex: "0",
      nodes: [],
      truncated: false,
      screenshot: { mimeType: "image/png", data: "AA==", width: 200, height: 160 },
    });
    expect(state.screenshot?.width).toBe(200);
  });

  it("keeps errors tagged and machine-readable", () => {
    const error = new ComputerUseError({ code: "stale_element", message: "Call get_app_state." });
    expect(error._tag).toBe("ComputerUseError");
    expect(error.code).toBe("stale_element");
  });
});
