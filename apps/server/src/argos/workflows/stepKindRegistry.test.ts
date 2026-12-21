import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import { defineStepKind } from "../../workflows/stepKinds.ts";
import { makeStepKinds } from "./stepKindRegistry.ts";

const double = defineStepKind({
  id: "double",
  title: "Double",
  description: "Doubles a number.",
  docs: "Give it a number and it gives back twice that.",
  params: Schema.Struct({ n: Schema.Number }),
  returns: Schema.Number,
  run: ({ n }) => Effect.succeed(n * 2),
});

const shout = defineStepKind({
  id: "shout",
  title: "Shout",
  description: "Says something loudly.",
  params: Schema.Struct({ text: Schema.String }),
  returns: Schema.String,
  run: ({ text }) => Effect.succeed(text.toUpperCase()),
});

it.effect("lists its kinds by id, with what a catalog shows", () =>
  Effect.gen(function* () {
    const registry = makeStepKinds([shout, double]);
    const summaries = yield* registry.list;
    assert.deepStrictEqual(
      summaries.map((summary) => summary.id),
      ["double", "shout"],
    );
    const first = summaries[0]!;
    assert.equal(first.title, "Double");
    assert.equal(first.docs, "Give it a number and it gives back twice that.");
    assert.equal(first.paramsJsonSchema.type, "object");
    assert.equal(first.returnsJsonSchema.type, "number");
  }),
);

it("refuses two kinds of one id", () => {
  assert.throws(() => makeStepKinds([double, double]), /Two step kinds are named "double"/);
});

it.effect("runs a kind, and refuses params it does not take", () =>
  Effect.gen(function* () {
    assert.equal(yield* double.execute({ n: 21 }), 42);
    const refused = yield* Effect.exit(double.execute({ n: "21" }));
    assert.isTrue(Exit.isFailure(refused));
    assert.include(Exit.isFailure(refused) ? String(refused.cause) : "", "do not fit");
  }),
);
