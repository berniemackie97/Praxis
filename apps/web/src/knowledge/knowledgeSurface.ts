/**
 * Transient knowledge surface state: Logos content lives in memory only, re-checked
 * every 5s and never shown past a 10s freshness bound. Clear events advance the
 * generation first, so late responses from before a clear are always dropped.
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
  readonly authorizationRevision: string | null;
  readonly hits: ReadonlyArray<KnowledgeSurfaceHit>;
  readonly opened: { readonly title: string; readonly text: string } | null;
  readonly visible: boolean;
}

export interface KnowledgeSurfaceDeps {
  readonly transport: KnowledgeSurfaceTransport;
  readonly status: () => Promise<KnowledgeSurfaceStatus>;
  readonly now: () => number;
  readonly setTimer: (callback: () => void, intervalMs: number) => unknown;
  readonly clearTimer: (handle: unknown) => void;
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
  let status: KnowledgeSurfaceStatus = "idle";
  let authorizationRevision: string | null = null;
  let hits: ReadonlyArray<KnowledgeSurfaceHit> = [];
  let opened: { readonly title: string; readonly text: string } | null = null;
  let lastSuccessfulCheckAt: number | null = null;
  let timer: unknown = null;

  const stopPolling = () => {
    if (timer !== null) {
      deps.clearTimer(timer);
      timer = null;
    }
  };

  const clear = (nextStatus?: KnowledgeSurfaceStatus) => {
    generation += 1;
    hits = [];
    opened = null;
    authorizationRevision = null;
    lastSuccessfulCheckAt = null;
    stopPolling();
    if (nextStatus !== undefined) {
      status = nextStatus;
    }
  };

  const clearForFailure = (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    if (/revoked|unauthorized|forbidden|401|403/i.test(message)) {
      clear("access-revoked");
    } else {
      clear("unavailable");
    }
  };

  const startPolling = () => {
    stopPolling();
    timer = deps.setTimer(() => {
      void pollOnce();
    }, pollIntervalMs);
  };

  const pollOnce = async () => {
    const polledGeneration = generation;
    try {
      const result = await deps.transport.authorization();
      if (polledGeneration !== generation) return;
      if (result.authorizationRevision !== authorizationRevision) {
        clear("unavailable");
        return;
      }
      lastSuccessfulCheckAt = deps.now();
    } catch (error) {
      if (polledGeneration !== generation) return;
      clearForFailure(error);
    }
  };

  const isVisible = () =>
    authorizationRevision !== null &&
    lastSuccessfulCheckAt !== null &&
    deps.now() - lastSuccessfulCheckAt <= freshnessMs;

  return {
    snapshot: () => ({
      status,
      generation,
      authorizationRevision,
      hits: isVisible() ? hits : [],
      opened: isVisible() ? opened : null,
      visible: isVisible(),
    }),

    search: async (query, limit = 20) => {
      const searchGeneration = generation;
      const currentStatus = await deps.status();
      if (searchGeneration !== generation) return;
      if (currentStatus !== "ready") {
        clear(currentStatus);
        return;
      }
      try {
        const result = await deps.transport.search({ query, limit });
        if (searchGeneration !== generation) return;
        hits = result.hits;
        opened = null;
        authorizationRevision = result.authorizationRevision;
        lastSuccessfulCheckAt = deps.now();
        status = "ready";
        startPolling();
      } catch (error) {
        if (searchGeneration !== generation) return;
        clearForFailure(error);
      }
    },

    open: async (citation) => {
      const openGeneration = generation;
      try {
        const result = await deps.transport.open(citation);
        if (openGeneration !== generation) return;
        if (
          authorizationRevision !== null &&
          result.authorizationRevision !== authorizationRevision
        ) {
          clear("unavailable");
          return;
        }
        opened = { title: result.title, text: result.text };
        authorizationRevision = result.authorizationRevision;
        lastSuccessfulCheckAt = deps.now();
        status = "ready";
        startPolling();
      } catch (error) {
        if (openGeneration !== generation) return;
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
