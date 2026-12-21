// The step kinds a definition runs by id: what the engine can do besides the primitives in
// workflow.ts. A kind declares what it takes and gives, so a catalog can show it and a definition
// can be checked before it runs; the engine still journals it as an ordinary step.
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import { checkOptions } from "./options.ts";
import { type InRun, jsonSchemaOf, type StepRetry, text } from "./workflow.ts";

/** Params that do not fit the kind, said before the step runs. */
export class StepKindParamsError extends Schema.TaggedError<StepKindParamsError>()(
  "StepKindParamsError",
  { kind: Schema.String, problem: Schema.String },
) {
  override get message(): string {
    return `The params of step kind "${this.kind}" do not fit: ${this.problem}`;
  }
}

/**
 * One kind of step as the registry holds it, its params and result erased: what a catalog shows
 * and what running it needs. Define one with `defineStepKind`, which keeps the types.
 */
export interface StepKind {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  /** More than a sentence: what a definition does with it, when that is not obvious. */
  readonly docs?: string;
  readonly paramsJsonSchema: Record<string, Schema.Json>;
  readonly returnsJsonSchema: Record<string, Schema.Json>;
  /** The result's schema, which a caller may replace with its own. */
  readonly returns: Schema.Codec<unknown, unknown>;
  /** Checks the params and runs it. A failure is a defect: the step pauses the run with it. */
  readonly execute: (params: unknown) => Effect.Effect<unknown, never>;
}

/**
 * A step kind with its params and result typed. The services it uses are fixed here, when it is
 * made, so `run` needs nothing of the step it runs in.
 */
export const defineStepKind = <A, I, P, PI, E>(spec: {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly docs?: string;
  readonly params: Schema.Codec<P, PI>;
  readonly returns: Schema.Codec<A, I>;
  readonly run: (params: P) => Effect.Effect<A, E>;
}): StepKind => {
  const decode = Schema.decodeUnknownEffect(spec.params);
  return {
    id: spec.id,
    title: spec.title,
    description: spec.description,
    ...(spec.docs === undefined ? {} : { docs: spec.docs }),
    paramsJsonSchema: jsonSchemaOf(spec.params),
    returnsJsonSchema: jsonSchemaOf(spec.returns),
    returns: spec.returns as Schema.Codec<unknown, unknown>,
    execute: Effect.fn("StepKind.execute")(function* (params: unknown) {
      const value = yield* Effect.orDie(
        decode(params).pipe(
          Effect.mapError(
            (error) => new StepKindParamsError({ kind: spec.id, problem: text(error) }),
          ),
        ),
      );
      // A kind's own failure is the step's failure, with its message.
      const exit = yield* Effect.exit(spec.run(value));
      if (Exit.isFailure(exit)) return yield* Effect.die(Cause.squash(exit.cause));
      return exit.value;
    }),
  };
};

/** What a catalog shows of a kind, without its implementation. */
export interface StepKindSummary {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly docs?: string;
  readonly paramsJsonSchema: Record<string, Schema.Json>;
  readonly returnsJsonSchema: Record<string, Schema.Json>;
}

export const summaryOf = (kind: StepKind): StepKindSummary => ({
  id: kind.id,
  title: kind.title,
  description: kind.description,
  ...(kind.docs === undefined ? {} : { docs: kind.docs }),
  paramsJsonSchema: kind.paramsJsonSchema,
  returnsJsonSchema: kind.returnsJsonSchema,
});

export interface StepKindRunOptions<A, I> {
  readonly returns?: Schema.Codec<A, I>;
  readonly retry?: StepRetry;
}

export interface StepKindsService {
  readonly list: Effect.Effect<ReadonlyArray<StepKindSummary>>;
  readonly run: <A, I>(
    name: string,
    id: string,
    params: unknown,
    options?: StepKindRunOptions<A, I>,
  ) => Effect.Effect<A, never, InRun>;
}

/**
 * The kinds registered in this server. Empty by default: a server with no workflow platform
 * still runs workflows that use only the primitives.
 */
export const StepKinds = Context.Reference<StepKindsService>("t3/workflows/stepKinds/StepKinds", {
  defaultValue: () => ({
    list: Effect.succeed([]),
    run: (name, id) =>
      Effect.die(
        new Error(
          `No step kind named "${id}" is registered here, so "${name}" cannot run. Add one to this server's workflow platform.`,
        ),
      ),
  }),
});

/**
 * Run the step kind `id` as the step `name`: its params are checked against what the kind takes,
 * and a replay returns what it gave. A kind that fails pauses the run at this step like any other.
 */
export const stepKind = <A, I>(
  name: string,
  id: string,
  params: unknown,
  options?: StepKindRunOptions<A, I>,
): Effect.Effect<A, never, InRun> =>
  Effect.flatMap(StepKinds, (kinds) => {
    checkOptions(`stepKind("${name}")`, options, ["returns", "retry"]);
    return kinds.run(name, id, params, options);
  });
