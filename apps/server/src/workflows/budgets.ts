// What an agent step may spend, kept in the workflow store under the run: agent steps taken and
// tokens the provider reported. A cap is a boundary, not a promise: a step already running can
// cross it, and the next one stops to ask.
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { KeyValues } from "./stepServices.ts";

const NonNegative = Schema.Number.check(Schema.isGreaterThanOrEqualTo(0));

/** The most a workflow or one of its agent steps may spend. Absent fields are uncapped. */
export const AgentBudget = Schema.Struct({
  /** How many agent steps may start. */
  maxAgentSteps: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  /** Tokens the provider reported, input and output together. */
  maxTokens: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  /** What an approved raise adds. Defaults to the cap itself, or one step. */
  raiseBy: Schema.optional(
    Schema.Struct({
      agentSteps: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
      tokens: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
    }),
  ),
});
export type AgentBudget = typeof AgentBudget.Type;

/** What a run has spent against a budget, as the store keeps it. */
export const BudgetState = Schema.Struct({
  agentSteps: NonNegative,
  tokens: NonNegative,
  /** Null is no cap: the definition set none and no raise made one. */
  caps: Schema.Struct({
    agentSteps: Schema.NullOr(NonNegative),
    tokens: Schema.NullOr(NonNegative),
  }),
  raises: NonNegative,
});
export type BudgetState = typeof BudgetState.Type;

/** The narrowest cap of two budgets: a step never spends more than either allows. */
export const mergeBudgets = (
  outer: AgentBudget | undefined,
  inner: AgentBudget | undefined,
): AgentBudget | undefined => {
  if (outer === undefined) return inner;
  if (inner === undefined) return outer;
  const least = (left: number | undefined, right: number | undefined) =>
    left === undefined ? right : right === undefined ? left : Math.min(left, right);
  const raiseBy = {
    ...(outer.raiseBy?.agentSteps === undefined && inner.raiseBy?.agentSteps === undefined
      ? {}
      : {
          agentSteps: least(outer.raiseBy?.agentSteps, inner.raiseBy?.agentSteps),
        }),
    ...(outer.raiseBy?.tokens === undefined && inner.raiseBy?.tokens === undefined
      ? {}
      : { tokens: least(outer.raiseBy?.tokens, inner.raiseBy?.tokens) }),
  };
  return {
    ...(least(outer.maxAgentSteps, inner.maxAgentSteps) === undefined
      ? {}
      : { maxAgentSteps: least(outer.maxAgentSteps, inner.maxAgentSteps) }),
    ...(least(outer.maxTokens, inner.maxTokens) === undefined
      ? {}
      : { maxTokens: least(outer.maxTokens, inner.maxTokens) }),
    ...(Object.keys(raiseBy).length === 0 ? {} : { raiseBy }),
  };
};

export const budgetLedgerKey = (runId: string, name?: string) =>
  name === undefined ? `budget/${runId}/run` : `budget/${runId}/agent/${name}`;

/** One budget as a step read it after charging: where its ledger is, what it holds, why it is over. */
export const BudgetCheck = Schema.Struct({
  key: Schema.String,
  state: BudgetState,
  reason: Schema.NullOr(Schema.String),
});
export type BudgetCheck = typeof BudgetCheck.Type;

const decodeState = Schema.decodeUnknownOption(Schema.fromJsonString(BudgetState));
const encodeState = Schema.encodeSync(Schema.fromJsonString(BudgetState));

/**
 * Reads what was spent, with the caps of `budget` at least: a definition edited to allow more
 * raises the cap, and an approved raise is kept by the store.
 */
export const readBudget = (
  key: string,
  budget: AgentBudget,
): Effect.Effect<BudgetState, never, KeyValues> =>
  Effect.flatMap(KeyValues, (store) =>
    Effect.map(store.get(key), (text) => {
      const kept = text === undefined ? undefined : Option.getOrUndefined(decodeState(text));
      return {
        agentSteps: kept?.agentSteps ?? 0,
        tokens: kept?.tokens ?? 0,
        caps: {
          agentSteps:
            budget.maxAgentSteps === undefined
              ? (kept?.caps.agentSteps ?? null)
              : Math.max(kept?.caps.agentSteps ?? 0, budget.maxAgentSteps),
          tokens:
            budget.maxTokens === undefined
              ? (kept?.caps.tokens ?? null)
              : Math.max(kept?.caps.tokens ?? 0, budget.maxTokens),
        },
        raises: kept?.raises ?? 0,
      } satisfies BudgetState;
    }),
  );

const updateBudget = (
  key: string,
  budget: AgentBudget,
  change: (state: BudgetState) => BudgetState,
) =>
  Effect.flatMap(KeyValues, (store) =>
    store.transaction(
      Effect.flatMap(readBudget(key, budget), (state) => {
        const next = change(state);
        return Effect.as(store.set(key, encodeState(next)), next);
      }),
    ),
  );

/** Adds what a step spent and keeps it. The caps are the ones read before. */
export const chargeBudget = (
  key: string,
  budget: AgentBudget,
  spent: { readonly agentSteps?: number; readonly tokens?: number },
): Effect.Effect<BudgetState, never, KeyValues> =>
  updateBudget(key, budget, (state) => ({
    ...state,
    agentSteps: state.agentSteps + (spent.agentSteps ?? 0),
    tokens: state.tokens + (spent.tokens ?? 0),
  }));

/** Why the next agent step may not start, or null when the budget has room. */
export const overBudget = (state: BudgetState): string | null => {
  const over: Array<string> = [];
  if (state.caps.agentSteps !== null && state.agentSteps > state.caps.agentSteps) {
    over.push(`${state.agentSteps} agent steps of ${state.caps.agentSteps}`);
  }
  if (state.caps.tokens !== null && state.tokens >= state.caps.tokens) {
    over.push(`${state.tokens} tokens of ${state.caps.tokens}`);
  }
  return over.length === 0 ? null : over.join(", ");
};

/** Raises the caps after an approval, and says what they are now. */
export const raiseBudget = (
  key: string,
  budget: AgentBudget,
): Effect.Effect<BudgetState, never, KeyValues> =>
  updateBudget(key, budget, (state) => ({
    ...state,
    raises: state.raises + 1,
    caps: {
      agentSteps:
        state.caps.agentSteps === null
          ? null
          : state.caps.agentSteps +
            (budget.raiseBy?.agentSteps ?? Math.max(1, budget.maxAgentSteps ?? 1)),
      tokens:
        state.caps.tokens === null
          ? null
          : state.caps.tokens + (budget.raiseBy?.tokens ?? Math.max(1, budget.maxTokens ?? 1)),
    },
  }));
