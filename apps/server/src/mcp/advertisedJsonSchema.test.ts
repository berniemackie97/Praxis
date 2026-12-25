import { expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import * as Tool from "effect/ai/Tool";

import { advertisedJsonSchema, hiddenParameters } from "./advertisedJsonSchema.ts";
import { OrchestratorToolkit } from "./toolkits/orchestrator/tools.ts";
import { ProjectToolkit } from "./toolkits/project/tools.ts";
import { ThreadToolkit } from "./toolkits/thread/tools.ts";
import { ThemeToolkit } from "./toolkits/theme/tools.ts";
import { McpAttachmentInput } from "./toolkits/attachment/input.ts";
import { PreviewToolkit } from "./toolkits/preview/tools.ts";

it("drops JSON noise, merges tagged unions, and keeps null where it is required", () => {
  const Every = Schema.Struct({ ms: Schema.Int });
  const tool = Tool.make("example", {
    parameters: Schema.Struct({
      threadId: Schema.optional(Schema.NullOr(Schema.String)),
      beforeRunId: Schema.NullOr(Schema.String),
      limit: Schema.optional(Schema.Int),
      every: Schema.Union([Every, Schema.fromJsonString(Every)]),
      target: Schema.optional(
        Schema.NullOr(
          Schema.Union([
            Schema.Struct({ kind: Schema.Literal("url"), url: Schema.String }),
            Schema.Struct({ kind: Schema.Literal("number"), number: Schema.Int }),
          ]),
        ),
      ),
    }),
  });

  expect(advertisedJsonSchema(tool)).toEqual({
    type: "object",
    properties: {
      threadId: { type: "string" },
      beforeRunId: { anyOf: [{ type: "string" }, { type: "null" }] },
      limit: { type: "integer" },
      every: { type: "object", properties: { ms: { type: "integer" } }, required: ["ms"] },
      target: {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["url", "number"] },
          url: { type: "string" },
          number: { type: "integer" },
        },
        required: ["kind"],
      },
    },
    required: ["beforeRunId", "every"],
  });
});

it("advertises only string enum values, which Gemini requires", () => {
  const enumValues: Array<unknown> = [];
  const collect = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(collect);
    if (typeof node !== "object" || node === null) return;
    for (const [key, value] of Object.entries(node)) {
      if (key === "enum" && Array.isArray(value)) enumValues.push(...value);
      else collect(value);
    }
  };
  collect(advertisedJsonSchema(ThemeToolkit.tools.t3_theme_set));

  expect(enumValues.filter((value) => typeof value !== "string")).toEqual([]);
});

const advertisedOptions = (
  tool: Parameters<typeof advertisedJsonSchema>[0],
  path: ReadonlyArray<string>,
) => {
  let node: unknown = advertisedJsonSchema(tool);
  for (const key of path) {
    node =
      typeof node === "object" && node !== null && "properties" in node
        ? (node as { properties?: Record<string, unknown> }).properties?.[key]
        : undefined;
  }
  return node;
};

const optionObjectMap = {
  type: "object",
  additionalProperties: { anyOf: [{ type: "string" }, { type: "boolean" }] },
};

it("advertises target.options and modelSelection.options as an object map, not an array-or-object union", () => {
  const delegate = advertisedOptions(OrchestratorToolkit.tools.delegate_task, [
    "target",
    "options",
  ]);
  expect(delegate).toEqual({
    description:
      "Ids vary by provider; see `orchestrator_capabilities`. Given values override inherited. [] or {} clears.",
    ...optionObjectMap,
  });
  expect(delegate).not.toHaveProperty("anyOf");

  for (const tool of [
    ProjectToolkit.tools.t3_thread_launch,
    ThreadToolkit.tools.t3_thread_configure,
  ]) {
    const options = advertisedOptions(tool, ["modelSelection", "options"]);
    expect(options, tool.name).toMatchObject({ type: "object" });
    expect(options, tool.name).not.toHaveProperty("anyOf");
    expect(options, tool.name).not.toHaveProperty("items");
  }
});

it("advertises instanceId as a required string wherever an agent picks a model", () => {
  for (const [tool, key] of [
    [ProjectToolkit.tools.t3_thread_launch, "modelSelection"],
    [ThreadToolkit.tools.t3_thread_configure, "modelSelection"],
    [ProjectToolkit.tools.t3_project_update, "defaultModelSelection"],
  ] as const) {
    const selection = advertisedOptions(tool, [key]);
    expect(selection, tool.name).toMatchObject({
      properties: { instanceId: { type: "string" }, model: { type: "string" } },
      required: ["instanceId", "model"],
    });
    expect(selection, tool.name).not.toHaveProperty("properties.provider");

    const fields: Record<string, Schema.Codec<unknown, unknown>> = tool.parametersSchema.fields;
    const decode = Schema.decodeUnknownSync(Schema.toCodecJson(fields[key]!));
    expect(decode({ provider: "codex", model: "gpt-6-astra" }), tool.name).toEqual({
      instanceId: "codex",
      model: "gpt-6-astra",
    });
  }
});

it("advertises null for t3_queue beforeRunId, which moves a queued message to the end", () => {
  const schema = advertisedJsonSchema(ThreadToolkit.tools.t3_queue) as {
    properties: Record<string, unknown>;
  };
  expect(schema.properties.beforeRunId).toEqual({
    anyOf: [{ type: "string" }, { type: "null" }],
  });
});

it("advertises null for the nested model selection ids t3_thread_import accepts as null", () => {
  expect(
    advertisedOptions(ProjectToolkit.tools.t3_thread_import, ["modelSelection"]),
  ).toMatchObject({
    properties: {
      provider: { anyOf: [{ type: "string" }, { type: "null" }] },
      instanceId: { anyOf: [{ type: "string" }, { type: "null" }] },
      model: { type: "string" },
    },
    required: ["model"],
  });
});

it("shows limits that say something, hides unadvertised parameters, and folds unions that share no property", () => {
  const tool = Tool.make("example", {
    parameters: Schema.Struct({
      count: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 9 })),
      notes: Schema.Array(Schema.NonEmptyString.check(Schema.isMaxLength(300))).check(
        Schema.isMinLength(1),
        Schema.isMaxLength(20),
      ),
      secret: Schema.Union([
        Schema.String,
        Schema.Struct({ ref: Schema.String }),
        Schema.Struct({ stored: Schema.Boolean }),
      ]),
      legacy: Schema.optional(Schema.String).annotateKey({ advertised: false }),
      items: Schema.Array(
        Schema.Struct({
          id: Schema.String,
          old: Schema.optional(Schema.String).annotateKey({ advertised: false }),
        }),
      ),
    }),
  });

  expect(advertisedJsonSchema(tool)).toEqual({
    type: "object",
    properties: {
      count: { type: "integer", maximum: 9 },
      notes: { type: "array", items: { type: "string", maxLength: 300 }, maxItems: 20 },
      secret: {
        anyOf: [
          { type: "string" },
          { type: "object", properties: { ref: { type: "string" }, stored: { type: "boolean" } } },
        ],
      },
      items: {
        type: "array",
        items: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
      },
    },
    required: ["count", "notes", "secret", "items"],
  });
  expect([...hiddenParameters(tool)]).toEqual(["/legacy", "/items/old"]);
});

const decodeNavigate = Schema.decodeUnknownSync(
  Schema.toCodecJson(PreviewToolkit.tools.preview_navigate.parametersSchema),
);
const decodeAttachment = Schema.decodeUnknownSync(Schema.toCodecJson(McpAttachmentInput));

it("still accepts the shapes it stopped advertising", () => {
  const shown = advertisedOptions(PreviewToolkit.tools.preview_navigate, ["target"]);
  expect(shown).toHaveProperty("properties.port");
  expect(shown).not.toHaveProperty("properties.url");
  const site: unknown = { target: { kind: "url", url: "https://example.com/" } };
  expect(decodeNavigate(site)).toEqual(site);
  const port: unknown = { target: { kind: "environment-port", port: 3000, path: null } };
  expect(decodeNavigate(port)).toEqual({ target: { kind: "environment-port", port: 3000 } });

  const file = { type: "file", id: "a", name: "a.txt", mimeType: "text/plain", sizeBytes: 1 };
  const pasted: unknown = { ...file, source: { _tag: "pasted-text" } };
  expect(decodeAttachment(pasted)).toEqual(pasted);
  const plain: unknown = { ...file, source: null };
  expect(decodeAttachment(plain)).toEqual(file);
});
