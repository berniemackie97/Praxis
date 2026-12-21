// The step-kind registry this server runs: the kinds it was built with, looked up by id, each
// one journaled as an ordinary step so a replay never runs it twice.
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import {
  type StepKind,
  type StepKindRunOptions,
  StepKinds,
  type StepKindsService,
  summaryOf,
} from "../../workflows/stepKinds.ts";
import { step } from "../../workflows/workflow.ts";

/** The registry of these kinds. Two kinds of one id are a mistake in the server's setup. */
export const makeStepKinds = (kinds: ReadonlyArray<StepKind>): StepKindsService => {
  const byId = new Map<string, StepKind>();
  for (const kind of kinds) {
    if (byId.has(kind.id)) throw new Error(`Two step kinds are named "${kind.id}".`);
    byId.set(kind.id, kind);
  }
  const summaries = [...byId.values()]
    .map(summaryOf)
    .toSorted((left, right) => left.id.localeCompare(right.id));
  return {
    list: Effect.succeed(summaries),
    run: <A, I>(name: string, id: string, params: unknown, options?: StepKindRunOptions<A, I>) =>
      Effect.suspend(() => {
        const kind = byId.get(id);
        if (kind === undefined) {
          return Effect.die(
            new Error(
              `No step kind named "${id}" is registered here. The kinds are: ${summaries.map((summary) => summary.id).join(", ") || "none"}.`,
            ),
          );
        }
        const returns = (options?.returns ?? kind.returns) as Schema.Codec<A, I>;
        return step(
          name,
          {
            returns,
            ...(options?.retry === undefined ? {} : { retry: options.retry }),
          },
          kind.execute(params) as Effect.Effect<A>,
        );
      }),
  };
};

export const layer = (kinds: ReadonlyArray<StepKind>) =>
  Layer.succeed(StepKinds, makeStepKinds(kinds));
