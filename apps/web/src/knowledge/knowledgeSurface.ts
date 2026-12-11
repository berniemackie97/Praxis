/**
 * Transient knowledge surface state: Logos content lives in memory only, re-checked
 * every 5s and explicitly cleared at the 10s freshness deadline. Clear events advance
 * the generation first, so late responses from before a clear are always dropped.
 */

export interface KnowledgeSurfaceCitation {
  readonly sourceId: string;
  readonly itemId: string;
  readonly revisionId: number;
  readonly sourceDigest: string;
  readonly processorKey: string;
  readonly textDigest: string;
  readonly locator: { readonly byteOffset: number; readonly byteLength: number };
}

export interface KnowledgeSurfaceHit {
  readonly citation: KnowledgeSurfaceCitation;
  readonly title: string;
  readonly excerpt: string;
}

export interface KnowledgeSurfaceTransport {
  readonly search: (input: { readonly query: string; readonly limit: number }) => Promise<{
    readonly authorizationRevision: string;
    readonly hits: ReadonlyArray<KnowledgeSurfaceHit>;
  }>;
  readonly open: (citation: KnowledgeSurfaceCitation) => Promise<{
    readonly authorizationRevision: string;
    readonly title: string;
    readonly text: string;
  }>;
  readonly authorization: () => Promise<{ readonly authorizationRevision: string }>;
}

export type KnowledgeSurfaceStatus =
  | "idle"
  | "ready"
  | "unavailable"
  | "access-revoked"
  | "incompatible-version"
  | "not-paired"
  | "disabled";

export interface KnowledgeSurfaceSnapshot {
  readonly status: KnowledgeSurfaceStatus;
  readonly generation: number;
  readonly requestSequence: number;
  readonly authorizationRevision: string | null;
  readonly hits: ReadonlyArray<KnowledgeSurfaceHit>;
  readonly opened: { readonly title: string; readonly text: string } | null;
}

export interface KnowledgeSurfaceDeps {
  readonly transport: KnowledgeSurfaceTransport;
  readonly status: () => Promise<KnowledgeSurfaceStatus>;
  readonly now: () => number;
  readonly setTimer: (callback: () => void, delayMs: number) => unknown;
  readonly clearTimer: (handle: unknown) => void;
  readonly onChange?: (snapshot: KnowledgeSurfaceSnapshot) => void;
  readonly pollIntervalMs?: number;
  readonly freshnessMs?: number;
}

export interface KnowledgeSurface {
  readonly snapshot: () => KnowledgeSurfaceSnapshot;
  readonly search: (query: string, limit?: number) => Promise<void>;
  readonly open: (citation: KnowledgeSurfaceCitation) => Promise<void>;
  readonly close: () => void;
  readonly handleWake: () => void;
}

export function createKnowledgeSurface(deps: KnowledgeSurfaceDeps): KnowledgeSurface {
  const pollIntervalMs = deps.pollIntervalMs ?? 5_000;
  const freshnessMs = deps.freshnessMs ?? 10_000;

  let generation = 0;
  let requestSequence = 0;
  let status: KnowledgeSurfaceStatus = "idle";
  let authorizationRevision: string | null = null;
  let hits: ReadonlyArray<KnowledgeSurfaceHit> = [];
  let opened: { readonly title: string; readonly text: string } | null = null;
  let pollTimer: unknown = null;
  let expiryTimer: unknown = null;
  let pollInFlight = false;

  const snapshot = (): KnowledgeSurfaceSnapshot => ({
    status,
    generation,
    requestSequence,
    authorizationRevision,
    hits,
    opened,
  });

  const notify = () => deps.onChange?.(snapshot());

  const stopTimers = () => {
    if (pollTimer !== null) {
      deps.clearTimer(pollTimer);
      pollTimer = null;
    }
    if (expiryTimer !== null) {
      deps.clearTimer(expiryTimer);
      expiryTimer = null;
    }
  };

  const clear = (nextStatus?: KnowledgeSurfaceStatus) => {
    generation += 1;
    hits = [];
    opened = null;
    authorizationRevision = null;
    stopTimers();
    if (nextStatus !== undefined) {
      status = nextStatus;
    }
    notify();
  };

  const clearForFailure = (error: unknown) => {
    const name = error instanceof Error ? error.name : "";
    const message = error instanceof Error ? error.message : String(error);
    if (name === "LogosKnowledgeError" || /revoked|unauthorized|forbidden|401|403/i.test(message)) {
      clear("access-revoked");
    } else {
      clear("unavailable");
    }
  };

  // Explicit expiry: at the freshness deadline the retained content is actually
  // cleared (with generation advance and notification), never merely hidden.
  const scheduleExpiry = () => {
    if (expiryTimer !== null) {
      deps.clearTimer(expiryTimer);
    }
    expiryTimer = deps.setTimer(() => {
      clear("unavailable");
    }, freshnessMs);
  };

  const startPolling = () => {
    stopTimers();
    scheduleExpiry();
    pollTimer = deps.setTimer(() => {
      void pollOnce();
    }, pollIntervalMs);
  };

  const pollOnce = async () => {
    if (pollInFlight) return;
    pollInFlight = true;
    const polledGeneration = generation;
    const polledSequence = requestSequence;
    try {
      const result = await deps.transport.authorization();
      if (polledGeneration !== generation || polledSequence !== requestSequence) return;
      if (result.authorizationRevision !== authorizationRevision) {
        clear("unavailable");
        return;
      }
      // A successful check from an allowed observation extends freshness from the
      // check time, not from when the older content arrived.
      startPolling();
    } catch (error) {
      if (polledGeneration !== generation || polledSequence !== requestSequence) return;
      clearForFailure(error);
    } finally {
      pollInFlight = false;
    }
  };

  const acceptSearch = (result: {
    readonly authorizationRevision: string;
    readonly hits: ReadonlyArray<KnowledgeSurfaceHit>;
  }) => {
    hits = result.hits;
    opened = null;
    authorizationRevision = result.authorizationRevision;
    status = "ready";
    startPolling();
    notify();
  };

  return {
    snapshot,

    search: async (query, limit = 20) => {
      const mySequence = ++requestSequence;
      const searchGeneration = generation;
      const currentStatus = await deps.status();
      if (mySequence !== requestSequence || searchGeneration !== generation) return;
      if (currentStatus !== "ready") {
        clear(currentStatus);
        return;
      }
      try {
        const result = await deps.transport.search({ query, limit });
        if (mySequence !== requestSequence || searchGeneration !== generation) return;
        acceptSearch(result);
      } catch (error) {
        if (mySequence !== requestSequence || searchGeneration !== generation) return;
        clearForFailure(error);
      }
    },

    open: async (citation) => {
      const mySequence = ++requestSequence;
      const openGeneration = generation;
      try {
        const result = await deps.transport.open(citation);
        if (mySequence !== requestSequence || openGeneration !== generation) return;
        if (
          authorizationRevision !== null &&
          result.authorizationRevision !== authorizationRevision
        ) {
          clear("unavailable");
          return;
        }
        opened = { title: result.title, text: result.text };
        authorizationRevision = result.authorizationRevision;
        status = "ready";
        startPolling();
        notify();
      } catch (error) {
        if (mySequence !== requestSequence || openGeneration !== generation) return;
        clearForFailure(error);
      }
    },

    close: () => {
      clear("idle");
    },

    handleWake: () => {
      // Sleep/refocus: never render retained content as current; require a fresh check
      // (and a new search) before anything is shown again.
      clear("unavailable");
    },
  };
}
