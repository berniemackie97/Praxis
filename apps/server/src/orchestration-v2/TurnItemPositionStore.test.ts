import { assert, it } from "@effect/vitest";
import { MessageId, RunId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import { spokenMessageId } from "@t3tools/contracts/voiceChat";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { spokenExchangeEvents } from "./importedHistory.ts";
import * as TurnItemPositionStore from "./TurnItemPositionStore.ts";

const layerTest = TurnItemPositionStore.layer.pipe(
  Layer.provideMerge(SqlitePersistence.layerMemory),
);

it.effect("reuses an item's position without attempting another allocation insert", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const positions = yield* TurnItemPositionStore.TurnItemPositionStoreV2;
    const input = {
      threadId: ThreadId.make("thread:position-reuse"),
      turnItemId: TurnItemId.make("item:streaming"),
      runId: null,
    };
    const first = yield* positions.allocate(input);
    assert.equal(first, 1);

    // BEFORE INSERT runs even when ON CONFLICT would discard the allocation.
    yield* sql`
      CREATE TEMP TRIGGER reject_redundant_position_insert
      BEFORE INSERT ON orchestration_v2_turn_item_positions
      WHEN EXISTS (
        SELECT 1 FROM orchestration_v2_turn_item_positions
        WHERE thread_id = NEW.thread_id AND turn_item_id = NEW.turn_item_id
      )
      BEGIN
        SELECT RAISE(ABORT, 'Existing item positions must be reused');
      END
    `;

    const next = yield* positions.allocate({
      ...input,
      turnItemId: TurnItemId.make("item:next"),
    });
    assert.equal(next, first + 1);
    assert.equal(yield* positions.allocate(input), first);
    assert.equal(
      yield* positions.allocate({
        ...input,
        runId: RunId.make("run:moved"),
        runOrdinal: 2,
      }),
      2_000_001,
    );
    assert.equal(
      yield* positions.allocate({ ...input, threadId: ThreadId.make("thread:other") }),
      1,
    );
  }).pipe(Effect.provide(layerTest)),
);

it.effect("puts what was said out loud after the newest run", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const positions = yield* TurnItemPositionStore.TurnItemPositionStoreV2;
    const threadId = ThreadId.make("thread:spoken");
    const place = (messageId: MessageId) => {
      const exchange = spokenExchangeEvents({
        threadId,
        messageId,
        said: "How are you?",
        reply: "Fine.",
        createdAt: "2027-01-01T12:00:00.000Z",
      });
      return Effect.forEach(
        exchange.flatMap((event) => (event.type === "turn-item.updated" ? [event.payload] : [])),
        (item) => positions.normalize(item).pipe(Effect.map(({ ordinal }) => ordinal)),
      );
    };
    assert.deepEqual(yield* place(spokenMessageId("before")), [1, 2]);

    yield* sql`INSERT INTO orchestration_v2_projection_runs ${sql.insert({
      run_id: "run:3",
      thread_id: threadId,
      ordinal: 3,
      provider: "claudeAgent",
      status: "completed",
      requested_at: "2027-01-01T12:01:00.000Z",
      payload_json: "{}",
    })}`;
    assert.deepEqual(yield* place(spokenMessageId("after")), [3_000_001, 3_000_002]);
    // Saving it again must not move it.
    assert.deepEqual(yield* place(spokenMessageId("before")), [1, 2]);
  }).pipe(Effect.provide(layerTest)),
);
