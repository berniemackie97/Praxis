import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Rebuilds 005's index with $.lineage.workflowStep, as upstream's 176 does for the other two
// indexes listOlderSettledThreads reads. Its expressions must match that query, or a bot's
// conversation list parses every settled payload.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`DROP INDEX IF EXISTS orchestration_v2_projection_threads_agent_settled_idx`;
  yield* sql`
    CREATE INDEX orchestration_v2_projection_threads_agent_settled_idx
    ON orchestration_v2_projection_threads(
      CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.agentProfile.profileId') END,
      project_id,
      deleted_at,
      archived_at,
      thread_id,
      CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.lineage.relationshipToParent') END,
      CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.lineage.rootThreadId') END,
      CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.lineage.sideChat') END,
      CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.lineage.workflowStep') END,
      CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.delegatedFrom.environmentId') END,
      CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.delegatedFrom.threadId') END,
      CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.settledOverride') END,
      CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.settledAt') END
    )
  `;
});
