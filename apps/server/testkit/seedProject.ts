import { EventId, type ProjectId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";

import * as ProjectStore from "../src/orchestration-v2/ProjectStore.ts";

const SEEDED_AT = "2026-01-01T00:00:00.000Z";

/** `thread.create` refuses a project without a row, so a test that dispatches one seeds it first. */
export const seedProject = Effect.fn("testkit.seedProject")(function* (
  projectId: ProjectId,
  workspaceRoot: string = process.cwd(),
) {
  const projects = yield* ProjectStore.ProjectStoreV2;
  yield* projects.apply({
    sequence: 0,
    eventId: EventId.make(`seed:${projectId}`),
    aggregateKind: "project",
    aggregateId: projectId,
    occurredAt: SEEDED_AT,
    commandId: null,
    causationEventId: null,
    correlationId: null,
    metadata: {},
    type: "project.created",
    payload: {
      projectId,
      title: "Project",
      workspaceRoot,
      defaultModelSelection: null,
      scripts: [],
      createdAt: SEEDED_AT,
      updatedAt: SEEDED_AT,
    },
  });
}, Effect.orDie);
