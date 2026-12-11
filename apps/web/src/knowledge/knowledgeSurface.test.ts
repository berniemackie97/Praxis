import { describe, expect, it } from "vite-plus/test";

import { createKnowledgeSurface, type KnowledgeSurfaceTransport } from "./knowledgeSurface.ts";

const citation = {
  sourceId: "a0000001-0000-4000-8000-000000000000",
  itemId: "b0000001-0000-4000-8000-000000000000",
  revisionId: 2,
  sourceDigest: "cdf872b8ea076f0db1e7f378a3b84b9323968ab9c8d39008a4ebf10c199b412c",
  processorKey: "source-text-v1",
  textDigest: "f7f64d63b592f70efc9b6738670f16ad43e3edde42b492ff0d99ef64273fc1be",
  locator: { byteOffset: 30, byteLength: 10 },
};

interface Harness {
  readonly surface: ReturnType<typeof createKnowledgeSurface>;
  readonly tick: (advanceMs: number) => Promise<void>;
  readonly advance: (advanceMs: number) => void;
  readonly now: () => number;
  setRevision: (revision: string) => void;
  failAuthorization: (error: Error) => void;
  clearAuthorizationFailure: () => void;
}

const makeHarness = (): Harness => {
  let now = 0;
  let revision = "rev-1";
  let authorizationError: Error | null = null;
  let pendingTimer: { readonly callback: () => void; readonly intervalMs: number } | null = null;

  const transport: KnowledgeSurfaceTransport = {
    search: async () => ({
      authorizationRevision: revision,
      hits: [{ citation, title: "notes.txt", excerpt: "repeat me." }],
    }),
    open: async () => ({
      authorizationRevision: revision,
      title: "notes.txt",
      text: "café launch notes. repeat me.",
    }),
    authorization: async () => {
      if (authorizationError !== null) throw authorizationError;
      return { authorizationRevision: revision };
    },
  };

  const surface = createKnowledgeSurface({
    transport,
    status: async () => "ready",
    now: () => now,
    setTimer: (callback, intervalMs) => {
      pendingTimer = { callback, intervalMs };
      return pendingTimer;
    },
    clearTimer: () => {
      pendingTimer = null;
    },
  });

  return {
    surface,
    advance: (advanceMs) => {
      now += advanceMs;
    },
    now: () => now,
    setRevision: (next) => {
      revision = next;
    },
    failAuthorization: (error) => {
      authorizationError = error;
    },
    clearAuthorizationFailure: () => {
      authorizationError = null;
    },
    tick: async (advanceMs) => {
      now += advanceMs;
      pendingTimer?.callback();
      // Let the async poll settle.
      await Promise.resolve();
      await Promise.resolve();
    },
  };
};

describe("knowledge surface transient content", () => {
  it("shows hits, keeps them fresh on successful 5s polls, and clears when the check fails", async () => {
    const harness = makeHarness();
    await harness.surface.search("repeat", 5);
    expect(harness.surface.snapshot().visible).toBe(true);
    expect(harness.surface.snapshot().hits).toHaveLength(1);

    await harness.tick(5_000);
    expect(harness.surface.snapshot().visible).toBe(true);

    harness.failAuthorization(new Error("connection lost"));
    await harness.tick(5_000);
    const snapshot = harness.surface.snapshot();
    expect(snapshot.visible).toBe(false);
    expect(snapshot.hits).toHaveLength(0);
    expect(snapshot.status).toBe("unavailable");
  });

  it("clears content when the authorization revision changes (revocation)", async () => {
    const harness = makeHarness();
    await harness.surface.search("repeat", 5);
    expect(harness.surface.snapshot().visible).toBe(true);

    harness.setRevision("rev-2");
    await harness.tick(5_000);
    expect(harness.surface.snapshot().visible).toBe(false);
    expect(harness.surface.snapshot().authorizationRevision).toBeNull();
  });

  it("stops showing content older than the 10s freshness bound even without a tick", async () => {
    const harness = makeHarness();
    await harness.surface.search("repeat", 5);
    expect(harness.surface.snapshot().visible).toBe(true);
    // No poll runs; time simply passes beyond the freshness bound.
    harness.advance(10_001);
    expect(harness.surface.snapshot().visible).toBe(false);
    expect(harness.surface.snapshot().hits).toHaveLength(0);
  });

  it("drops a late search response that arrives after the surface was closed", async () => {
    let resolveSearch!: (value: Awaited<ReturnType<KnowledgeSurfaceTransport["search"]>>) => void;
    const transport: KnowledgeSurfaceTransport = {
      search: () =>
        new Promise((resolve) => {
          resolveSearch = resolve;
        }),
      open: async () => ({ authorizationRevision: "rev-1", title: "t", text: "x" }),
      authorization: async () => ({ authorizationRevision: "rev-1" }),
    };
    let now = 0;
    const surface = createKnowledgeSurface({
      transport,
      status: async () => "ready",
      now: () => now,
      setTimer: () => null,
      clearTimer: () => undefined,
    });
    const pending = surface.search("repeat", 5);
    await Promise.resolve();
    await Promise.resolve();
    surface.close();
    resolveSearch({
      authorizationRevision: "rev-1",
      hits: [{ citation, title: "notes.txt", excerpt: "repeat me." }],
    });
    await pending;
    now = 1;
    expect(surface.snapshot().visible).toBe(false);
    expect(surface.snapshot().hits).toHaveLength(0);
    expect(surface.snapshot().status).toBe("idle");
  });

  it("clears on wake and on close", async () => {
    const harness = makeHarness();
    await harness.surface.search("repeat", 5);
    expect(harness.surface.snapshot().visible).toBe(true);
    harness.surface.handleWake();
    expect(harness.surface.snapshot().visible).toBe(false);

    await harness.surface.search("repeat", 5);
    expect(harness.surface.snapshot().visible).toBe(true);
    harness.surface.close();
    expect(harness.surface.snapshot().visible).toBe(false);
    expect(harness.surface.snapshot().status).toBe("idle");
  });

  it("shows the documented unavailable state without content when not paired", async () => {
    const surface = createKnowledgeSurface({
      transport: {
        search: async () => {
          throw new Error("must not be called");
        },
        open: async () => {
          throw new Error("must not be called");
        },
        authorization: async () => ({ authorizationRevision: "rev-1" }),
      },
      status: async () => "not-paired",
      now: () => 0,
      setTimer: () => null,
      clearTimer: () => undefined,
    });
    await surface.search("repeat", 5);
    expect(surface.snapshot().status).toBe("not-paired");
    expect(surface.snapshot().visible).toBe(false);
  });
});
