import type {
  KnowledgeAuthorizationResponse,
  KnowledgeCitation,
  KnowledgeHit,
  KnowledgeOpenResponse,
  KnowledgeSearchResponse,
} from "@t3tools/contracts/knowledge";

/**
 * Transient knowledge surface state: Logos content lives in memory only, re-checked
 * every 5s and explicitly cleared at the 10s freshness deadline. Clear events advance
 * the generation first, so late responses from before a clear are always dropped.
 */

export type KnowledgeSurfaceCitation = KnowledgeCitation;
export type KnowledgeSurfaceHit = KnowledgeHit;

export interface KnowledgeSurfaceTransport {
  readonly search: (input: {
    readonly query: string;
    readonly limit: number;
  }) => Promise<KnowledgeSearchResponse>;
  readonly open: (citation: KnowledgeSurfaceCitation) => Promise<KnowledgeOpenResponse>;
  readonly authorization: () => Promise<KnowledgeAuthorizationResponse>;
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
  let pollInFlight: { readonly generation: number; readonly sequence: number } | null = null;
  // Absolute monotonic deadline (from deps.now at the successful observation).
  // Delayed callbacks cannot extend it: every transition re-checks it against now().
  let validUntil: number | null = null;

  const snapshot = (): KnowledgeSurfaceSnapshot => {
    if (validUntil !== null && deps.now() >= validUntil && authorizationRevision !== null) {
      clear("unavailable");
    }
    return {
      status,
      generation,
      requestSequence,
      authorizationRevision,
      hits,
      opened,
    };
  };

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
    validUntil = null;
    stopTimers();
    if (nextStatus !== undefined) {
      status = nextStatus;
    }
    notify();
  };

  // Typed classification from the shared contract error (never message-text matching).
  const clearForFailure = (error: unknown) => {
    const state =
      error !== null && typeof error === "object" && "_tag" in error
        ? (error as { readonly _tag?: unknown })._tag
        : undefined;
    const innerState =
      error !== null && typeof error === "object" && "state" in error
        ? (error as { readonly state?: unknown }).state
        : undefined;
    if (state === "KnowledgeOperationError" && innerState === "access-revoked") {
      clear("access-revoked");
      return;
    }
    if (state === "KnowledgeOperationError" && typeof innerState === "string") {
      clear(innerState as KnowledgeSurfaceStatus);
      return;
    }
    clear("unavailable");
  };

  // Explicit expiry at the absolute deadline: the callback re-checks now() first,
  // so a delayed timer still clears (never extends), and a prompt timer cannot
  // clear content whose deadline was legitimately refreshed by a newer check.
  const scheduleExpiry = () => {
    if (expiryTimer !== null) {
      deps.clearTimer(expiryTimer);
    }
    const remaining = validUntil === null ? freshnessMs : Math.max(0, validUntil - deps.now());
    expiryTimer = deps.setTimer(() => {
      if (validUntil !== null && deps.now() >= validUntil) {
        clear("unavailable");
      }
    }, remaining);
  };

  const startPolling = () => {
    stopTimers();
    scheduleExpiry();
    pollTimer = deps.setTimer(() => {
      void pollOnce();
    }, pollIntervalMs);
  };

  const pollOnce = async () => {
    // A stale in-flight poll (superseded by a newer search/open) must not block the
    // current generation from polling: its completion is dropped by the
    // generation/sequence guards below, so a fresh poll may start alongside it.
    if (
      pollInFlight !== null &&
      pollInFlight.generation === generation &&
      pollInFlight.sequence === requestSequence
    ) {
      return;
    }
    const polledGeneration = generation;
    const polledSequence = requestSequence;
    pollInFlight = { generation: polledGeneration, sequence: polledSequence };
    const observedAt = deps.now();
    try {
      const result = await deps.transport.authorization();
      if (polledGeneration !== generation || polledSequence !== requestSequence) return;
      if (result.authorizationRevision !== authorizationRevision) {
        clear("unavailable");
        return;
      }
      if (validUntil !== null && deps.now() >= validUntil) {
        clear("unavailable");
        return;
      }
      // Conservative: freshness runs from when the observation was taken, so a slow
      // response never gains unjustified extra seconds.
      validUntil = observedAt + freshnessMs;
      if (deps.now() >= validUntil) {
        clear("unavailable");
        return;
      }
      startPolling();
    } catch (error) {
      if (polledGeneration !== generation || polledSequence !== requestSequence) return;
      clearForFailure(error);
    } finally {
      if (
        pollInFlight?.generation === polledGeneration &&
        pollInFlight?.sequence === polledSequence
      ) {
        pollInFlight = null;
      }
    }
  };

  const expireIfNeeded = (): boolean => {
    if (validUntil !== null && authorizationRevision !== null && deps.now() >= validUntil) {
      clear("unavailable");
      return true;
    }
    return false;
  };

  // Freshness runs from when the request started, never from when its response
  // landed: a response whose observation window has already expired is rejected
  // and clears the surface instead of being shown.
  const acceptSearch = (
    result: {
      readonly authorizationRevision: string;
      readonly hits: ReadonlyArray<KnowledgeSurfaceHit>;
    },
    observedAt: number,
  ) => {
    if (deps.now() >= observedAt + freshnessMs) {
      clear("unavailable");
      return;
    }
    hits = result.hits;
    opened = null;
    authorizationRevision = result.authorizationRevision;
    status = "ready";
    validUntil = observedAt + freshnessMs;
    startPolling();
    notify();
  };

  return {
    snapshot,

    search: async (query, limit = 20) => {
      const mySequence = ++requestSequence;
      const searchGeneration = generation;
      const observedAt = deps.now();
      try {
        const currentStatus = await deps.status();
        if (mySequence !== requestSequence || searchGeneration !== generation) return;
        if (currentStatus !== "ready") {
          clear(currentStatus);
          return;
        }
        const result = await deps.transport.search({ query, limit });
        if (mySequence !== requestSequence || searchGeneration !== generation) return;
        if (expireIfNeeded()) return;
        acceptSearch(result, observedAt);
      } catch (error) {
        if (mySequence !== requestSequence || searchGeneration !== generation) return;
        clearForFailure(error);
      }
    },

    open: async (citation) => {
      const mySequence = ++requestSequence;
      const openGeneration = generation;
      const observedAt = deps.now();
      try {
        const result = await deps.transport.open(citation);
        if (mySequence !== requestSequence || openGeneration !== generation) return;
        if (expireIfNeeded()) return;
        if (
          !hits.some(
            (hit) =>
              hit.citation === citation ||
              JSON.stringify(hit.citation) === JSON.stringify(citation),
          )
        ) {
          clear("unavailable");
          return;
        }
        if (
          authorizationRevision !== null &&
          result.authorizationRevision !== authorizationRevision
        ) {
          clear("unavailable");
          return;
        }
        if (deps.now() >= observedAt + freshnessMs) {
          clear("unavailable");
          return;
        }
        opened = { title: result.title, text: result.text };
        authorizationRevision = result.authorizationRevision;
        status = "ready";
        validUntil = observedAt + freshnessMs;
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
