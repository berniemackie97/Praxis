import { describe, expect, it } from "vite-plus/test";

import {
  createKnowledgeSurface,
  type KnowledgeSurfaceSnapshot,
  type KnowledgeSurfaceTransport,
} from "./knowledgeSurface.ts";

const citation = {
  sourceId: "a0000001-0000-4000-8000-000000000000",
  itemId: "b0000001-0000-4000-8000-000000000000",
  revisionId: 2,
  sourceDigest: "cdf872b8ea076f0db1e7f378a3b84b9323968ab9c8d39008a4ebf10c199b412c",
  processorKey: "source-text-v1" as const,
  textDigest: "f7f64d63b592f70efc9b6738670f16ad43e3edde42b492ff0d99ef64273fc1be",
  locator: { byteOffset: 30, byteLength: 10 },
};

interface PendingTimer {
  readonly callback: () => void;
  readonly delayMs: number;
  readonly dueAt: number;
}

interface Harness {
  readonly surface: ReturnType<typeof createKnowledgeSurface>;
  readonly tick: (advanceMs: number) => Promise<void>;
  readonly advance: (advanceMs: number) => void;
  readonly changes: Array<KnowledgeSurfaceSnapshot>;
  readonly authorizationCalls: () => number;
  setRevision: (revision: string) => void;
  failAuthorization: (error: Error) => void;
  clearAuthorizationFailure: () => void;
  setStatus: (status: "ready" | "not-paired" | "unavailable") => void;
}

const makeHarness = (): Harness => {
  let now = 0;
  let revision = "rev-1";
  let authorizationError: Error | null = null;
  let currentStatus: "ready" | "not-paired" | "unavailable" = "ready";
  let authorizationCalls = 0;
  const timers: Array<PendingTimer> = [];
  const changes: Array<KnowledgeSurfaceSnapshot> = [];

  const transport: KnowledgeSurfaceTransport = {
    search: async () => ({
      authorizationRevision: revision,
      hits: [{ citation, title: "notes.txt", excerpt: "repeat me." }],
    }),
    open: async () => ({
      authorizationRevision: revision,
      title: "notes.txt",
      textByteOffset: 0,
      text: "café launch notes. repeat me.",
    }),
    authorization: async () => {
      authorizationCalls++;
      if (authorizationError !== null) throw authorizationError;
      return { authorizationRevision: revision, grantExpiresAt: "2027-01-01T00:00:00Z" };
    },
  };

  const surface = createKnowledgeSurface({
    transport,
    status: async () => currentStatus,
    now: () => now,
    setTimer: (callback, delayMs) => {
      const timer: PendingTimer = { callback, delayMs, dueAt: now + delayMs };
      timers.push(timer);
      return timer;
    },
    clearTimer: (handle) => {
      const index = timers.indexOf(handle as PendingTimer);
      if (index >= 0) timers.splice(index, 1);
    },
    onChange: (snapshot) => {
      changes.push(snapshot);
    },
  });

  const flush = async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  };

  const fireDue = async () => {
    // Fire every timer due by now (bounded: polls reschedule into the future).
    for (let rounds = 0; rounds < 10; rounds++) {
      const due = timers.filter((timer) => timer.dueAt <= now).sort((a, b) => a.dueAt - b.dueAt)[0];
      if (due === undefined) break;
      timers.splice(timers.indexOf(due), 1);
      due.callback();
      await flush();
    }
  };

  return {
    surface,
    changes,
    authorizationCalls: () => authorizationCalls,
    setRevision: (next) => {
      revision = next;
    },
    failAuthorization: (error) => {
      authorizationError = error;
    },
    clearAuthorizationFailure: () => {
      authorizationError = null;
    },
    setStatus: (next) => {
      currentStatus = next;
    },
    advance: (advanceMs) => {
      now += advanceMs;
    },
    tick: async (advanceMs) => {
      now += advanceMs;
      await fireDue();
    },
  };
};

describe("knowledge surface transient content", () => {
  it("shows hits, keeps them fresh on successful 5s polls, and clears when the check fails", async () => {
    const harness = makeHarness();
    await harness.surface.search("repeat", 5);
    expect(harness.surface.snapshot().hits).toHaveLength(1);

    await harness.tick(5_000);
    expect(harness.surface.snapshot().hits).toHaveLength(1);
    expect(harness.authorizationCalls()).toBe(1);

    harness.failAuthorization(new Error("connection lost"));
    await harness.tick(5_000);
    const snapshot = harness.surface.snapshot();
    expect(snapshot.hits).toHaveLength(0);
    expect(snapshot.status).toBe("unavailable");
  });

  it("clears content and advances generation at the 10s expiry deadline, notifying the UI", async () => {
    const harness = makeHarness();
    await harness.surface.search("repeat", 5);
    expect(harness.surface.snapshot().hits).toHaveLength(1);
    const generationBefore = harness.surface.snapshot().generation;
    const changesBefore = harness.changes.length;

    // No successful poll refreshes freshness: advancing past the deadline fires the
    // expiry timer (the 5s poll at t=5s succeeds since revision matches, restarting
    // the deadline; so fail authorization first to let expiry actually happen).
    harness.failAuthorization(new Error("down"));
    await harness.tick(10_001);

    const snapshot = harness.surface.snapshot();
    expect(snapshot.hits).toHaveLength(0);
    expect(snapshot.generation).toBeGreaterThan(generationBefore);
    expect(harness.changes.length).toBeGreaterThan(changesBefore);
  });

  it("a late successful poll never resurrects content that already expired", async () => {
    let resolveAuthorization!: (
      value: Awaited<ReturnType<KnowledgeSurfaceTransport["authorization"]>>,
    ) => void;
    const transport: KnowledgeSurfaceTransport = {
      search: async () => ({
        authorizationRevision: "rev-1",
        hits: [{ citation, title: "notes.txt", excerpt: "repeat me." }],
      }),
      open: async () => ({
        authorizationRevision: "rev-1",
        title: "t",
        textByteOffset: 0,
        text: "x",
      }),
      authorization: () =>
        new Promise<Awaited<ReturnType<KnowledgeSurfaceTransport["authorization"]>>>((resolve) => {
          resolveAuthorization = resolve;
        }),
    };
    let now = 0;
    const timers: Array<{ callback: () => void; dueAt: number }> = [];
    const surface = createKnowledgeSurface({
      transport,
      status: async () => "ready",
      now: () => now,
      setTimer: (callback, delayMs) => {
        const timer = { callback, dueAt: now + delayMs };
        timers.push(timer);
        return timer;
      },
      clearTimer: (handle) => {
        const index = timers.indexOf(handle as { callback: () => void; dueAt: number });
        if (index >= 0) timers.splice(index, 1);
      },
    });

    await surface.search("repeat", 5);
    expect(surface.snapshot().hits).toHaveLength(1);
    // Fire the 5s poll (leaves authorization pending), then let expiry fire at 10s.
    now = 5_000;
    for (const timer of [...timers].filter((t) => t.dueAt <= now)) {
      timers.splice(timers.indexOf(timer), 1);
      timer.callback();
    }
    now = 10_000;
    for (const timer of [...timers].filter((t) => t.dueAt <= now)) {
      timers.splice(timers.indexOf(timer), 1);
      timer.callback();
    }
    expect(surface.snapshot().hits).toHaveLength(0);
    // The pending poll now resolves successfully — it must not resurrect content.
    resolveAuthorization({
      authorizationRevision: "rev-1",
      grantExpiresAt: "2027-01-01T00:00:00Z",
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(surface.snapshot().hits).toHaveLength(0);
  });

  it("does not overlap authorization polls", async () => {
    let release!: () => void;
    let calls = 0;
    const transport: KnowledgeSurfaceTransport = {
      search: async () => ({
        authorizationRevision: "rev-1",
        hits: [{ citation, title: "notes.txt", excerpt: "repeat me." }],
      }),
      open: async () => ({
        authorizationRevision: "rev-1",
        title: "t",
        textByteOffset: 0,
        text: "x",
      }),
      authorization: () => {
        calls++;
        return new Promise((resolve) => {
          release = () =>
            resolve({ authorizationRevision: "rev-1", grantExpiresAt: "2027-01-01T00:00:00Z" });
        });
      },
    };
    let now = 0;
    const timers: Array<{ callback: () => void; dueAt: number }> = [];
    const surface = createKnowledgeSurface({
      transport,
      status: async () => "ready",
      now: () => now,
      setTimer: (callback, delayMs) => {
        const timer = { callback, dueAt: now + delayMs };
        timers.push(timer);
        return timer;
      },
      clearTimer: (handle) => {
        const index = timers.indexOf(handle as { callback: () => void; dueAt: number });
        if (index >= 0) timers.splice(index, 1);
      },
    });
    await surface.search("repeat", 5);
    now = 5_000;
    for (const timer of [...timers].filter((t) => t.dueAt <= now)) {
      timers.splice(timers.indexOf(timer), 1);
      timer.callback();
    }
    // Second poll tick while the first is still in flight: must not start another.
    now = 6_000;
    expect(calls).toBe(1);
    release();
    await Promise.resolve();
    await Promise.resolve();
    expect(surface.snapshot().hits).toHaveLength(1);
  });

  it("older concurrent searches cannot overwrite newer results", async () => {
    type SearchResult = Awaited<ReturnType<KnowledgeSurfaceTransport["search"]>>;
    const resolvers: Array<(value: SearchResult) => void> = [];
    const transport: KnowledgeSurfaceTransport = {
      search: () =>
        new Promise<SearchResult>((resolve) => {
          resolvers.push(resolve);
        }),
      open: async () => ({
        authorizationRevision: "rev-1",
        title: "t",
        textByteOffset: 0,
        text: "x",
      }),
      authorization: async () => ({
        authorizationRevision: "rev-1",
        grantExpiresAt: "2027-01-01T00:00:00Z",
      }),
    };
    const surface = createKnowledgeSurface({
      transport,
      status: async () => "ready",
      now: () => 0,
      setTimer: () => null,
      clearTimer: () => undefined,
    });
    const first = surface.search("first", 5);
    const second = surface.search("second", 5);
    // The older search is superseded at its status check and never reaches transport;
    // the newer one does.
    await new Promise<void>((resolve) => {
      const check = () => {
        if (resolvers.length >= 1) resolve();
        else queueMicrotask(check);
      };
      check();
    });
    resolvers[0]?.({
      authorizationRevision: "rev-1",
      hits: [{ citation, title: "second.txt", excerpt: "second" }],
    });
    await second;
    await first;
    expect(surface.snapshot().hits[0]?.title).toBe("second.txt");
    expect(resolvers).toHaveLength(1);
  });

  it("a delayed expiry callback still clears and never extends the deadline", async () => {
    const harness = makeHarness();
    await harness.surface.search("repeat", 5);
    expect(harness.surface.snapshot().hits).toHaveLength(1);
    // Jump the clock past the deadline without firing timers (delayed callback),
    // then read the snapshot: the deadline check must clear regardless.
    harness.advance(10_001);
    expect(harness.surface.snapshot().hits).toHaveLength(0);
    // And firing any remnants afterwards cannot resurrect content.
    await harness.tick(0);
    expect(harness.surface.snapshot().hits).toHaveLength(0);
  });

  it("poll freshness extends from the check, bounded by its own deadline", async () => {
    const harness = makeHarness();
    await harness.surface.search("repeat", 5);
    await harness.tick(5_000); // successful poll at t=5000, deadline now t=15000
    expect(harness.surface.snapshot().hits).toHaveLength(1);
    harness.advance(9_999); // t=14999, still within the refreshed deadline (timers not fired)
    expect(harness.surface.snapshot().hits).toHaveLength(1);
    harness.advance(2); // t=15001 > deadline
    expect(harness.surface.snapshot().hits).toHaveLength(0);
  });

  it("expires exactly at the deadline (>= validUntil)", async () => {
    const harness = makeHarness();
    await harness.surface.search("repeat", 5);
    expect(harness.surface.snapshot().hits).toHaveLength(1);
    harness.advance(10_000);
    expect(harness.surface.snapshot().hits).toHaveLength(0);
  });

  it("a slow poll response does not gain unjustified freshness", async () => {
    let resolveAuthorization!: (
      value: Awaited<ReturnType<KnowledgeSurfaceTransport["authorization"]>>,
    ) => void;
    const transport: KnowledgeSurfaceTransport = {
      search: async () => ({
        authorizationRevision: "rev-1",
        hits: [{ citation, title: "notes.txt", excerpt: "repeat me." }],
      }),
      open: async () => ({
        authorizationRevision: "rev-1",
        title: "t",
        textByteOffset: 0,
        text: "x",
      }),
      authorization: () =>
        new Promise<Awaited<ReturnType<KnowledgeSurfaceTransport["authorization"]>>>((resolve) => {
          resolveAuthorization = resolve;
        }),
    };
    let now = 0;
    const timers: Array<{ callback: () => void; dueAt: number }> = [];
    const surface = createKnowledgeSurface({
      transport,
      status: async () => "ready",
      now: () => now,
      setTimer: (callback, delayMs) => {
        const timer = { callback, dueAt: now + delayMs };
        timers.push(timer);
        return timer;
      },
      clearTimer: (handle) => {
        const index = timers.indexOf(handle as { callback: () => void; dueAt: number });
        if (index >= 0) timers.splice(index, 1);
      },
    });
    await surface.search("repeat", 5);
    // Fire the 5s poll at t=5000; it observes at t=5000 but resolves at t=14000.
    now = 5_000;
    for (const timer of [...timers].filter((t) => t.dueAt <= now)) {
      timers.splice(timers.indexOf(timer), 1);
      timer.callback();
    }
    now = 14_000;
    resolveAuthorization({
      authorizationRevision: "rev-1",
      grantExpiresAt: "2027-01-01T00:00:00Z",
    });
    await Promise.resolve();
    await Promise.resolve();
    // The pre-existing deadline (t=10000 from the search) had already passed when the
    // slow poll resolved at t=14000: it must clear, never extend from completion.
    expect(surface.snapshot().hits).toHaveLength(0);
    now = 15_000;
    expect(surface.snapshot().hits).toHaveLength(0);
  });

  it("a late obsolete poll cannot block a fresh search from polling", async () => {
    const resolvers: Array<
      (value: Awaited<ReturnType<KnowledgeSurfaceTransport["authorization"]>>) => void
    > = [];
    let authorizationCalls = 0;
    const transport: KnowledgeSurfaceTransport = {
      search: async () => ({
        authorizationRevision: "rev-1",
        hits: [{ citation, title: "notes.txt", excerpt: "repeat me." }],
      }),
      open: async () => ({
        authorizationRevision: "rev-1",
        title: "t",
        textByteOffset: 0,
        text: "x",
      }),
      authorization: () => {
        authorizationCalls++;
        return new Promise((resolve) => {
          resolvers.push(resolve);
        });
      },
    };
    let now = 0;
    const timers: Array<{ callback: () => void; dueAt: number }> = [];
    const surface = createKnowledgeSurface({
      transport,
      status: async () => "ready",
      now: () => now,
      setTimer: (callback, delayMs) => {
        const timer = { callback, dueAt: now + delayMs };
        timers.push(timer);
        return timer;
      },
      clearTimer: (handle) => {
        const index = timers.indexOf(handle as { callback: () => void; dueAt: number });
        if (index >= 0) timers.splice(index, 1);
      },
    });
    const fireDue = async () => {
      for (const timer of [...timers].filter((t) => t.dueAt <= now)) {
        timers.splice(timers.indexOf(timer), 1);
        timer.callback();
        await Promise.resolve();
        await Promise.resolve();
      }
    };

    await surface.search("first", 5);
    // Fire the 5s poll; it stays in flight.
    now = 5_000;
    await fireDue();
    expect(authorizationCalls).toBe(1);

    // A fresh search supersedes the in-flight poll and schedules its own checks.
    now = 6_000;
    await surface.search("second", 5);
    expect(surface.snapshot().hits).toHaveLength(1);

    // The fresh generation's poll fires on cadence even though the obsolete poll
    // has not completed yet.
    now = 11_000;
    await fireDue();
    expect(authorizationCalls).toBe(2);

    // The obsolete poll finally completes successfully: dropped, must not clear
    // content or cancel the newer poll.
    resolvers[0]?.({ authorizationRevision: "rev-1", grantExpiresAt: "2027-01-01T00:00:00Z" });
    await Promise.resolve();
    await Promise.resolve();
    expect(surface.snapshot().hits).toHaveLength(1);

    // The newer poll completes: freshness extends from its observation (t=11000).
    resolvers[1]?.({ authorizationRevision: "rev-1", grantExpiresAt: "2027-01-01T00:00:00Z" });
    await Promise.resolve();
    await Promise.resolve();
    now = 20_000;
    expect(surface.snapshot().hits).toHaveLength(1);
    now = 21_001;
    expect(surface.snapshot().hits).toHaveLength(0);
  });

  it("clears on wake and on close, and on failed status checks", async () => {
    const harness = makeHarness();
    await harness.surface.search("repeat", 5);
    expect(harness.surface.snapshot().hits).toHaveLength(1);
    harness.surface.handleWake();
    expect(harness.surface.snapshot().hits).toHaveLength(0);

    await harness.surface.search("repeat", 5);
    expect(harness.surface.snapshot().hits).toHaveLength(1);
    harness.surface.close();
    expect(harness.surface.snapshot().hits).toHaveLength(0);
    expect(harness.surface.snapshot().status).toBe("idle");

    harness.setStatus("unavailable");
    await harness.surface.search("repeat", 5);
    expect(harness.surface.snapshot().status).toBe("unavailable");
    expect(harness.surface.snapshot().hits).toHaveLength(0);
  });

  it("rejects a search response that arrives after its observation window expired", async () => {
    let resolveSearch!: (value: Awaited<ReturnType<KnowledgeSurfaceTransport["search"]>>) => void;
    const transport: KnowledgeSurfaceTransport = {
      search: () =>
        new Promise((resolve) => {
          resolveSearch = resolve;
        }),
      open: async () => ({
        authorizationRevision: "rev-1",
        title: "t",
        textByteOffset: 0,
        text: "x",
      }),
      authorization: async () => ({
        authorizationRevision: "rev-1",
        grantExpiresAt: "2027-01-01T00:00:00Z",
      }),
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
    // The response lands 10s after the request started: it must not be shown.
    now = 10_001;
    resolveSearch({
      authorizationRevision: "rev-1",
      hits: [{ citation, title: "notes.txt", excerpt: "repeat me." }],
    });
    await pending;
    expect(surface.snapshot().hits).toHaveLength(0);
    expect(surface.snapshot().status).toBe("unavailable");
  });

  it("a slow search response gains freshness only from its request start", async () => {
    let resolveSearch!: (value: Awaited<ReturnType<KnowledgeSurfaceTransport["search"]>>) => void;
    const transport: KnowledgeSurfaceTransport = {
      search: () =>
        new Promise((resolve) => {
          resolveSearch = resolve;
        }),
      open: async () => ({
        authorizationRevision: "rev-1",
        title: "t",
        textByteOffset: 0,
        text: "x",
      }),
      authorization: async () => ({
        authorizationRevision: "rev-1",
        grantExpiresAt: "2027-01-01T00:00:00Z",
      }),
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
    now = 6_000;
    resolveSearch({
      authorizationRevision: "rev-1",
      hits: [{ citation, title: "notes.txt", excerpt: "repeat me." }],
    });
    await pending;
    expect(surface.snapshot().hits).toHaveLength(1);
    // Deadline is request-start (t=0) + 10s, not completion (t=6000) + 10s.
    now = 9_999;
    expect(surface.snapshot().hits).toHaveLength(1);
    now = 10_001;
    expect(surface.snapshot().hits).toHaveLength(0);
  });

  it("a slow open response gains freshness only from its request start", async () => {
    let resolveOpen!: (value: Awaited<ReturnType<KnowledgeSurfaceTransport["open"]>>) => void;
    const transport: KnowledgeSurfaceTransport = {
      search: async () => ({
        authorizationRevision: "rev-1",
        hits: [{ citation, title: "notes.txt", excerpt: "repeat me." }],
      }),
      open: () =>
        new Promise((resolve) => {
          resolveOpen = resolve;
        }),
      authorization: async () => ({
        authorizationRevision: "rev-1",
        grantExpiresAt: "2027-01-01T00:00:00Z",
      }),
    };
    let now = 0;
    const surface = createKnowledgeSurface({
      transport,
      status: async () => "ready",
      now: () => now,
      setTimer: () => null,
      clearTimer: () => undefined,
    });
    await surface.search("repeat", 5);
    const pending = surface.open(citation);
    await Promise.resolve();
    await Promise.resolve();
    now = 6_000;
    resolveOpen({
      authorizationRevision: "rev-1",
      title: "notes.txt",
      textByteOffset: 0,
      text: "late body",
    });
    await pending;
    // Accepted, but the deadline runs from the open request start (t=0), so the
    // search deadline (also t=0 + 10s) governs: completion at t=6000 buys nothing.
    expect(surface.snapshot().opened?.text).toBe("late body");
    now = 9_999;
    expect(surface.snapshot().opened?.text).toBe("late body");
    now = 10_001;
    expect(surface.snapshot().opened).toBeNull();
  });

  it("rejects an open response that arrives after its observation window expired", async () => {
    const harness = makeHarness();
    await harness.surface.search("repeat", 5);
    expect(harness.surface.snapshot().hits).toHaveLength(1);
    harness.advance(10_001);
    // Any open completing now is past both deadlines; content must already be gone
    // and a late open cannot resurrect it.
    await harness.surface.open(citation);
    expect(harness.surface.snapshot().opened).toBeNull();
    expect(harness.surface.snapshot().hits).toHaveLength(0);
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
        authorization: async () => ({
          authorizationRevision: "rev-1",
          grantExpiresAt: "2027-01-01T00:00:00Z",
        }),
      },
      status: async () => "not-paired",
      now: () => 0,
      setTimer: () => null,
      clearTimer: () => undefined,
    });
    await surface.search("repeat", 5);
    expect(surface.snapshot().status).toBe("not-paired");
    expect(surface.snapshot().hits).toHaveLength(0);
  });
});
